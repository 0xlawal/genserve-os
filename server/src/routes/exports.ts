import type { FastifyReply, FastifyRequest } from 'fastify';
import { prep } from '../db/index.js';
import { requireRole, type ProtectedRoute } from '../guards.js';

// CSV exports for the office: assets, work orders, customers, agreements.
// RFC 4180 quoting; tenant-scoped like every other route.

function csvEscape(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  // Formula injection: a cell starting with = + - @ (or a control char) is
  // executed by Excel/Sheets on open. Prefix with an apostrophe so exported
  // customer names can never become live formulas.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(rows: Record<string, unknown>[], headers: string[]): string {
  const lines = [headers.join(',')];
  for (const r of rows) lines.push(headers.map((h) => csvEscape(r[h])).join(','));
  return lines.join('\r\n');
}

function sendCsv(reply: FastifyReply, filename: string, csv: string): unknown {
  return reply
    .header('content-type', 'text/csv; charset=utf-8')
    .header('content-disposition', `attachment; filename="${filename}"`)
    .send(csv);
}

export function registerExportRoutes(
  app: { get: Function },
  protectedRoute: ProtectedRoute
): void {
  app.get('/api/export/assets', protectedRoute(exportAssets));
  app.get('/api/export/work-orders', protectedRoute(exportWorkOrders));
  app.get('/api/export/customers', protectedRoute(exportCustomers));
  app.get('/api/export/agreements', protectedRoute(exportAgreements));
}

function exportAssets(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const blocked = requireRole(u, reply, 'dispatcher');
  if (blocked) return blocked;
  const rows = prep(
    `SELECT c.name AS customer, s.name AS site, a.label, a.manufacturer, a.model, a.serial_number,
      a.rated_capacity_kva, a.engine_details, a.installed_on, a.current_meter_reading
     FROM assets a
     JOIN sites s ON s.id = a.site_id
     JOIN customers c ON c.id = s.customer_id
     WHERE a.business_id = ? ORDER BY c.name, a.label`
  ).all(u.businessId) as Record<string, unknown>[];
  return sendCsv(reply, 'assets.csv', toCsv(rows, [
    'customer', 'site', 'label', 'manufacturer', 'model', 'serial_number',
    'rated_capacity_kva', 'engine_details', 'installed_on', 'current_meter_reading',
  ]));
}

function exportWorkOrders(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const blocked = requireRole(u, reply, 'dispatcher');
  if (blocked) return blocked;
  const rows = prep(
    `SELECT wo.ref, wo.kind, wo.status, wo.scheduled_date, wo.due_date,
      c.name AS customer, s.name AS site, t.name AS technician, wo.updated_at
     FROM work_orders wo
     JOIN customers c ON c.id = wo.customer_id
     JOIN sites s ON s.id = wo.site_id
     LEFT JOIN users t ON t.id = wo.technician_id
     WHERE wo.business_id = ? ORDER BY wo.scheduled_date DESC`
  ).all(u.businessId) as Record<string, unknown>[];
  return sendCsv(reply, 'work-orders.csv', toCsv(rows, [
    'ref', 'kind', 'status', 'scheduled_date', 'due_date', 'customer', 'site', 'technician', 'updated_at',
  ]));
}

function exportCustomers(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const blocked = requireRole(u, reply, 'dispatcher');
  if (blocked) return blocked;
  const rows = prep(
    `SELECT c.name, c.contact_name, c.phone, c.email, c.notes FROM customers c
     WHERE c.business_id = ? ORDER BY c.name`
  ).all(u.businessId) as Record<string, unknown>[];
  return sendCsv(reply, 'customers.csv', toCsv(rows, ['name', 'contact_name', 'phone', 'email', 'notes']));
}

function exportAgreements(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const blocked = requireRole(u, reply, 'dispatcher');
  if (blocked) return blocked;
  const rows = prep(
    `SELECT ag.name, c.name AS customer, ag.start_date, ag.end_date, ag.scope, ag.visit_cadence_days,
      ag.service_hours_allowance, ag.reminder_window_days
     FROM agreements ag
     JOIN customers c ON c.id = ag.customer_id
     WHERE ag.business_id = ? ORDER BY ag.end_date`
  ).all(u.businessId) as Record<string, unknown>[];
  return sendCsv(reply, 'agreements.csv', toCsv(rows, [
    'name', 'customer', 'start_date', 'end_date', 'scope', 'visit_cadence_days', 'service_hours_allowance', 'reminder_window_days',
  ]));
}