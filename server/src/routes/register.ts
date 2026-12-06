import type { FastifyReply, FastifyRequest } from 'fastify';
import { db, uuid, nowIso, prep } from '../db/index.js';
import { audit } from '../auth.js';
import { requireRole, type ProtectedRoute } from '../guards.js';

const OFFICE_ROLES = ['owner', 'dispatcher'];

function listCustomers(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  return prep(
      `SELECT c.*, COUNT(s.id) AS site_count,
        (SELECT COUNT(*) FROM assets a JOIN sites s2 ON s2.id = a.site_id WHERE s2.customer_id = c.id AND a.business_id = c.business_id) AS asset_count
       FROM customers c LEFT JOIN sites s ON s.customer_id = c.id
       WHERE c.business_id = ?
       GROUP BY c.id ORDER BY c.name COLLATE NOCASE`
    )
    .all(u.businessId);
}

function createCustomer(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const blocked = requireRole(u, reply, 'dispatcher');
  if (blocked) return blocked;
  const b = req.body as { name?: string; contactName?: string; phone?: string; email?: string; notes?: string };
  if (!b.name?.trim()) return reply.code(400).send({ error: 'Customer name is required.' });
  const id = uuid();
  const ts = nowIso();
  prep(
    `INSERT INTO customers (id, business_id, name, contact_name, phone, email, notes, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)`
  ).run(id, u.businessId, b.name.trim(), b.contactName ?? null, b.phone ?? null, b.email ?? null, b.notes ?? null, ts, ts);
  audit(u.businessId, u.id, 'customer_created', 'customer', id, { name: b.name });
  return reply.code(201).send({ id });
}

function listSites(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const customerId = (req.query as { customerId?: string }).customerId;
  const sql = `SELECT s.*, c.name AS customer_name,
      (SELECT COUNT(*) FROM assets a WHERE a.site_id = s.id AND a.business_id = s.business_id) AS asset_count
    FROM sites s JOIN customers c ON c.id = s.customer_id
    WHERE s.business_id = ? ${customerId ? 'AND s.customer_id = ?' : ''}
    ORDER BY c.name COLLATE NOCASE, s.name COLLATE NOCASE`;
  return customerId ? prep(sql).all(u.businessId, customerId) : prep(sql).all(u.businessId);
}

function createSite(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const blocked = requireRole(u, reply, 'dispatcher');
  if (blocked) return blocked;
  const b = req.body as { customerId?: string; name?: string; address?: string; accessNotes?: string; contactName?: string; contactPhone?: string };
  if (!b.customerId || !b.name?.trim()) return reply.code(400).send({ error: 'Customer and site name are required.' });
  const cust = prep('SELECT id FROM customers WHERE id = ? AND business_id = ?')
    .get(b.customerId, u.businessId);
  if (!cust) return reply.code(404).send({ error: 'That customer does not exist in your workspace.' });
  const id = uuid();
  const ts = nowIso();
  prep(
    `INSERT INTO sites (id, business_id, customer_id, name, address, access_notes, contact_name, contact_phone, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`
  ).run(id, u.businessId, b.customerId, b.name.trim(), b.address ?? null, b.accessNotes ?? null, b.contactName ?? null, b.contactPhone ?? null, ts, ts);
  audit(u.businessId, u.id, 'site_created', 'site', id, { name: b.name });
  return reply.code(201).send({ id });
}

function listAssets(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const q = (req.query as { q?: string; siteId?: string; dueBy?: string }).q ?? '';
  const siteId = (req.query as { siteId?: string }).siteId;
  const like = `%${q}%`;
  const rows = prep(
      `SELECT a.*, s.name AS site_name, s.address, c.name AS customer_name, c.id AS customer_id,
        ag.name AS agreement_name, ag.end_date AS agreement_end,
        (SELECT wo.completed_at FROM (
           SELECT work_order_id, MAX(created_at) AS completed_at FROM work_order_events
            WHERE event_type = 'completed' GROUP BY work_order_id) wo
         WHERE wo.work_order_id IN (SELECT work_order_id FROM work_order_assets WHERE asset_id = a.id)) AS last_service_at,
        (SELECT MIN(wo2.due_date) FROM work_orders wo2
          JOIN work_order_assets wa2 ON wa2.work_order_id = wo2.id
          WHERE wa2.asset_id = a.id AND wo2.status IN ('scheduled','new') AND wo2.due_date IS NOT NULL) AS next_due
       FROM assets a
       JOIN sites s ON s.id = a.site_id
       JOIN customers c ON c.id = s.customer_id
       LEFT JOIN agreement_assets aa ON aa.asset_id = a.id
       LEFT JOIN agreements ag ON ag.id = aa.agreement_id
       WHERE a.business_id = ?
         AND (? = '' OR a.label LIKE ? OR a.model LIKE ? OR c.name LIKE ? OR s.name LIKE ?)
         AND (? IS NULL OR s.id = ?)
       ORDER BY c.name COLLATE NOCASE, a.label COLLATE NOCASE`
    )
    .all(u.businessId, q, like, like, like, like, siteId ?? null, siteId ?? null);
  return rows;
}

