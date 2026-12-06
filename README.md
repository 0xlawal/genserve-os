# GenServe OS

Work management for Nigerian generator service and maintenance companies.
Every serviced generator gets a record, a due date, an assigned technician, and a completed report — online or offline.

Read [PLAN.md](PLAN.md) for the build plan, product rules, and phase status.

## Repo layout

```
server/   Fastify + TypeScript modular monolith (Drizzle ORM, SQLite now / Postgres-ready)
web/      React + Vite + Tailwind PWA — office desktop view + technician mobile view
```

## Development

```bash
npm install          # installs both workspaces
npm run db:migrate   # create/upgrade the database schema
npm run db:seed      # load the clearly-marked DEMO workspace
npm run dev          # server :4000 + web :5173 together
```

Demo sign-in (DEMO workspace only): `owner@demo.genserve.test` / `demo-pass-1234`,
`dispatch@demo.genserve.test` / `demo-pass-1234`, `tech@demo.genserve.test` / `demo-pass-1234`.

## Tests

```bash
npm test             # server regression tests (auth, tenant isolation, sync idempotency)
node smoke.mjs       # end-to-end API check against a running server
```

## Deployment

The server can serve the built web app itself, which is the simplest and safest
option: one origin, no CORS, no API base URL to configure.

```bash
npm run build        # compiles server/ to dist/ and web/ to dist/
NODE_ENV=production \
GENSERVE_DB=/data/genserve.db \
GENSERVE_UPLOADS=/data/uploads \
node server/dist/index.js
```

Or with Docker (builds both, serves both):

```bash
docker build -t genserve-os .
docker run -p 4000:4000 -v genserve-data:/data genserve-os
```

### Required before real customer data

| Setting | Why |
|---|---|
| `GENSERVE_DB` on a **persistent volume** | The default path sits inside the source tree and is wiped on every redeploy. |
| `GENSERVE_UPLOADS` on a **persistent volume** | Same — every service photo and signature lives here. |
| `NODE_ENV=production` | Binds `0.0.0.0` and enables the service worker. |
| HTTPS at the proxy | Session tokens travel in the `Authorization` header. |
| Node 22+ | The database layer uses the built-in `node:sqlite` module. |

### Split deployment (web and API on different hosts)

Set `VITE_API_BASE_URL` when building the web app, and `GENSERVE_WEB_ORIGIN` on
the API to the web app's origin:

```bash
VITE_API_BASE_URL=https://api.example.com npm run build -w web
GENSERVE_WEB_ORIGIN=https://app.example.com node server/dist/index.js
```

See [.env.example](.env.example) for every variable.

## Status

Phases 0–3 of [PLAN.md](PLAN.md) complete. Not yet deployed; no real customer
data. Phase 4 (backups, restore drill, privacy notice, support workflow) gates
the first paid workspace.