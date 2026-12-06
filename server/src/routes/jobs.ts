import type { FastifyReply, FastifyRequest } from 'fastify';
import { db, uuid, nowIso, tx, prep } from '../db/index.js';
import { audit } from '../auth.js';
import { requireRole, type ProtectedRoute } from '../guards.js';

const VALID_STATUS = [
  'new', 'scheduled', 'in_progress', 'waiting_parts', 'waiting_customer',
  'completed', 'invoiced', 'closed', 'cancelled',
] as const;

const OFFICE_ROLES = new Set(['owner', 'dispatcher']);

export function registerJobRoutes(
  app: { get: Function; post: Function; patch: Function },
  protectedRoute: ProtectedRoute
): void {
  app.get('/api/technicians', protectedRoute((req: FastifyRequest, reply: FastifyReply) => {
    const u = req.user;
    const blocked = requireRole(u, reply, 'dispatcher');
    if (blocked) return blocked;
    return prep("SELECT id, name, phone FROM users WHERE business_id = ? AND role = 'technician' AND is_active = 1 ORDER BY name").all(u.businessId);
  }));
  app.get('/api/work-orders', protectedRoute(listWorkOrders));
  app.post('/api/work-orders', protectedRoute(createWorkOrder));
  app.get('/api/work-orders/:id', protectedRoute(getWorkOrder));
  app.patch('/api/work-orders/:id/status', protectedRoute(changeStatus));
  app.patch('/api/work-orders/:id/assign', protectedRoute(assignTechnician));
  app.patch('/api/work-orders/:id/reschedule', protectedRoute(reschedule));
  app.post('/api/work-orders/:id/events', protectedRoute(addEvent));
}

function listWorkOrders(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const q = req.query as { status?: string; technicianId?: string; date?: string; mine?: string };
  const clauses: string[] = ['wo.business_id = ?'];
  const params: unknown[] = [u.businessId];
  if (q.status) { clauses.push('wo.status = ?'); params.push(q.status); }
  if (q.date) { clauses.push('wo.scheduled_date = ?'); params.push(q.date); }
  let technicianId = q.technicianId;
  if (q.mine === 'true' || u.role === 'technician') {
    technicianId = u.id;
    clauses.push('wo.technician_id = ?');
    params.push(u.id);
  } else if (technicianId) {
    clauses.push('wo.technician_id = ?');
    params.push(technicianId);
  }
  const rows = prep(
    `SELECT wo.*, c.name AS customer_name, s.name AS site_name, s.address, s.access_notes,
        s.contact_name AS site_contact_name, s.contact_phone AS site_contact_phone,
        t.name AS technician_name, t.phone AS technician_phone,
        (SELECT GROUP_CONCAT(a.label, '; ') FROM work_order_assets wa JOIN assets a ON a.id = wa.asset_id WHERE wa.work_order_id = wo.id) AS asset_labels
       FROM work_orders wo
       JOIN customers c ON c.id = wo.customer_id
       JOIN sites s ON s.id = wo.site_id
       LEFT JOIN users t ON t.id = wo.technician_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY wo.scheduled_date IS NULL, wo.scheduled_date, wo.scheduled_time`
    ).all(...params);
  return rows;
}

/**
 * Next job reference. Counting rows breaks as soon as a job is deleted or two
 * requests race (both read the same count, the UNIQUE(business_id, ref) then
 * rejects the second with a 500). Take the highest existing number instead and
 * retry on collision.
 */
function nextRef(businessId: string): string {
  const row = prep(
    `SELECT MAX(CAST(SUBSTR(ref, 4) AS INTEGER)) AS n FROM work_orders
     WHERE business_id = ? AND ref LIKE 'WO-%'`
  ).get(businessId) as { n: number | null };
  return `WO-${String((row.n ?? 0) + 1).padStart(4, '0')}`;
}

