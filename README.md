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

## Status

Phase 0–1 of [PLAN.md](PLAN.md) in progress. Not deployed; no real customer data yet.