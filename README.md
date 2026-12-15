<div align="center">

# Nexus

**A real-time, full-stack project & task management app — Kanban boards, team collaboration, and AI-generated task breakdowns.**

[![Live Demo](https://img.shields.io/badge/Live_Demo-nexus--mu--beige.vercel.app-e11d6a?style=for-the-badge&logo=vercel&logoColor=white)](https://nexus-mu-beige.vercel.app)

![React](https://img.shields.io/badge/React_19-20232a?logo=react&logoColor=61DAFB)
![Node.js](https://img.shields.io/badge/Node.js-339933?logo=nodedotjs&logoColor=white)
![Express](https://img.shields.io/badge/Express_5-000000?logo=express&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-47A248?logo=mongodb&logoColor=white)
![Socket.io](https://img.shields.io/badge/Socket.io-010101?logo=socketdotio&logoColor=white)
![Groq](https://img.shields.io/badge/AI-Groq-f55036)

<br />

<img src="docs/screenshots/kanban-board.png" alt="Nexus Kanban board" width="900" />

</div>

---

## Overview

Nexus is a collaborative workspace where teams break projects into tasks, track them on a drag-and-drop Kanban board, and see changes from teammates **live** — no refresh needed. It was designed and built solo, end to end: a React single-page app, a REST + WebSocket API on Express, MongoDB for persistence, Google OAuth alongside password login, and an LLM-powered feature that turns a one-line goal into a reviewable task list.

## Features

| Feature | What it does |
|---|---|
| **Kanban board** | Drag-and-drop tasks across *To Do / In Progress / Done*, synced to every teammate in real time over WebSockets |
| **Rich tasks** | Priorities, due dates, assignees, color labels, subtask checklists with progress bars, time logging, and **blocked-by dependencies** |
| **AI task generation** | Describe a goal in plain English → an LLM proposes a prioritised task list you can review, deselect, and add in one click |
| **Collaboration** | Invite members by email, role-based membership (Owner / Member), threaded comments, and a full change-history timeline per task |
| **Auth** | Email + password (bcrypt, JWT) **and** "Continue with Google" (OAuth 2.0 via Passport) |
| **Dashboard** | At-a-glance stats, overdue and due-this-week widgets, recent projects |
| **Calendar** | Month / week / agenda views of tasks by due date, color-coded by priority |
| **Search & stats** | Global search across tasks and projects; per-project completion and priority charts |

## Screenshots

<table>
  <tr>
    <td width="50%"><b>Landing page</b><br /><img src="docs/screenshots/landing.png" alt="Landing page" /></td>
    <td width="50%"><b>Sign in</b><br /><img src="docs/screenshots/login.png" alt="Login page" /></td>
  </tr>
  <tr>
    <td width="50%"><b>Dashboard</b><br /><img src="docs/screenshots/dashboard.png" alt="Dashboard" /></td>
    <td width="50%"><b>Projects</b><br /><img src="docs/screenshots/projects.png" alt="Projects" /></td>
  </tr>
  <tr>
    <td width="50%"><b>AI task generation</b><br /><img src="docs/screenshots/ai-task-generation.png" alt="AI task generation" /></td>
    <td width="50%"><b>Calendar</b><br /><img src="docs/screenshots/calendar.png" alt="Calendar view" /></td>
  </tr>
  <tr>
    <td width="50%"><b>Task details &amp; checklist</b><br /><img src="docs/screenshots/task-detail.png" alt="Task details" /></td>
    <td width="50%"><b>Time tracking &amp; dependencies</b><br /><img src="docs/screenshots/task-tracking.png" alt="Time tracking and dependencies" /></td>
  </tr>
</table>

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 19, React Router 7, Bootstrap 5 / Reactstrap, Axios |
| Backend | Node.js, Express 5 |
| Database | MongoDB, Mongoose ODM |
| Auth | JWT, bcrypt, Passport.js (Google OAuth 2.0) |
| Real-time | Socket.io (project-scoped rooms) |
| AI | [Groq](https://groq.com) API (model configurable via `GROQ_MODEL`) |
| UI libraries | `@hello-pangea/dnd` (drag & drop), Recharts, `react-big-calendar` |
| Deployment | Vercel (frontend), Render (backend), MongoDB Atlas (database) |

## Architecture

```
  ┌─────────────────────┐   REST + JWT     ┌──────────────────────┐        ┌──────────────┐
  │  React SPA          │ ───────────────▶ │  Express API         │ ─────▶ │   MongoDB    │
  │  (Vercel)           │ ◀─────────────── │  (Render)            │ ◀───── │   (Atlas)    │
  │                     │                  │                      │        └──────────────┘
  │  Kanban · Calendar  │    Socket.io     │  auth · OAuth        │
  │  Dashboard · Search │ ◀══════════════▶ │  projects · tasks    │        ┌──────────────┐
  │                     │  live updates    │  comments · activity │ ─────▶ │   Groq LLM   │
  └─────────────────────┘                  │  AI task generator   │        └──────────────┘
                                           └──────────────────────┘
```

- **REST for data, WebSockets for presence.** Mutations go through the API, which then broadcasts `task:*` and `comment:*` events to a `project:<id>` Socket.io room so every open board updates instantly.
- **Two sign-in paths, one token.** Password login and Google OAuth both end by issuing the same signed JWT, so the rest of the API doesn't care how you authenticated.
- **Activity log.** Every task create / update / comment writes an `ActivityLog` entry, which powers the per-task history timeline.

### Security model

Authentication (who you are) and authorization (what you may touch) are separate layers:

| Role | Can do |
|---|---|
| **Owner** (project creator) | Everything: edit / delete the project, invite and remove members |
| **Member** (invited) | Read the project; create, edit and delete tasks; comment; log time; leave the project |
| **Outsider** | Nothing — every project, task, comment and activity endpoint answers `404`, so project ids can't even be probed |

- **One guard for every route.** `middleware/access.js` resolves the caller's role for any project or task id (`requireProject`, `requireTask`) and is applied to every endpoint that reads or writes project data.
- **Sockets are authenticated too.** Socket.io handshakes must carry a valid JWT, and `join:project` only succeeds for members, so live events never leak to outsiders.
- **No mass assignment.** Update endpoints whitelist and validate fields, so clients can't rewrite `userId`, `projectId` or `createdBy`. Assignees and task dependencies must belong to the same project.
- **Hardened inputs.** Non-string credentials are rejected (NoSQL operator injection), search input is regex-escaped, and the login response never includes the password hash.

These guarantees are enforced by an integration test suite that boots the real server against an in-memory MongoDB and attacks it as an outsider:

```bash
cd nexus-backend
npm test
```

### Project structure

```
Nexus/
├── nexus-frontend/        # React frontend
│   └── src/
│       ├── components/    # KanbanBoard, TaskCard, TaskDetailModal, AITaskModal, ...
│       ├── pages/         # Dashboard, Projects, ProjectDetails, Calendar, Search, auth pages
│       ├── context/       # AuthContext (token + user state)
│       ├── services/      # Axios API client
│       └── socket.js      # Socket.io client
├── nexus-backend/         # Express API
│   ├── models/            # User, Project, Task, ProjectMember, Comment, ActivityLog
│   ├── routes/            # auth, projects, tasks, comments, activity, search, ai
│   ├── middleware/        # JWT auth
│   └── server.js          # App entry: CORS, sessions, Socket.io
└── docs/                  # Screenshots and the project report
```

## Getting started

### Prerequisites

- Node.js 18+
- MongoDB — a local instance, or a free [MongoDB Atlas](https://www.mongodb.com/atlas) cluster

### 1. Clone and install

```bash
git clone https://github.com/bhavyabaweja/Nexus.git
cd Nexus

cd nexus-backend && npm install
cd ../nexus-frontend && npm install
```

### 2. Configure environment variables

```bash
cp nexus-backend/.env.example nexus-backend/.env
cp nexus-frontend/.env.example nexus-frontend/.env
```

Only `MONGODB_URI`, `JWT_SECRET` and `SESSION_SECRET` are needed to run; Google sign-in, AI generation and email are optional and are skipped when their keys are unset.

| Variable (`nexus-backend/.env`) | Description |
|---|---|
| `MONGODB_URI` | MongoDB connection string |
| `JWT_SECRET` / `SESSION_SECRET` | Long random strings (required in production) |
| `PORT` | Backend port (default `5000`) |
| `FRONTEND_URL` / `BACKEND_URL` | Used for OAuth redirects |
| `CORS_ORIGIN` | Comma-separated allowed origins. For local dev include **both** `http://localhost:3000` and `http://localhost:5000` (the CRA proxy forwards requests with the backend's origin) |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | *(optional)* From [Google Cloud Console](https://console.cloud.google.com/) → Credentials |
| `GROQ_API_KEY` / `GROQ_MODEL` | *(optional)* Free key from [console.groq.com](https://console.groq.com); `GROQ_MODEL` overrides the default model |
| `RESEND_API_KEY` / `FROM_EMAIL` | *(optional)* Transactional email for invites |

Generate strong secrets with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

### 3. Run it

```bash
# Terminal 1 — API (http://localhost:5000)
cd nexus-backend
npx nodemon server.js     # or: node server.js

# Terminal 2 — frontend (http://localhost:3000)
cd nexus-frontend
npm start
```

Open <http://localhost:3000>, register an account, and create your first project.

## Deployment

Two independently deployed services plus a managed database:

- **Frontend** → any static host (Vercel here). Root directory `nexus-frontend`, build command `npm run build`. Set `REACT_APP_BACKEND_URL` to the API's public URL.
- **Backend** → a host that supports long-running Node processes, needed for WebSockets (Render here). Root directory `nexus-backend`, start command `node server.js`.
- **Database** → MongoDB Atlas.

Set the backend env vars in the host's dashboard, point `FRONTEND_URL` / `BACKEND_URL` / `CORS_ORIGIN` at the real deployed URLs, and register `<BACKEND_URL>/api/auth/google/callback` as an authorized redirect URI in your Google OAuth client. In production the server refuses to start without `JWT_SECRET` and `SESSION_SECRET`.

## Known limitations & roadmap

Being upfront about what this is and isn't:

- [x] ~~Per-project authorization~~ — done, see [Security model](#security-model)
- [x] ~~Automated tests~~ — authorization integration suite added (`npm test`); frontend tests are still to do
- [ ] Rate limiting on the AI endpoint and auth routes
- [ ] Short-lived tokens with refresh / revocation (JWTs currently last 24h and live in `localStorage`)
- [ ] Wire email notifications (implemented in `mailer.js`) into the invite / assignment flows
- [ ] Ranked full-text search (currently a case-insensitive match)

## Documentation

A longer write-up covering design, schema, auth and real-time flow is in [`docs/Nexus_Project_Report.md`](docs/Nexus_Project_Report.md).
