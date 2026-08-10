# Nexus

Nexus is a full-stack collaborative project and task management app — projects broken into tasks, tracked on a drag-and-drop Kanban board, with real-time updates across everyone viewing the same project. Built solo end-to-end: a React frontend, an Express/MongoDB backend, WebSocket-based live sync, Google OAuth alongside password login, and an AI feature that turns a plain-language goal into a structured task list.

## Features

- **Projects & tasks** — create projects, break them into tasks with priority, due dates, and assignees
- **Kanban board** — drag-and-drop across Pending / In Progress / Completed, synced live via WebSockets
- **Task detail** — labels, subtask checklists with progress tracking, time logging, task dependencies (blocked-by), threaded comments, and a full change-history timeline per task
- **Auth** — email/password login and "Sign in with Google" (OAuth 2.0), both issuing the same signed session token
- **Team collaboration** — invite members to a project by email, role-based membership (Owner/Member)
- **AI task generation** — describe a goal in plain language; an LLM (Llama 3.3 70B via Groq) breaks it into a reviewable, editable list of suggested tasks
- **Dashboard** — stat overview, overdue/upcoming widgets, recent projects
- **Calendar view** — tasks laid out by due date (month/week/agenda)
- **Global search** — across task titles and project names
- **Stats** — per-project completion and priority breakdown chart

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 19, React Router 7, Bootstrap 5 / Reactstrap, Axios |
| Backend | Node.js, Express 5 |
| Database | MongoDB (Mongoose ODM) |
| Auth | JWT, bcrypt, Passport.js (Google OAuth 2.0) |
| Real-time | Socket.io |
| AI | Groq API (Llama 3.3 70B) |
| Drag & drop | @hello-pangea/dnd |
| Charts / Calendar | Recharts, react-big-calendar |
| Deployment | Vercel (frontend), Render (backend), MongoDB Atlas (database) |

## Project structure

```
fullstackproject/
├── nexus/               # React frontend
│   ├── src/
│   │   ├── components/  # Kanban board, task modal, AI modal, sidebar, etc.
│   │   ├── pages/       # Dashboard, Projects, Calendar, Search, Auth pages
│   │   ├── context/     # AuthContext (token/user state)
│   │   ├── services/    # Axios API client
│   │   └── socket.js    # Socket.io client
│   └── package.json
│
└── loopi-backend/       # Express backend
    ├── models/          # User, Project, Task, ProjectMember, Comment, ActivityLog
    ├── routes/          # auth, projects, tasks, comments, activity, search, ai
    ├── middleware/       # JWT auth middleware
    ├── mailer.js        # Resend email integration
    └── server.js        # App entry point, CORS, sessions, Socket.io
```

## Getting started

### Prerequisites

- Node.js 18+
- A MongoDB instance (local, or a free [MongoDB Atlas](https://www.mongodb.com/atlas) cluster)

### 1. Clone and install

```bash
git clone https://github.com/bhavyabaweja/fullstackproject.git
cd fullstackproject

cd loopi-backend && npm install
cd ../nexus && npm install
```

### 2. Configure environment variables

Copy each `.env.example` to `.env` and fill in your own values.

```bash
cp loopi-backend/.env.example loopi-backend/.env
cp nexus/.env.example nexus/.env
```

**`loopi-backend/.env`**

| Variable | Description |
|---|---|
| `MONGODB_URI` | MongoDB connection string |
| `JWT_SECRET` | Secret used to sign login tokens |
| `SESSION_SECRET` | Secret used for the short-lived OAuth handshake session |
| `PORT` | Backend port (defaults to `5000`) |
| `FRONTEND_URL` / `BACKEND_URL` | Used for OAuth redirects |
| `CORS_ORIGIN` | Comma-separated list of allowed frontend origins |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | From [Google Cloud Console](https://console.cloud.google.com/) → APIs & Services → Credentials |
| `GROQ_API_KEY` | From [console.groq.com](https://console.groq.com) — powers AI task generation |
| `RESEND_API_KEY` / `FROM_EMAIL` | For transactional email (invites/assignments) |

**`nexus/.env`**

| Variable | Description |
|---|---|
| `REACT_APP_BACKEND_URL` | Leave empty for same-origin/dev-proxy setups; set explicitly when the frontend and backend are on different origins |

### 3. Run it

```bash
# Terminal 1 — backend
cd loopi-backend
node server.js          # or: npx nodemon server.js (for auto-restart on changes)

# Terminal 2 — frontend
cd nexus
npm start
```

The frontend runs on `http://localhost:3000` and proxies API calls to the backend on `http://localhost:5000`.

## Deployment

This app is designed to run as two independently deployed services:

- **Frontend** → any static host (deployed here on Vercel)
- **Backend** → any host that supports a long-running Node process, needed for WebSocket connections (deployed here on Render)
- **Database** → MongoDB Atlas

Set the same environment variables listed above in each platform's dashboard, pointing `FRONTEND_URL` / `BACKEND_URL` / `CORS_ORIGIN` at the real deployed addresses, and register the backend's `/api/auth/google/callback` URL as an authorized redirect URI in the Google Cloud OAuth client.

The backend can also serve the frontend's production build directly from a single process (see `server.js`) — useful for quick demos through a tunnel like ngrok without dealing with cross-origin configuration at all.

## Known limitations

- No per-project authorization check beyond a valid login — routes verify *who* you are but not that you're a member of the project you're acting on
- No automated test coverage
- Email notifications (invite/assignment) are implemented but not currently wired into the invite/assignment flows
- Search is a simple case-insensitive match on task titles and project names, not a ranked full-text search
- No rate limiting on the AI task-generation endpoint
