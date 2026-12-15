# Nexus — frontend

React single-page app for [Nexus](../README.md). See the root README for the full overview, architecture, and setup instructions.

```bash
npm install
cp .env.example .env
npm start        # http://localhost:3000 (proxies /api to http://localhost:5000)
npm run build    # production build
```

The API lives in [`../loopi-backend`](../loopi-backend) and must be running for the app to work.
