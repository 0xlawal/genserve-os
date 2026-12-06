import type { FastifyReply, FastifyRequest } from 'fastify';
import { uuid, nowIso, prep } from '../db/index.js';
import { audit } from '../auth.js';
import { requireRole, type ProtectedRoute } from '../guards.js';

// Status tracking only — the product never holds or moves money. No payment
// amounts are collected beyond the totals the office records itself.

const ESTIMATE_STATUS = ['draft', 'sent', 'approved', 'declined', 'expired'] as const;
const INVOICE_STATUS = ['draft', 'sent', 'partly_paid', 'paid', 'overdue', 'voided'] as const;

export function registerMoneyRoutes(
  app: { get: Function; post: Function; patch: Function },
  protectedRoute: ProtectedRoute
): void {
  app.get('/api/estimates', protectedRoute(listEstimates));
  app.post('/api/estimates', protectedRoute(createEstimate));
  app.patch('/api/estimates/:id', protectedRoute(updateEstimate));
  app.get('/api/invoices', protectedRoute(listInvoices));
  app.post('/api/invoices', protectedRoute(createInvoice));
  app.patch('/api/invoices/:id', protectedRoute(updateInvoice));
}

function listEstimates(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const blocked = requireRole(u, reply, 'dispatcher');
  if (blocked) return blocked;
  return prep(
    `SELECT e.id, e.ref, e.work_order_id, e.status, e.total, e.valid_until, e.follow_up_date,
      c.name AS customer_name, wo.ref AS job_ref
     FROM estimates e
     LEFT JOIN work_orders wo ON wo.id = e.work_order_id
     LEFT JOIN customers c ON c.id = wo.customer_id
     WHERE e.business_id = ? ORDER BY e.created_at DESC`
  ).all(u.businessId);
}

function createEstimate(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const blocked = requireRole(u, reply, 'dispatcher');
  if (blocked) return blocked;
  const b = req.body as { ref?: string; workOrderId?: string; total?: number; validUntil?: string; followUpDate?: string };
  if (!b.ref?.trim()) return reply.code(400).send({ error: 'Estimate reference is required.' });
  const ts = nowIso();
  const id = uuid();
  prep(
    `INSERT INTO estimates (id, business_id, work_order_id, ref, status, total, valid_until, follow_up_date, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`
  ).run(id, u.businessId, b.workOrderId ?? null, b.ref.trim(), 'draft', b.total ?? null, b.validUntil ?? null, b.followUpDate ?? null, ts, ts);
  audit(u.businessId, u.id, 'estimate_created', 'estimate', id, { ref: b.ref.trim() });
  return { id, status: 'draft' };
}

function updateEstimate(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const blocked = requireRole(u, reply, 'dispatcher');
  if (blocked) return blocked;
  const row = prep('SELECT * FROM estimates WHERE id = ? AND business_id = ?')
    .get((req.params as { id: string }).id, u.businessId) as Record<string, unknown> | undefined;
  if (!row) return reply.code(404).send({ error: 'Estimate not found.' });
  const b = req.body as { status?: string; total?: number; followUpDate?: string };
  if (b.status && !ESTIMATE_STATUS.includes(b.status as (typeof ESTIMATE_STATUS)[number])) {
    return reply.code(400).send({ error: `Status must be one of: ${ESTIMATE_STATUS.join(', ')}.` });
  }
  const sets: string[] = ['updated_at = ?'];
  const params: unknown[] = [nowIso()];
  if (b.status) { sets.push('status = ?'); params.push(b.status); }
  if (b.total !== undefined) { sets.push('total = ?'); params.push(b.total); }
  if (b.followUpDate !== undefined) { sets.push('follow_up_date = ?'); params.push(b.followUpDate); }
  params.push(row.id as string, u.businessId);
  prep(`UPDATE estimates SET ${sets.join(', ')} WHERE id = ? AND business_id = ?`).run(...params);
  audit(u.businessId, u.id, 'estimate_updated', 'estimate', row.id as string, { status: b.status });
  return { ok: true };
}

function listInvoices(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const blocked = requireRole(u, reply, 'dispatcher');
  if (blocked) return blocked;
  return prep(
    `SELECT i.id, i.ref, i.work_order_id, i.status, i.total, i.balance, i.follow_up_date,
      c.name AS customer_name, wo.ref AS job_ref
     FROM invoices i
     LEFT JOIN work_orders wo ON wo.id = i.work_order_id
     LEFT JOIN customers c ON c.id = wo.customer_id
     WHERE i.business_id = ? ORDER BY i.created_at DESC`
  ).all(u.businessId);
}

function createInvoice(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const blocked = requireRole(u, reply, 'dispatcher');
  if (blocked) return blocked;
  const b = req.body as { ref?: string; workOrderId?: string; total?: number; balance?: number; followUpDate?: string };
  if (!b.ref?.trim()) return reply.code(400).send({ error: 'Invoice reference is required.' });
  const ts = nowIso();
  const id = uuid();
  const total = b.total ?? null;
  const balance = b.balance ?? total;
  prep(
    `INSERT INTO invoices (id, business_id, work_order_id, ref, status, total, balance, follow_up_date, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`
  ).run(id, u.businessId, b.workOrderId ?? null, b.ref.trim(), 'draft', total, balance, b.followUpDate ?? null, ts, ts);
  audit(u.businessId, u.id, 'invoice_created', 'invoice', id, { ref: b.ref.trim() });
  return { id, status: 'draft' };
}

function updateInvoice(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const blocked = requireRole(u, reply, 'dispatcher');
  if (blocked) return blocked;
  const row = prep('SELECT * FROM invoices WHERE id = ? AND business_id = ?')
    .get((req.params as { id: string }).id, u.businessId) as Record<string, unknown> | undefined;
  if (!row) return reply.code(404).send({ error: 'Invoice not found.' });
  const b = req.body as { status?: string; total?: number; balance?: number; followUpDate?: string };
  if (b.status && !INVOICE_STATUS.includes(b.status as (typeof INVOICE_STATUS)[number])) {
    return reply.code(400).send({ error: `Status must be one of: ${INVOICE_STATUS.join(', ')}.` });
  }
  // Keeping the job status coherent with the invoice lifecycle.
  if (b.status === 'paid' || b.status === 'partly_paid') {
    const woId = row.work_order_id as string | null;
    if (woId) {
      const wo = prep('SELECT status FROM work_orders WHERE id = ? AND business_id = ?').get(woId, u.businessId) as { status: string } | undefined;
      if (wo && wo.status === 'completed') {
        prep(`UPDATE work_orders SET status = 'invoiced', updated_at = ? WHERE id = ?`).run(nowIso(), woId);
      }
    }
  }
  const sets: string[] = ['updated_at = ?'];
  const params: unknown[] = [nowIso()];
  if (b.status) { sets.push('status = ?'); params.push(b.status); }
  if (b.total !== undefined) { sets.push('total = ?'); params.push(b.total); }
  if (b.balance !== undefined) { sets.push('balance = ?'); params.push(b.balance); }
  if (b.followUpDate !== undefined) { sets.push('follow_up_date = ?'); params.push(b.followUpDate); }
  params.push(row.id as string, u.businessId);
  prep(`UPDATE invoices SET ${sets.join(', ')} WHERE id = ? AND business_id = ?`).run(...params);
  audit(u.businessId, u.id, 'invoice_updated', 'invoice', row.id as string, { status: b.status });
  return { ok: true };
}