function createAsset(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const blocked = requireRole(u, reply, 'dispatcher');
  if (blocked) return blocked;
  const b = req.body as Record<string, unknown>;
  const err = validateAsset(b, u.businessId, null);
  if (err) return reply.code(400).send({ error: err });
  const id = insertAsset(b, u.businessId, u.id);
  return reply.code(201).send({ id });
}

function getAsset(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const id = (req.params as { id: string }).id;
  const asset = prep(
      `SELECT a.*, s.name AS site_name, s.address, s.access_notes, c.name AS customer_name,
        c.contact_name, c.phone AS customer_phone
       FROM assets a JOIN sites s ON s.id = a.site_id JOIN customers c ON c.id = s.customer_id
       WHERE a.id = ? AND a.business_id = ?`
    )
    .get(id, u.businessId);
  if (!asset) return reply.code(404).send({ error: 'Asset not found.' });
  const history = prep(
      `SELECT wo.id, wo.ref, wo.kind, wo.status, MAX(we.created_at) AS last_event_at
       FROM work_orders wo JOIN work_order_assets wa ON wa.work_order_id = wo.id
       JOIN work_order_events we ON we.work_order_id = wo.id
       WHERE wa.asset_id = ? AND wo.business_id = ?
       GROUP BY wo.id ORDER BY last_event_at DESC`
    )
    .all(id, u.businessId);
  const readings = prep(
      `SELECT r.*, wo.ref FROM readings r JOIN work_orders wo ON wo.id = r.work_order_id
       WHERE r.asset_id = ? AND r.business_id = ? ORDER BY r.recorded_at DESC LIMIT 20`
    )
    .all(id, u.businessId);
  return { asset, history, readings };
}

function updateAsset(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const blocked = requireRole(u, reply, 'dispatcher');
  if (blocked) return blocked;
  const id = (req.params as { id: string }).id;
  const existing = prep('SELECT * FROM assets WHERE id = ? AND business_id = ?')
    .get(id, u.businessId) as Record<string, unknown> | undefined;
  if (!existing) return reply.code(404).send({ error: 'Asset not found.' });
  const merged = { ...existing, ...(req.body as object) };
  const err = validateAsset(merged, u.businessId, id);
  if (err) return reply.code(400).send({ error: err });
  prep(
    `UPDATE assets SET label = ?, manufacturer = ?, model = ?, serial_number = ?, rated_capacity_kva = ?,
     engine_details = ?, installed_on = ?, current_meter_reading = ?, updated_at = ? WHERE id = ? AND business_id = ?`
  ).run(
    String(merged.label), merged.manufacturer ?? null, merged.model ?? null, merged.serial_number ?? null,
    (merged.rated_capacity_kva as number) ?? null, merged.engine_details ?? null, merged.installed_on ?? null,
    (merged.current_meter_reading as number) ?? null, nowIso(), id, u.businessId
  );
  audit(u.businessId, u.id, 'asset_updated', 'asset', id);
  return { ok: true };
}

// ---- shared helpers used by manual create and CSV import -----------------

export function validateAsset(
  b: Record<string, unknown>,
  businessId: string,
  selfId: string | null
): string | null {
  if (!b.siteId) return 'Site is required.';
  const site = prep('SELECT id FROM sites WHERE id = ? AND business_id = ?')
    .get(String(b.siteId), businessId);
  if (!site) return 'Site does not exist in your workspace.';
  if (!b.label || !String(b.label).trim()) return 'Asset label is required — use the name your technicians already use.';
  const serial = b.serial_number ? String(b.serial_number).trim() : null;
  if (serial) {
    const dup = prep('SELECT id FROM assets WHERE business_id = ? AND serial_number = ? AND id IS NOT ?')
      .get(businessId, serial, selfId);
    if (dup) return `Serial number ${serial} is already used by another asset.`;
  }
  return null;
}

export function insertAsset(b: Record<string, unknown>, businessId: string, actorId: string): string {
  const id = uuid();
  const ts = nowIso();
  prep(
    `INSERT INTO assets (id, business_id, site_id, label, manufacturer, model, serial_number,
      rated_capacity_kva, engine_details, installed_on, current_meter_reading, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(
    id, businessId, String(b.siteId), String(b.label).trim(),
    (b.manufacturer as string) ?? null, (b.model as string) ?? null,
    b.serial_number ? String(b.serial_number).trim() : null,
    (b.rated_capacity_kva as number) ?? null, (b.engine_details as string) ?? null,
    (b.installed_on as string) ?? null, (b.current_meter_reading as number) ?? null, ts, ts
  );
  audit(businessId, actorId, 'asset_created', 'asset', id, { label: b.label });
  return id;
}

export function registerRegisterRoutes(app: { get: Function; post: Function; patch: Function }, protectedRoute: ProtectedRoute): void {
  app.get('/api/customers', protectedRoute(listCustomers));
  app.post('/api/customers', protectedRoute(createCustomer));
  app.get('/api/sites', protectedRoute(listSites));
  app.post('/api/sites', protectedRoute(createSite));
  app.get('/api/assets', protectedRoute(listAssets));
  app.post('/api/assets', protectedRoute(createAsset));
  app.get('/api/assets/:id', protectedRoute(getAsset));
  app.patch('/api/assets/:id', protectedRoute(updateAsset));
}