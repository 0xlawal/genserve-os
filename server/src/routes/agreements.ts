import type { FastifyReply, FastifyRequest } from 'fastify';
import { db, uuid, nowIso, tx, prep } from '../db/index.js';
import { audit } from '../auth.js';
import { requireRole, type ProtectedRoute } from '../guards.js';

export function registerAgreementRoutes(
  app: { get: Function; post: Function },
  protectedRoute: ProtectedRoute
): void {
  app.get('/api/agreements', protectedRoute(listAgreements));
  app.post('/api/agreements', protectedRoute(createAgreement));
  app.get('/api/renewals', protectedRoute(listRenewals));
  app.get('/api/checklists', protectedRoute(listChecklists));
}

/** Checklist templates with their latest version — used when creating jobs. */
function listChecklists(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  return prep(
    `SELECT t.id AS template_id, t.name, v.id, v.version, v.items_json
     FROM checklist_templates t
     JOIN checklist_versions v ON v.template_id = t.id
     WHERE t.business_id = ?
       AND v.version = (SELECT MAX(v2.version) FROM checklist_versions v2 WHERE v2.template_id = t.id)
     ORDER BY t.name`
  ).all(u.businessId);
}

function listAgreements(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const rows = prep(
      `SELECT ag.*, c.name AS customer_name, u.name AS owner_name,
        (SELECT GROUP_CONCAT(a.label, '; ') FROM agreement_assets aa JOIN assets a ON a.id = aa.asset_id WHERE aa.agreement_id = ag.id) AS asset_labels,
        (SELECT MAX(we.created_at) FROM work_order_events we
          JOIN work_orders wo ON wo.id = we.work_order_id
          JOIN work_order_assets wa ON wa.work_order_id = wo.id
          JOIN agreement_assets aa2 ON aa2.asset_id = wa.asset_id
          WHERE aa2.agreement_id = ag.id AND we.event_type = 'completed') AS last_visit_at
       FROM agreements ag
       JOIN customers c ON c.id = ag.customer_id
       LEFT JOIN users u ON u.id = ag.owner_user_id
       WHERE ag.business_id = ?
       ORDER BY ag.end_date`
    )
    .all(u.businessId);
  return rows;
}

function createAgreement(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const blocked = requireRole(u, reply, 'dispatcher');
  if (blocked) return blocked;
  const b = req.body as {
    customerId?: string; name?: string; startDate?: string; endDate?: string;
    scope?: string; billingNote?: string; visitCadenceDays?: number;
    serviceHoursAllowance?: number; ownerUserId?: string; reminderWindowDays?: number;
    assetIds?: string[];
  };
  if (!b.customerId || !b.name?.trim() || !b.startDate || !b.endDate) {
    return reply.code(400).send({ error: 'Customer, name, start date and end date are required.' });
  }
  if (b.endDate < b.startDate) {
    return reply.code(400).send({ error: 'End date cannot be before the start date.' });
  }
  const cust = prep('SELECT id FROM customers WHERE id = ? AND business_id = ?')
    .get(b.customerId, u.businessId);
  if (!cust) return reply.code(404).send({ error: 'That customer does not exist in your workspace.' });

  const id = uuid();
  const ts = nowIso();
  tx(() => {
    prep(
      `INSERT INTO agreements (id, business_id, customer_id, name, start_date, end_date, scope, billing_note,
        visit_cadence_days, service_hours_allowance, owner_user_id, reminder_window_days, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      id, u.businessId, b.customerId, (b.name as string).trim(), b.startDate, b.endDate,
      b.scope ?? null, b.billingNote ?? null, b.visitCadenceDays ?? null,
      b.serviceHoursAllowance ?? null, b.ownerUserId ?? u.id, b.reminderWindowDays ?? 14, ts, ts
    );
    for (const assetId of b.assetIds ?? []) {
      const asset = prep('SELECT id FROM assets WHERE id = ? AND business_id = ?')
        .get(assetId, u.businessId);
      if (!asset) throw new Error(`Asset ${assetId} is not in your workspace.`);
      prep('INSERT INTO agreement_assets (agreement_id, asset_id) VALUES (?,?)').run(id, assetId);
    }
  });
  audit(u.businessId, u.id, 'agreement_created', 'agreement', id, { name: b.name });
  return reply.code(201).send({ id });
}

/** Agreements expiring within N days (30/60/90), with last completed visit. */
function listRenewals(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const days = Number((req.query as { days?: string }).days ?? 30);
  const cutoff = new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const today = nowIso().slice(0, 10);
  const rows = prep(
      `SELECT ag.id, ag.name, ag.end_date, ag.visit_cadence_days, c.name AS customer_name,
        c.phone AS customer_phone, c.contact_name, u.name AS owner_name,
        (SELECT GROUP_CONCAT(a.label, '; ') FROM agreement_assets aa JOIN assets a ON a.id = aa.asset_id WHERE aa.agreement_id = ag.id) AS asset_labels,
        (SELECT MAX(we.created_at) FROM work_order_events we
          JOIN work_orders wo ON wo.id = we.work_order_id
          JOIN work_order_assets wa ON wa.work_order_id = wo.id
          JOIN agreement_assets aa2 ON aa2.asset_id = wa.asset_id
          WHERE aa2.agreement_id = ag.id AND we.event_type = 'completed') AS last_visit_at
       FROM agreements ag
       JOIN customers c ON c.id = ag.customer_id
       LEFT JOIN users u ON u.id = ag.owner_user_id
       WHERE ag.business_id = ? AND ag.end_date >= ? AND ag.end_date <= ?
       ORDER BY ag.end_date`
    )
    .all(u.businessId, today, cutoff);
  return rows;
}