import type { FastifyReply, FastifyRequest } from 'fastify';
import { db, uuid, nowIso, prep } from '../db/index.js';
import { audit } from '../auth.js';
import { requireRole, type ProtectedRoute } from '../guards.js';
import { parseCsv, rowsToObjects } from '../utils/csv.js';
import { insertAsset } from './register.js';

interface PreviewRow {
  rowNumber: number;
  data: Record<string, string>;
  problems: string[];
  duplicate: boolean;
}

/**
 * Phase-1 import: one CSV becomes either customers or assets.
 * Customers CSV:  name, contact_name, phone, email, site_name, address
 *   (each row creates a customer + its first site)
 * Assets CSV:     site_name, customer_name, label, manufacturer, model,
 *   serial_number, rated_capacity_kva, installed_on, current_meter_reading
 *   (sites are matched by customer_name + site_name; create missing ones when
 *   `create_missing_sites` is confirmed by the preview step)
 */
export function registerImportRoutes(
  app: { post: Function },
  protectedRoute: ProtectedRoute
): void {
  app.post('/api/import/preview', protectedRoute(previewImport));
  app.post('/api/import/commit', protectedRoute(commitImport));
}

function previewImport(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const blocked = requireRole(u, reply, 'dispatcher');
  if (blocked) return blocked;
  const b = req.body as { kind?: string; csv?: string };
  if (!b.csv) return reply.code(400).send({ error: 'Upload the CSV content to preview.' });
  const kind = b.kind === 'assets' ? 'assets' : 'customers';
  const rows = parseCsv(b.csv);
  if (rows.length < 2) return reply.code(400).send({ error: 'The file has no data rows under the header.' });
  const objects = rowsToObjects(rows[0], rows.slice(1));

  const preview: PreviewRow[] = objects.map((data, i) => {
    const problems: string[] = [];
    let duplicate = false;
    if (kind === 'customers') {
      if (!data.name) problems.push('Missing customer name.');
      if (!data.site_name) problems.push('Missing site name.');
      const existing = prep('SELECT id FROM customers WHERE business_id = ? AND name COLLATE NOCASE = ?')
        .get(u.businessId, data.name);
      if (existing) duplicate = true;
    } else {
      if (!data.label) problems.push('Missing asset label.');
      if (!data.customer_name) problems.push('Missing customer name.');
      if (!data.site_name) problems.push('Missing site name.');
      if (data.serial_number) {
        const dup = prep('SELECT id FROM assets WHERE business_id = ? AND serial_number = ?')
          .get(u.businessId, data.serial_number);
        if (dup) duplicate = true;
      }
      const site = findSite(u.businessId, data.customer_name, data.site_name);
      if (!site) problems.push('Site not in register yet — confirm "create missing sites" to add it.');
    }
    return { rowNumber: i + 2, data, problems, duplicate };
  });

  return {
    kind,
    header: rows[0],
    rows: preview,
    summary: {
      total: preview.length,
      ok: preview.filter((r) => r.problems.length === 0 && !r.duplicate).length,
      withProblems: preview.filter((r) => r.problems.length > 0).length,
      duplicates: preview.filter((r) => r.duplicate).length,
    },
  };
}

