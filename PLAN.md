# GenServe OS — Build Plan

Work-management product for independent generator service and maintenance companies in Nigeria.
Working name: **GenServe OS** (final name pending registry/domain/trademark check).

Product promise: **every generator your team services has a clear history, a due date, an assigned technician, and a completed report.**

---

## 1. What changed vs. the original brief (review improvements)

The original brief is sound. These are the concrete improvements made before building:

| # | Issue in brief | Improvement applied |
|---|----------------|---------------------|
| 1 | "Managed PostgreSQL" named as the default stack, but nothing is deployed yet | Build runs on an embedded relational DB (SQLite via Drizzle) behind a repository layer; the schema and queries are PostgreSQL-compatible so a managed Postgres is a config swap, not a rewrite. No hosting cost before the first paid customer. |
| 2 | Offline sync described as one flow | Split into an explicit **operation queue**: every offline edit is a UUID-tagged operation, applied idempotently server-side. Retries can never duplicate visits, parts, or readings. Per-job sync state is `saved_on_phone → syncing → synced / sync_failed`, never a cloud checkmark before server receipt. |
| 3 | Conflict resolution undefined | Last-write-wins is banned. Conflicting fields are stored as `conflict` records surfaced to the office for resolution; the office never loses a technician's work silently. |
| 4 | "Estimates/invoices only if validated" | Renewal follow-up and the **quote follow-up list** ship first (low complexity, high value). Invoice lifecycle (draft/sent/partly paid/paid/overdue/voided) ships as status tracking only — the product never holds or moves money. |
| 5 | PDF reports listed in release scope | Phase 1 generates a **print-ready, phone-readable service report** (A4 print stylesheet) with preview-before-send and share logging. True PDF rendering is Phase 2 once a design partner confirms layout. |
| 6 | Tenant isolation stated but not enforced mechanically | Every table carries `business_id`; every query is scoped by it through one middleware-injected context. Role checks run on the server for every write — UI hiding is cosmetic only. |
| 7 | Success metrics listed as wishes | The Today dashboard computes the real ones from live data: jobs due, jobs overdue, awaiting parts, completed this month, agreements nearing renewal, unsent reports, last-sync-per-technician. No chart walls, no invented numbers. |
| 8 | Seed/demo content risk | Demo workspace is clearly labelled `DEMO DATA` in the UI and is wiped/reset by script; live workspaces never see it. |

---

## 2. Non-negotiable product rules (from brief, enforced in code)

1. **Tenant isolation** — no user from one company can query or guess another's data; enforced server-side on every read and write.
2. **Never overwrite completed records silently** — corrections are new audit events; the original is kept, with who/when.
3. **UTC storage, local display** — timestamps stored UTC, shown in the user's timezone.
4. **Descriptive, not diagnostic** — the app records and organises; it never prescribes manufacturer intervals or diagnoses faults.
5. **Honest sync UI** — distinct states for saved-on-phone / syncing / synced / failed, with manual retry and plain-language recovery advice.
6. **No money movement** — invoice statuses and balances only; no payments, no card data, no bank credentials.
7. **Photos private** — signed, expiring links; client-facing reports exclude internal notes, cost rates, supplier prices, and other customers' data.
8. **Accessible field UI** — ≥48dp touch targets, one-handed reach, colour never the only status signal (text labels always).

## 3. Explicitly out of scope until customers pay for them

Fuel sensors/telemetry, fuel-theft or predictive claims, technician/parts marketplace, full ERP (accounting/payroll/procurement), route optimisation/GPS tracking, automated WhatsApp campaigns, consumer app, AI fault diagnosis.

---

## 4. Roles and permissions

| Role | Can |
|------|-----|
| Owner | Everything, incl. user management, settings, export, account closure |
| Dispatcher | Customers, sites, assets, imports, agreements, jobs, assignment, reports, renewals |
| Technician | Own assigned jobs only: checklists, readings, photos, parts, findings, sign-off, offline queue |
| Client contact (read-only) | Their own reports for their own sites |

---

## 5. Data model (Phase 1)

`businesses` · `users` · `customers` · `sites` · `assets` · `agreements` · `agreement_assets` ·
`checklist_templates` · `checklist_versions` · `work_orders` · `work_order_assets` · `work_order_events` (audit/status history) ·
`readings` · `checklist_results` · `findings` · `parts` · `part_usages` · `attachments` · `acknowledgements` ·
`estimates` · `invoices` · `sync_operations` · `sync_conflicts` · `audit_events` · `imports`

