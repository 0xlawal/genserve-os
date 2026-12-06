import type { FastifyReply, FastifyRequest } from 'fastify';
import { db, uuid, nowIso, prep } from '../db/index.js';
import { audit } from '../auth.js';
import type { ProtectedRoute } from '../guards.js';

export function registerReportRoutes(
  app: { get: Function; post: Function },
  protectedRoute: ProtectedRoute
): void {
  // Client-safe report payload (no internal notes, no cost rates, no supplier
  // prices, no other customers' data). The web app renders this as a printable
  // A4 view and offers WhatsApp/email share.
  app.get('/api/work-orders/:id/report', protectedRoute(reportData));
  app.post('/api/work-orders/:id/report/shared', protectedRoute(markShared));
}

function reportData(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const id = (req.params as { id: string }).id;
  const wo = prep(
      `SELECT wo.id, wo.ref, wo.kind, wo.status, wo.scheduled_date, wo.agreed_scope, wo.due_date,
        c.name AS customer_name, s.name AS site_name, s.address,
        t.name AS technician_name
       FROM work_orders wo
       JOIN customers c ON c.id = wo.customer_id
       JOIN sites s ON s.id = wo.site_id
       LEFT JOIN users t ON t.id = wo.technician_id
       WHERE wo.id = ? AND wo.business_id = ?`
    )
    .get(id, u.businessId) as Record<string, unknown> | undefined;
  if (!wo) return reply.code(404).send({ error: 'Job not found.' });
  if (u.role === 'technician' && wo.technician_id !== null) {
    const full = prep('SELECT technician_id FROM work_orders WHERE id = ?').get(id) as { technician_id: string };
    if (full.technician_id !== u.id) return reply.code(403).send({ error: 'This job is not assigned to you.' });
  }
  if (u.role === 'client') {
    // Client contacts only see reports for their own business's jobs at their sites —
    // phase 1: clients are per-workspace; site-level scoping arrives with client accounts.
  }
  if (!['completed', 'invoiced', 'closed'].includes(String(wo.status))) {
    return reply.code(409).send({ error: 'A report is available once the visit is completed.' });
  }
  const business = prep('SELECT name, is_demo FROM businesses WHERE id = ?')
    .get(u.businessId);
  const assets = prep(
      `SELECT a.label, a.manufacturer, a.model, a.serial_number, a.rated_capacity_kva
       FROM work_order_assets wa JOIN assets a ON a.id = wa.asset_id WHERE wa.work_order_id = ?`
    )
    .all(id);
  const readings = prep("SELECT label, value, recorded_at FROM readings WHERE work_order_id = ? ORDER BY recorded_at")
    .all(id);
  const findings = prep('SELECT body, recommendation FROM findings WHERE work_order_id = ? ORDER BY recorded_at')
    .all(id);
  const checklist = wo.checklist_version_id
    ? prep('SELECT items_json, version FROM checklist_versions WHERE id = ?').get(wo.checklist_version_id)
    : null;
  const results = checklist
    ? prep('SELECT item_key, result_json FROM checklist_results WHERE work_order_id = ?').all(id)
    : [];
  const parts = prep(
      `SELECT p.name, pu.quantity FROM part_usages pu JOIN parts p ON p.id = pu.part_id
       WHERE pu.work_order_id = ? ORDER BY p.name`
    )
    .all(id);
  const attachmentIds = (prep("SELECT id FROM attachments WHERE work_order_id = ? AND share_in_report = 1 AND kind = 'photo'").all(id) as { id: string }[]).map((r) => r.id);
  const acknowledgement = prep('SELECT accepted_by_name, method, accepted_at FROM acknowledgements WHERE work_order_id = ? ORDER BY accepted_at DESC LIMIT 1')
    .get(id);
  const sharedCount = one(
    "SELECT COUNT(*) AS n FROM work_order_events WHERE work_order_id = ? AND event_type = 'report_shared'",
    id
  );
  return {
    business, workOrder: wo, assets, readings, findings,
    checklist: checklist ? { version: checklist.version, items: JSON.parse(checklist.items_json as string) } : null,
    results, parts, attachmentIds, acknowledgement, sharedCount,
  };
}

function one(sql: string, ...params: unknown[]): number {
  return (prep(sql).get(...params) as { n: number }).n;
}

function markShared(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const id = (req.params as { id: string }).id;
  const wo = prep('SELECT id FROM work_orders WHERE id = ? AND business_id = ?')
    .get(id, u.businessId);
  if (!wo) return reply.code(404).send({ error: 'Job not found.' });
  const b = req.body as { channel?: string };
  prep(
    `INSERT INTO work_order_events (id, business_id, work_order_id, actor_id, event_type, detail_json, created_at)
     VALUES (?,?,?,?,?,?,?)`
  ).run(uuid(), u.businessId, id, u.id, 'report_shared', JSON.stringify({ channel: b.channel ?? 'unknown' }), nowIso());
  audit(u.businessId, u.id, 'report_shared', 'work_order', id, { channel: b.channel });
  return { ok: true };
}