import type { FastifyReply, FastifyRequest } from 'fastify';
import { db, nowIso, prep } from '../db/index.js';
import type { ProtectedRoute } from '../guards.js';

export function registerDashboardRoutes(
  app: { get: Function },
  protectedRoute: ProtectedRoute
): void {
  app.get('/api/today', protectedRoute(today));
  app.get('/api/activity', protectedRoute(activity));
}

function one(sql: string, ...params: unknown[]): number {
  const row = prep(sql).get(...params) as { n: number };
  return row.n;
}

/** The Today workspace counts — all computed from live data, nothing invented. */
function today(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const biz = u.businessId;
  const todayStr = nowIso().slice(0, 10);
  const monthStart = todayStr.slice(0, 7) + '-01';
  const renewalCutoff = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

  const counts = {
    jobsToday: one(
      "SELECT COUNT(*) AS n FROM work_orders WHERE business_id = ? AND scheduled_date = ? AND status IN ('new','scheduled','in_progress','waiting_parts','waiting_customer')",
      biz, todayStr
    ),
    jobsOverdue: one(
      "SELECT COUNT(*) AS n FROM work_orders WHERE business_id = ? AND scheduled_date < ? AND status IN ('new','scheduled','in_progress','waiting_parts','waiting_customer')",
      biz, todayStr
    ),
    awaitingParts: one(
      "SELECT COUNT(*) AS n FROM work_orders WHERE business_id = ? AND status = 'waiting_parts'",
      biz
    ),
    completedThisMonth: one(
      "SELECT COUNT(*) AS n FROM work_orders WHERE business_id = ? AND status IN ('completed','invoiced','closed') AND updated_at >= ?",
      biz, monthStart
    ),
    agreementsNearingRenewal: one(
      'SELECT COUNT(*) AS n FROM agreements WHERE business_id = ? AND end_date >= ? AND end_date <= ?',
      biz, todayStr, renewalCutoff
    ),
    unsentReports: one(
      `SELECT COUNT(*) AS n FROM work_orders wo
       WHERE wo.business_id = ? AND wo.status = 'completed'
         AND NOT EXISTS (SELECT 1 FROM work_order_events we WHERE we.work_order_id = wo.id AND we.event_type = 'report_shared')`,
      biz
    ),
    assetsWithoutDueDate: one(
      `SELECT COUNT(*) AS n FROM assets a WHERE a.business_id = ?
         AND NOT EXISTS (SELECT 1 FROM work_orders wo JOIN work_order_assets wa ON wa.work_order_id = wo.id
                          WHERE wa.asset_id = a.id AND wo.due_date IS NOT NULL)`,
      biz
    ),
  };

  // Prioritized action list: overdue first, then today's unassigned, then
  // completed-without-signoff, then renewals.
  const actions: { kind: string; label: string; detail: string; workOrderId?: string }[] = [];
  const overdue = prep(
      `SELECT wo.id, wo.ref, wo.scheduled_date, c.name AS customer_name, s.name AS site_name
       FROM work_orders wo JOIN customers c ON c.id = wo.customer_id JOIN sites s ON s.id = wo.site_id
       WHERE wo.business_id = ? AND wo.scheduled_date < ? AND wo.status IN ('new','scheduled','in_progress','waiting_parts','waiting_customer')
       ORDER BY wo.scheduled_date LIMIT 5`
    )
    .all(biz, todayStr) as { id: string; ref: string; scheduled_date: string; customer_name: string; site_name: string }[];
  for (const o of overdue) {
    actions.push({ kind: 'overdue', label: `${o.ref} overdue since ${o.scheduled_date}`, detail: `${o.customer_name} — ${o.site_name}`, workOrderId: o.id });
  }
  const unassigned = prep(
      `SELECT wo.id, wo.ref, c.name AS customer_name
       FROM work_orders wo JOIN customers c ON c.id = wo.customer_id
       WHERE wo.business_id = ? AND wo.status = 'new' AND wo.technician_id IS NULL
       ORDER BY wo.created_at LIMIT 5`
    )
    .all(biz) as { id: string; ref: string; customer_name: string }[];
  for (const w of unassigned) {
    actions.push({ kind: 'unassigned', label: `${w.ref} has no technician`, detail: w.customer_name, workOrderId: w.id });
  }
  const noSignoff = prep(
      `SELECT wo.id, wo.ref, c.name AS customer_name FROM work_orders wo JOIN customers c ON c.id = wo.customer_id
       WHERE wo.business_id = ? AND wo.status = 'completed'
         AND NOT EXISTS (SELECT 1 FROM acknowledgements ack WHERE ack.work_order_id = wo.id)
       LIMIT 5`
    )
    .all(biz) as { id: string; ref: string; customer_name: string }[];
  for (const w of noSignoff) {
    actions.push({ kind: 'signoff', label: `${w.ref} is waiting for customer sign-off`, detail: w.customer_name, workOrderId: w.id });
  }
  const renewals = prep(
      `SELECT ag.id, ag.name, ag.end_date, c.name AS customer_name FROM agreements ag JOIN customers c ON c.id = ag.customer_id
       WHERE ag.business_id = ? AND ag.end_date >= ? AND ag.end_date <= ? ORDER BY ag.end_date LIMIT 5`
    )
    .all(biz, todayStr, renewalCutoff) as { id: string; name: string; end_date: string; customer_name: string }[];
  for (const r of renewals) {
    actions.push({ kind: 'renewal', label: `${r.name} ends ${r.end_date}`, detail: r.customer_name });
  }

  // Last successful sync per technician (lost-phone visibility).
  const techSync = prep(
      `SELECT u.id, u.name, u.last_sync_at,
        (SELECT COUNT(*) FROM work_orders wo WHERE wo.technician_id = u.id
          AND wo.status NOT IN ('closed','cancelled','invoiced')) AS open_jobs
       FROM users u WHERE u.business_id = ? AND u.role = 'technician' AND u.is_active = 1`
    )
    .all(biz);

  return { counts, actions, techSync, serverTime: nowIso() };
}

function activity(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const limit = Math.min(Number((req.query as { limit?: string }).limit ?? 15), 50);
  return prep(
      `SELECT we.id, we.event_type, we.detail_json, we.created_at, u.name AS actor_name,
        wo.ref, c.name AS customer_name
       FROM work_order_events we
       JOIN users u ON u.id = we.actor_id
       JOIN work_orders wo ON wo.id = we.work_order_id
       JOIN customers c ON c.id = wo.customer_id
       WHERE we.business_id = ?
       ORDER BY we.created_at DESC LIMIT ?`
    )
    .all(u.businessId, limit);
}