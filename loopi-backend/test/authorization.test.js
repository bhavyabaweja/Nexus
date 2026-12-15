/**
 * Authorization integration tests.
 *
 * Boots the real server against a throwaway in-memory MongoDB and verifies that
 * users can only reach projects they belong to — over both REST and Socket.io.
 *
 *   npm test
 */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const path = require("node:path");
const { MongoMemoryServer } = require("mongodb-memory-server");
const { io: connect } = require("socket.io-client");

const PORT = 5055;
const BASE = `http://127.0.0.1:${PORT}`;
let mongo;
let server;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, url, token, body) {
  const res = await fetch(`${BASE}/api${url}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch { /* empty body */ }
  return { status: res.status, body: json };
}

async function signUp(name) {
  const email = `${name.toLowerCase()}@example.com`;
  const password = `pw-${name}-123456`;
  assert.equal((await api("POST", "/auth/register", null, { name, email, password })).status, 200);
  const login = await api("POST", "/auth/login", null, { email, password });
  assert.equal(login.status, 200);
  return { token: login.body.token, id: login.body.user._id, email };
}

before(async () => {
  mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 120000 } });
  server = spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, ".."),
    env: {
      ...process.env,
      PORT: String(PORT),
      MONGODB_URI: mongo.getUri("authz_test"),
      JWT_SECRET: "test-jwt-secret",
      SESSION_SECRET: "test-session-secret",
      CORS_ORIGIN: "http://localhost:3000",
      // Defined-but-empty so a developer's local .env can't enable real integrations
      GROQ_API_KEY: "",
      RESEND_API_KEY: "",
      GOOGLE_CLIENT_ID: "",
      GOOGLE_CLIENT_SECRET: "",
    },
    stdio: "ignore",
  });
  for (let i = 0; i < 60; i++) {
    try { await fetch(`${BASE}/api/projects`); return; } catch { await sleep(500); }
  }
  throw new Error("server did not start");
}, { timeout: 180000 });

after(async () => {
  if (server) server.kill();
  if (mongo) await mongo.stop();
});

test("authorization", async (t) => {
  const alice = await signUp("Alice"); // project owner
  const bob = await signUp("Bob");     // outsider, later a member
  const carol = await signUp("Carol"); // another owner (cross-project checks)

  await t.test("login never returns the password hash; rejects NoSQL operators", async () => {
    const login = await api("POST", "/auth/login", null, { email: alice.email, password: "pw-Alice-123456" });
    assert.equal(JSON.stringify(login.body).includes("password"), false);
    const inj = await api("POST", "/auth/login", null, { email: { $ne: null }, password: "x" });
    assert.equal(inj.status, 400);
  });

  const project = (await api("POST", "/projects", alice.token, { name: "Secret", description: "d" })).body;
  const task = (await api("POST", "/tasks", alice.token, { projectId: project._id, title: "T1" })).body;
  const carolProject = (await api("POST", "/projects", carol.token, { name: "Carol's" })).body;
  const carolTask = (await api("POST", "/tasks", carol.token, { projectId: carolProject._id, title: "C1" })).body;
  await api("POST", "/comments", alice.token, { taskId: task._id, text: "private note" });

  await t.test("anonymous requests are rejected", async () => {
    assert.equal((await api("GET", `/tasks/${project._id}`)).status, 401);
  });

  await t.test("an outsider cannot read or change anything in the project", async () => {
    const denied = [
      ["GET", `/tasks/${project._id}`],
      ["POST", "/tasks", { projectId: project._id, title: "evil" }],
      ["PUT", `/tasks/${task._id}`, { title: "pwned" }],
      ["DELETE", `/tasks/${task._id}`],
      ["PATCH", `/tasks/${task._id}/subtasks`, { subtasks: [{ text: "x" }] }],
      ["POST", `/tasks/${task._id}/time`, { hours: 1 }],
      ["GET", `/tasks/${task._id}/time`],
      ["GET", `/comments/${task._id}`],
      ["POST", "/comments", { taskId: task._id, text: "hi" }],
      ["GET", `/activity/task/${task._id}`],
      ["GET", `/projects/${project._id}/members`],
      ["PUT", `/projects/${project._id}`, { name: "pwned" }],
      ["DELETE", `/projects/${project._id}`],
      ["POST", `/projects/${project._id}/invite`, { email: bob.email }],
    ];
    for (const [method, url, body] of denied) {
      const r = await api(method, url, bob.token, body);
      assert.equal(r.status, 404, `${method} ${url} should be 404 for an outsider, got ${r.status}`);
    }
    // ...and nothing was actually modified
    const after = await api("GET", `/tasks/${project._id}`, alice.token);
    assert.equal(after.body.length, 1);
    assert.equal(after.body[0].title, "T1");
  });

  await t.test("lists, dashboard and search only show the caller's projects", async () => {
    assert.deepEqual((await api("GET", "/projects", bob.token)).body, []);
    assert.deepEqual((await api("GET", "/tasks/all", bob.token)).body, []);
    const s = (await api("GET", "/search?q=T1", bob.token)).body;
    assert.deepEqual(s, { tasks: [], projects: [] });
    assert.equal((await api("GET", "/search?q=(", bob.token)).status, 200); // regex chars are escaped
  });

  await t.test("socket: rejects missing token; non-members never receive project events", async () => {
    const noAuth = connect(BASE, { auth: {}, reconnection: false });
    await new Promise((resolve, reject) => {
      noAuth.on("connect", () => reject(new Error("connected without a token")));
      noAuth.on("connect_error", resolve);
    });
    noAuth.close();

    const aliceSock = connect(BASE, { auth: { token: alice.token }, reconnection: false });
    const bobSock = connect(BASE, { auth: { token: bob.token }, reconnection: false });
    await Promise.all([aliceSock, bobSock].map((s) => new Promise((r) => s.on("connect", r))));
    const got = { alice: 0, bob: 0 };
    aliceSock.on("task:created", () => got.alice++);
    bobSock.on("task:created", () => got.bob++);
    aliceSock.emit("join:project", project._id);
    bobSock.emit("join:project", project._id);
    await sleep(500);

    await api("POST", "/tasks", alice.token, { projectId: project._id, title: "live" });
    await sleep(500);
    assert.equal(got.alice, 1, "owner should receive the live event");
    assert.equal(got.bob, 0, "outsider must not receive the live event");
    aliceSock.close();
    bobSock.close();
  });

  await t.test("owner can invite; the member can work on tasks but not administer", async () => {
    assert.equal((await api("POST", `/projects/${project._id}/invite`, alice.token, { email: bob.email })).status, 200);

    assert.equal((await api("GET", `/tasks/${project._id}`, bob.token)).status, 200);
    assert.equal((await api("PUT", `/tasks/${task._id}`, bob.token, { status: "In Progress" })).status, 200);
    assert.equal((await api("POST", "/comments", bob.token, { taskId: task._id, text: "on it" })).status, 200);
    assert.equal((await api("POST", `/tasks/${task._id}/time`, bob.token, { hours: 2 })).status, 200);

    assert.equal((await api("PUT", `/projects/${project._id}`, bob.token, { name: "mine" })).status, 403);
    assert.equal((await api("DELETE", `/projects/${project._id}`, bob.token)).status, 403);
    assert.equal((await api("POST", `/projects/${project._id}/invite`, bob.token, { email: carol.email })).status, 403);
    assert.equal((await api("DELETE", `/projects/${project._id}/members/${alice.id}`, bob.token)).status, 403);
  });

  await t.test("mass assignment and cross-project references are blocked", async () => {
    // A member cannot move a task into someone else's project...
    await api("PUT", `/tasks/${task._id}`, bob.token, { projectId: carolProject._id, createdBy: bob.id });
    const stillHere = (await api("GET", `/tasks/${project._id}`, alice.token)).body.find((x) => x._id === task._id);
    assert.ok(stillHere, "task must remain in its original project");
    assert.notEqual(stillHere.createdBy._id, bob.id);

    // ...the owner cannot be swapped out via the update payload...
    await api("PUT", `/projects/${project._id}`, alice.token, { userId: bob.id, name: "Renamed" });
    const mine = (await api("GET", "/projects", alice.token)).body.find((p) => p._id === project._id);
    assert.equal(mine.name, "Renamed");
    assert.equal(mine.userId, alice.id);

    // ...dependencies can't point at another project's tasks (would leak their titles)...
    const dep = await api("PUT", `/tasks/${task._id}`, alice.token, { blockedBy: [carolTask._id] });
    assert.equal(dep.status, 400);

    // ...and tasks can only be assigned to project members.
    const assign = await api("PUT", `/tasks/${task._id}`, alice.token, { assigneeId: carol.id });
    assert.equal(assign.status, 400);
    assert.equal((await api("PUT", `/tasks/${task._id}`, alice.token, { assigneeId: bob.id })).status, 200);
  });

  await t.test("a member can leave; the owner cannot be removed; delete cascades", async () => {
    assert.equal((await api("DELETE", `/projects/${project._id}/members/${bob.id}`, bob.token)).status, 200);
    assert.equal((await api("GET", `/tasks/${project._id}`, bob.token)).status, 404);

    assert.equal((await api("DELETE", `/projects/${project._id}/members/${alice.id}`, alice.token)).status, 400);

    assert.equal((await api("DELETE", `/projects/${project._id}`, alice.token)).status, 200);
    assert.equal((await api("GET", `/comments/${task._id}`, alice.token)).status, 404);
  });
});