Every row except `businesses`/`users` carries `business_id`. Work-order status sequence:
`new → scheduled → in_progress → waiting_parts | waiting_customer → completed → invoiced → closed`, plus `cancelled` with a mandatory reason.

---

## 6. Offline sync contract (Phase 1 core)

- Technician's PWA caches **only** assigned jobs + the asset history + checklist version each job needs.
- Each edit is an operation `{id: uuid, jobId, type, payload, clientTimestamp, baseVersion}` persisted in IndexedDB before any network call.
- Server applies operations in a transaction, idempotent on `operation.id`; version mismatch → conflict record, both versions preserved.
- Office sees per-technician **last successful sync**; a lost phone/cleared storage loses unsynced jobs — the app says so plainly, and the business has a lost-device revoke path.
- States shown to the technician: *Saved on this phone — waiting to sync*, *Syncing…*, *Synced*, *Sync failed — retry*.

---

## 7. Build phases

| Phase | Content | Status |
|-------|---------|--------|
| 0 | This plan, repo, design system, DB schema + migrations | ✅ done |
| 1 | Auth + roles, tenant isolation, customers/sites/assets, CSV import with duplicate checks, agreements + due lists, work orders + assignment + status history, Today dashboard, renewals list | ✅ done |
| 2 | Technician PWA: assigned-job list, checklists, readings, photos, parts, findings, sign-off, offline queue + sync + conflict review | ✅ done |
| 3 | Service report (preview, print/share, share logging), estimate/invoice status tracking, exports, audit trail review | ✅ done (print/PDF refinement pending design partner) |
| 4 | Production ops: backups + restore drill, privacy notice, support workflow, error-state pass, onboarding docs, real deployment with paid design partners | ⬜ |

Phases 0–3 are the engineering track; the go-to-market track (15 interviews → 3 paid design partners in Lagos) runs in parallel per the brief. **No launch to customer data before phase 4 gates pass.**

---

## 8. Interface direction (binding)

- Trustworthy operations software: clean, calm, legible, quick to scan. Light background, dark text, **one brand colour (deep green), one high-contrast action colour**. Amber/red reserved strictly for overdue and urgent — never colour alone.
- Typography: **IBM Plex Sans** (UI) + **IBM Plex Mono** (meter readings, IDs, timestamps). No banned display fonts (Bricolage Grotesque, Instrument Serif are prohibited), no gradient headlines, no oversized hero type.
- Desktop opens on a **Today** workspace: 4–6 counts, prioritized action list, recent activity. No chart wall.
- Assets: searchable table (customer, site, label, model, last service, next due, meter reading, agreement status, open issue) + filters; click → reverse-chronological asset timeline. Full text labels, no icon-only UI.
- Job page: compact status header + readable event timeline; customer → asset → schedule → technician → checklist → photos → notes → sign-off in one predictable order; no pop-up chains for reschedule/assign.
- Technician mobile: large job cards (time, site, asset label, type, status); first tap = directions + contact, next = checklist; large numeric hour-meter input; in-context camera; autosaved notes; sticky *Save and continue* / *Complete visit*; offline banner visible without covering the form.
- Real states designed, not stubbed: first-use setup, loading, empty lists, no network, pending/failed sync, duplicate import, missing contact, cancelled job, sign-off pending, attachment failure, expired login.
- Nigerian business examples in samples/onboarding (marked DEMO until removed).

---

## 9. Stack

- **Monorepo**: `server` (Fastify + TypeScript + Drizzle + SQLite→Postgres-ready) and `web` (React + TypeScript + Vite + Tailwind + vite-plugin-pwa).
- Modular monolith; background reminder/report jobs via a simple scheduler until volume justifies a queue.
- Private object storage for photos/reports at deploy time; local disk volume in dev.
- Auth: server-issued session tokens, scrypt password hashing, least-privilege roles checked per request.

## 10. Success metrics (computed from live data, per customer, baselined first 2 months)

On-time documented visits % · report-within-24h % · completion→report-to-customer median · office time-to-find-history (before/after) · agreements renewed-or-followed-up % · weekly active dispatchers/technicians · sync failures/duplicates per account · paid renewal at month 3.