function commitImport(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const blocked = requireRole(u, reply, 'dispatcher');
  if (blocked) return blocked;
  const b = req.body as {
    kind?: string;
    csv?: string;
    fileName?: string;
    createMissingSites?: boolean;
    skipDuplicates?: boolean;
  };
  if (!b.csv) return reply.code(400).send({ error: 'Nothing to import.' });
  const kind = b.kind === 'assets' ? 'assets' : 'customers';
  const rows = parseCsv(b.csv);
  const objects = rowsToObjects(rows[0], rows.slice(1));

  let imported = 0;
  let skipped = 0;
  let failed = 0;
  const errors: { rowNumber: number; message: string }[] = [];
  const ts = nowIso();

  for (let i = 0; i < objects.length; i++) {
    const data = objects[i];
    const rowNumber = i + 2;
    try {
      if (kind === 'customers') {
        if (!data.name || !data.site_name) { failed++; errors.push({ rowNumber, message: 'Missing name or site.' }); continue; }
        const existing = prep('SELECT id FROM customers WHERE business_id = ? AND name COLLATE NOCASE = ?')
          .get(u.businessId, data.name);
        if (existing) {
          if (b.skipDuplicates !== false) { skipped++; continue; }
          failed++; errors.push({ rowNumber, message: 'Customer already exists.' }); continue;
        }
        const custId = uuid();
        prep(
          `INSERT INTO customers (id, business_id, name, contact_name, phone, email, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?)`
        ).run(custId, u.businessId, data.name, data.contact_name || null, data.phone || null, data.email || null, ts, ts);
        prep(
          `INSERT INTO sites (id, business_id, customer_id, name, address, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?)`
        ).run(uuid(), u.businessId, custId, data.site_name, data.address || null, ts, ts);
        imported++;
      } else {
        if (!data.label || !data.customer_name || !data.site_name) { failed++; errors.push({ rowNumber, message: 'Missing label, customer or site.' }); continue; }
        if (data.serial_number) {
          const dup = prep('SELECT id FROM assets WHERE business_id = ? AND serial_number = ?')
            .get(u.businessId, data.serial_number);
          if (dup) {
            if (b.skipDuplicates !== false) { skipped++; continue; }
            failed++; errors.push({ rowNumber, message: `Serial ${data.serial_number} already imported.` }); continue;
          }
        }
        let site = findSite(u.businessId, data.customer_name, data.site_name);
        if (!site) {
          if (!b.createMissingSites) { failed++; errors.push({ rowNumber, message: 'Site not found and creation was not confirmed.' }); continue; }
          const cust = ensureCustomer(u.businessId, data.customer_name, ts);
          site = { id: uuid() };
          prep(
            `INSERT INTO sites (id, business_id, customer_id, name, created_at, updated_at) VALUES (?,?,?,?,?,?)`
          ).run(site.id, u.businessId, cust, data.site_name, ts, ts);
        }
        insertAsset(
          {
            siteId: site.id,
            label: data.label,
            manufacturer: data.manufacturer || undefined,
            model: data.model || undefined,
            serial_number: data.serial_number || undefined,
            rated_capacity_kva: data.rated_capacity_kva ? Number(data.rated_capacity_kva) : undefined,
            installed_on: data.installed_on || undefined,
            current_meter_reading: data.current_meter_reading ? Number(data.current_meter_reading) : undefined,
          },
          u.businessId,
          u.id
        );
        imported++;
      }
    } catch (err) {
      failed++;
      errors.push({ rowNumber, message: err instanceof Error ? err.message : 'Unexpected error.' });
    }
  }

  const importId = uuid();
  prep(
    `INSERT INTO imports (id, business_id, kind, file_name, row_count, problem_count, imported_by, imported_at)
     VALUES (?,?,?,?,?,?,?,?)`
  ).run(importId, u.businessId, kind, b.fileName ?? 'upload.csv', objects.length, errors.length, u.id, ts);
  audit(u.businessId, u.id, 'import_completed', 'import', importId, { kind, imported, skipped, failed });

  return { importId, imported, skipped, failed, errors };
}

function findSite(businessId: string, customerName: string, siteName: string) {
  return prep(
      `SELECT s.id FROM sites s JOIN customers c ON c.id = s.customer_id
       WHERE s.business_id = ? AND c.name COLLATE NOCASE = ? AND s.name COLLATE NOCASE = ?`
    )
    .get(businessId, customerName, siteName) as { id: string } | undefined;
}

function ensureCustomer(businessId: string, name: string, ts: string): string {
  const existing = prep('SELECT id FROM customers WHERE business_id = ? AND name COLLATE NOCASE = ?')
    .get(businessId, name) as { id: string } | undefined;
  if (existing) return existing.id;
  const id = uuid();
  prep(
    `INSERT INTO customers (id, business_id, name, created_at, updated_at) VALUES (?,?,?,?,?)`
  ).run(id, businessId, name, ts, ts);
  return id;
}