function createWorkOrder(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const blocked = requireRole(u, reply, 'dispatcher');
  if (blocked) return blocked;
  const b = req.body as {
    kind?: string; customerId?: string; siteId?: string; agreementId?: string;
    technicianId?: string; scheduledDate?: string; scheduledTime?: string;
    priority?: string; accessInstructions?: string; agreedScope?: string;
    assetIds?: string[]; checklistVersionId?: string; dueDate?: string;
  };
  const validKinds = ['maintenance', 'breakdown', 'inspection', 'installation', 'followup'];
  if (!b.kind || !validKinds.includes(b.kind)) {
    return reply.code(400).send({ error: 'Job type must be maintenance, breakdown, inspection, installation or follow-up.' });
  }
  if (!b.customerId || !b.siteId) return reply.code(400).send({ error: 'Customer and site are required.' });
  const site = prep('SELECT id FROM sites WHERE id = ? AND business_id = ? AND customer_id = ?')
    .get(b.siteId, u.businessId, b.customerId);
  if (!site) return reply.code(400).send({ error: 'That site does not belong to that customer in your workspace.' });
  if (!b.assetIds || b.assetIds.length === 0) {
    return reply.code(400).send({ error: 'Link at least one generator asset to the job.' });
  }
  for (const assetId of b.assetIds) {
    const asset = prep('SELECT id FROM assets WHERE id = ? AND business_id = ?').get(assetId, u.businessId);
    if (!asset) return reply.code(400).send({ error: 'One of the assets is not in your workspace.' });
  }

  const id = uuid();
  const ts = nowIso();
  const status = b.technicianId && b.scheduledDate ? 'scheduled' : 'new';

  // Two dispatchers creating a job at the same moment can compute the same
  // reference. Retry with a fresh one instead of surfacing a 500.
  let ref = '';
  for (let attempt = 0; attempt < 5; attempt++) {
    ref = nextRef(u.businessId);
    try {
      tx(() => {
        prep(
          `INSERT INTO work_orders (id, business_id, ref, kind, status, priority, customer_id, site_id,
            agreement_id, checklist_version_id, technician_id, scheduled_date, scheduled_time,
            access_instructions, agreed_scope, due_date, created_by, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
        ).run(
          id, u.businessId, ref, b.kind, status, b.priority === 'urgent' ? 'urgent' : 'normal',
          b.customerId, b.siteId, b.agreementId ?? null, b.checklistVersionId ?? null,
          b.technicianId ?? null, b.scheduledDate ?? null, b.scheduledTime ?? null,
          b.accessInstructions ?? null, b.agreedScope ?? null, b.dueDate ?? null, u.id, ts, ts
        );
        for (const assetId of b.assetIds ?? []) {
          prep('INSERT INTO work_order_assets (work_order_id, asset_id) VALUES (?,?)').run(id, assetId);
        }
        prep(
          `INSERT INTO work_order_events (id, business_id, work_order_id, actor_id, event_type, detail_json, created_at)
           VALUES (?,?,?,?,?,?,?)`
        ).run(uuid(), u.businessId, id, u.id, 'created', JSON.stringify({ kind: b.kind, ref }), ts);
        if (b.technicianId) {
          prep(
            `INSERT INTO work_order_events (id, business_id, work_order_id, actor_id, event_type, detail_json, created_at)
             VALUES (?,?,?,?,?,?,?)`
          ).run(uuid(), u.businessId, id, u.id, 'assigned', JSON.stringify({ technicianId: b.technicianId }), ts);
        }
      });
      break;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (!msg.includes('UNIQUE') || attempt === 4) throw err;
    }
  }
  audit(u.businessId, u.id, 'work_order_created', 'work_order', id, { ref, kind: b.kind });
  return reply.code(201).send({ id, ref });
}

function getWorkOrder(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const id = (req.params as { id: string }).id;
  const wo = prep(
      `SELECT wo.*, c.name AS customer_name, c.phone AS customer_phone, s.name AS site_name,
        s.address, s.access_notes, s.contact_name AS site_contact_name, s.contact_phone AS site_contact_phone,
        t.name AS technician_name, t.phone AS technician_phone, ag.name AS agreement_name
       FROM work_orders wo
       JOIN customers c ON c.id = wo.customer_id
       JOIN sites s ON s.id = wo.site_id
       LEFT JOIN users t ON t.id = wo.technician_id
       LEFT JOIN agreements ag ON ag.id = wo.agreement_id
       WHERE wo.id = ? AND wo.business_id = ?`
    )
    .get(id, u.businessId);
  if (!wo) return reply.code(404).send({ error: 'Job not found.' });
  // Technicians may only open jobs assigned to them.
  if (u.role === 'technician' && wo.technician_id !== u.id) {
    return reply.code(403).send({ error: 'This job is not assigned to you.' });
  }
  const assets = prep(
      `SELECT a.*, ag.name AS agreement_name FROM work_order_assets wa
       JOIN assets a ON a.id = wa.asset_id
       LEFT JOIN agreement_assets aa ON aa.asset_id = a.id
       LEFT JOIN agreements ag ON ag.id = aa.agreement_id
       WHERE wa.work_order_id = ?`
    )
    .all(id);
  const events = prep(
      `SELECT we.*, u.name AS actor_name FROM work_order_events we
       JOIN users u ON u.id = we.actor_id
       WHERE we.work_order_id = ? ORDER BY we.created_at`
    )
    .all(id);
  const readings = prep('SELECT * FROM readings WHERE work_order_id = ? ORDER BY recorded_at').all(id);
  const results = prep('SELECT * FROM checklist_results WHERE work_order_id = ? ORDER BY recorded_at').all(id);
  const findings = prep('SELECT * FROM findings WHERE work_order_id = ? ORDER BY recorded_at').all(id);
  const usages = prep(
      `SELECT pu.*, p.name AS part_name, p.sku FROM part_usages pu
       JOIN parts p ON p.id = pu.part_id WHERE pu.work_order_id = ? ORDER BY pu.recorded_at`
    )
    .all(id);
  const attachments = prep('SELECT id, kind, mime, size_bytes, share_in_report, uploaded_at FROM attachments WHERE work_order_id = ?')
    .all(id);
  const acknowledgements = prep('SELECT id, accepted_by_name, method, accepted_at FROM acknowledgements WHERE work_order_id = ?')
    .all(id);
  const checklist = wo.checklist_version_id
    ? prep('SELECT * FROM checklist_versions WHERE id = ?').get(wo.checklist_version_id)
    : null;
  const lastSync = wo.technician_id
    ? (prep('SELECT last_sync_at FROM users WHERE id = ?').get(wo.technician_id) as { last_sync_at: string | null } | undefined)
    : null;
  return { workOrder: wo, assets, events, readings, results, findings, partUsages: usages, attachments, acknowledgements, checklist, technicianLastSyncAt: lastSync?.last_sync_at ?? null };
}

function changeStatus(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const id = (req.params as { id: string }).id;
  const b = req.body as { status?: string; reason?: string };
  if (!b.status || !(VALID_STATUS as readonly string[]).includes(b.status)) {
    return reply.code(400).send({ error: 'Unknown status.' });
  }
  if (b.status === 'cancelled' && !b.reason?.trim()) {
    return reply.code(400).send({ error: 'A short reason is required when cancelling a job.' });
  }
  const wo = prep('SELECT * FROM work_orders WHERE id = ? AND business_id = ?')
    .get(id, u.businessId) as Record<string, unknown> | undefined;
  if (!wo) return reply.code(404).send({ error: 'Job not found.' });
  // Technicians can move their own job into the field states only.
  if (u.role === 'technician') {
    if (wo.technician_id !== u.id) return reply.code(403).send({ error: 'This job is not assigned to you.' });
    if (!['in_progress', 'waiting_parts', 'waiting_customer', 'completed'].includes(b.status)) {
      return reply.code(403).send({ error: 'Only your office can move the job past completion.' });
    }
  } else {
    const blocked = requireRole(u, reply, 'dispatcher');
    if (blocked) return blocked;
  }
  const ts = nowIso();
  tx(() => {
    prep(
      'UPDATE work_orders SET status = ?, cancel_reason = ?, updated_at = ?, base_version = base_version + 1 WHERE id = ? AND business_id = ?'
    ).run(b.status, b.status === 'cancelled' ? b.reason?.trim() : wo.cancel_reason, ts, id, u.businessId);
    prep(
      `INSERT INTO work_order_events (id, business_id, work_order_id, actor_id, event_type, detail_json, created_at)
       VALUES (?,?,?,?,?,?,?)`
    ).run(
      uuid(), u.businessId, id, u.id,
      b.status === 'completed' ? 'completed' : 'status_change',
      JSON.stringify({ from: wo.status, to: b.status, reason: b.reason ?? null }), ts
    );
  });
  audit(u.businessId, u.id, 'work_order_status', 'work_order', id, { from: wo.status, to: b.status });
  return { ok: true, status: b.status };
}

function assignTechnician(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const blocked = requireRole(u, reply, 'dispatcher');
  if (blocked) return blocked;
  const id = (req.params as { id: string }).id;
  const b = req.body as { technicianId?: string | null };
  const wo = prep('SELECT * FROM work_orders WHERE id = ? AND business_id = ?')
    .get(id, u.businessId) as Record<string, unknown> | undefined;
  if (!wo) return reply.code(404).send({ error: 'Job not found.' });
  if (b.technicianId) {
    const tech = prep("SELECT id, role, is_active FROM users WHERE id = ? AND business_id = ?")
      .get(b.technicianId, u.businessId) as { id: string; role: string; is_active: number } | undefined;
    if (!tech || tech.role !== 'technician' || !tech.is_active) {
      return reply.code(400).send({ error: 'That person is not an active technician in your workspace.' });
    }
  }
  const ts = nowIso();
  tx(() => {
    prep(
      `UPDATE work_orders SET technician_id = ?, status = CASE WHEN status = 'new' AND scheduled_date IS NOT NULL THEN 'scheduled' ELSE status END,
       updated_at = ?, base_version = base_version + 1 WHERE id = ? AND business_id = ?`
    ).run(b.technicianId ?? null, ts, id, u.businessId);
    prep(
      `INSERT INTO work_order_events (id, business_id, work_order_id, actor_id, event_type, detail_json, created_at)
       VALUES (?,?,?,?,?,?,?)`
    ).run(uuid(), u.businessId, id, u.id, 'assigned', JSON.stringify({ from: wo.technician_id, to: b.technicianId ?? null }), ts);
  });
  audit(u.businessId, u.id, 'work_order_assigned', 'work_order', id, { technicianId: b.technicianId });
  return { ok: true };
}

function reschedule(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const blocked = requireRole(u, reply, 'dispatcher');
  if (blocked) return blocked;
  const id = (req.params as { id: string }).id;
  const b = req.body as { scheduledDate?: string; scheduledTime?: string; reason?: string };
  if (!b.scheduledDate) return reply.code(400).send({ error: 'A new date is required.' });
  const wo = prep('SELECT * FROM work_orders WHERE id = ? AND business_id = ?')
    .get(id, u.businessId) as Record<string, unknown> | undefined;
  if (!wo) return reply.code(404).send({ error: 'Job not found.' });
  if (['completed', 'closed', 'cancelled'].includes(String(wo.status))) {
    return reply.code(400).send({ error: 'This job is already finished; record a correction instead of rescheduling.' });
  }
  const ts = nowIso();
  tx(() => {
    prep(
      'UPDATE work_orders SET scheduled_date = ?, scheduled_time = ?, updated_at = ?, base_version = base_version + 1 WHERE id = ? AND business_id = ?'
    ).run(b.scheduledDate, b.scheduledTime ?? wo.scheduled_time, ts, id, u.businessId);
    prep(
      `INSERT INTO work_order_events (id, business_id, work_order_id, actor_id, event_type, detail_json, created_at)
       VALUES (?,?,?,?,?,?,?)`
    ).run(
      uuid(), u.businessId, id, u.id, 'rescheduled',
      JSON.stringify({ from: wo.scheduled_date, to: b.scheduledDate, reason: b.reason ?? null }), ts
    );
  });
  audit(u.businessId, u.id, 'work_order_rescheduled', 'work_order', id, { to: b.scheduledDate });
  return { ok: true };
}

function addEvent(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const id = (req.params as { id: string }).id;
  const b = req.body as { note?: string };
  if (!b.note?.trim()) return reply.code(400).send({ error: 'Write the note first.' });
  const wo = prep('SELECT id FROM work_orders WHERE id = ? AND business_id = ?')
    .get(id, u.businessId);
  if (!wo) return reply.code(404).send({ error: 'Job not found.' });
  if (u.role === 'technician') {
    const tech = prep('SELECT technician_id FROM work_orders WHERE id = ?').get(id) as { technician_id: string | null };
    if (tech.technician_id !== u.id) return reply.code(403).send({ error: 'This job is not assigned to you.' });
  }
  prep(
    `INSERT INTO work_order_events (id, business_id, work_order_id, actor_id, event_type, detail_json, created_at)
     VALUES (?,?,?,?,?,?,?)`
  ).run(uuid(), u.businessId, id, u.id, 'note', JSON.stringify({ note: b.note.trim() }), nowIso());
  return { ok: true };
}