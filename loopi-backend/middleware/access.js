/**
 * Project-level authorization.
 *
 * `auth` (middleware/auth.js) proves *who* the caller is. This module decides
 * whether that user may touch a given project (and, through it, its tasks,
 * comments and activity).
 *
 *   Owner  — the project's creator: full control (settings, delete, members)
 *   Member — invited collaborator: can work with tasks and comments
 *
 * Callers who are not part of a project get a 404 (not 403), so the API does
 * not reveal which project ids exist.
 */
const Project = require("../models/Project");
const ProjectMember = require("../models/ProjectMember");
const Task = require("../models/Task");

const OBJECT_ID = /^[a-f\d]{24}$/i;

/** Strict ObjectId check — rejects objects (NoSQL operators), numbers, and 12-char strings. */
const isId = (v) => typeof v === "string" && OBJECT_ID.test(v);

/** Returns "Owner", "Member", or null if `userId` has no access to the project. */
async function getProjectRole(projectId, userId) {
  if (!isId(String(projectId)) || !isId(String(userId))) return null;
  const project = await Project.findById(projectId).select("userId");
  if (!project) return null;
  if (String(project.userId) === String(userId)) return "Owner";
  const membership = await ProjectMember.findOne({ projectId, userId }).select("role");
  return membership ? membership.role : null;
}

/** Loads a task and the caller's role in the task's project. `role` is null if no access. */
async function getTaskAccess(taskId, userId) {
  if (!isId(String(taskId))) return { task: null, role: null };
  const task = await Task.findById(taskId);
  if (!task) return { task: null, role: null };
  const role = await getProjectRole(task.projectId, userId);
  return { task, role: role };
}

/** Route guard: caller must belong to the project in `req.params[param]`. */
const requireProject = (param = "id", { ownerOnly = false } = {}) => async (req, res, next) => {
  try {
    const role = await getProjectRole(req.params[param], req.userId);
    if (!role) return res.status(404).json({ error: "Project not found" });
    if (ownerOnly && role !== "Owner") {
      return res.status(403).json({ error: "Only the project owner can do this" });
    }
    req.projectRole = role;
    next();
  } catch (err) {
    res.status(500).json({ error: "Authorization check failed" });
  }
};

/** Route guard: caller must belong to the project that owns the task in `req.params[param]`. */
const requireTask = (param = "id") => async (req, res, next) => {
  try {
    const { task, role } = await getTaskAccess(req.params[param], req.userId);
    if (!task || !role) return res.status(404).json({ error: "Task not found" });
    req.task = task;
    req.projectRole = role;
    next();
  } catch (err) {
    res.status(500).json({ error: "Authorization check failed" });
  }
};

/** Copies only the listed keys that are present on `source`. Prevents mass assignment. */
const pick = (source, keys) =>
  keys.reduce((out, k) => {
    if (source && Object.prototype.hasOwnProperty.call(source, k)) out[k] = source[k];
    return out;
  }, {});

module.exports = { isId, getProjectRole, getTaskAccess, requireProject, requireTask, pick };
