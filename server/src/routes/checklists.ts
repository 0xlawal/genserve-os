import type { FastifyReply, FastifyRequest } from 'fastify';
import { db, uuid, nowIso } from '../db/index.js';
import { audit } from '../auth.js';
import { requireRole, type ProtectedRoute } from '../guards.js';

interface ChecklistItem {
  key: string;
  label: string;
  kind: 'pass_fail' | 'value' | 'note';
}

export function registerChecklistRoutes(
  app: { get: Function; post: Function },
  protectedRoute: ProtectedRoute
): void {
  app.post('/api/checklists', protectedRoute(createChecklist));
  app.post('/api/checklists/:templateId/versions', protectedRoute(newVersion));
}

function parseItems(raw: unknown): ChecklistItem[] | string {
  if (!Array.isArray(raw) || raw.length === 0) return 'Add at least one checklist item.';
  const items: ChecklistItem[] = [];
  const seen = new Set<string>();
  for (const it of raw as Record<string, unknown>[]) {
    const label = String(it.label ?? '').trim();
    if (!label) return 'Every item needs a label.';
    const kind = it.kind === 'value' || it.kind === 'note' ? it.kind : 'pass_fail';
    let key = String(it.key ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    if (!key) key = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 32);
    if (seen.has(key)) key = `${key}_${items.length + 1}`;
    seen.add(key);
    items.push({ key, label, kind });
  }
  return items;
}

function createChecklist(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const blocked = requireRole(u, reply, 'dispatcher');
  if (blocked) return blocked;
  const b = req.body as { name?: string; items?: unknown };
  if (!b.name?.trim()) return reply.code(400).send({ error: 'Give the checklist a name, e.g. "Quarterly PM — diesel genset".' });
  const items = parseItems(b.items);
  if (typeof items === 'string') return reply.code(400).send({ error: items });
  const ts = nowIso();
  const templateId = uuid();
  const versionId = uuid();
  db.prepare('INSERT INTO checklist_templates (id, business_id, name, created_at) VALUES (?,?,?,?)')
    .run(templateId, u.businessId, b.name.trim(), ts);
  db.prepare('INSERT INTO checklist_versions (id, template_id, version, items_json, created_by, created_at) VALUES (?,?,?,?,?,?)')
    .run(versionId, templateId, 1, JSON.stringify(items), u.id, ts);
  audit(u.businessId, u.id, 'checklist_created', 'checklist_template', templateId, { name: b.name, items: items.length });
  return reply.code(201).send({ templateId, versionId, version: 1 });
}

function newVersion(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const blocked = requireRole(u, reply, 'dispatcher');
  if (blocked) return blocked;
  const templateId = (req.params as { templateId: string }).templateId;
  const tmpl = db
    .prepare('SELECT id, name FROM checklist_templates WHERE id = ? AND business_id = ?')
    .get(templateId, u.businessId);
  if (!tmpl) return reply.code(404).send({ error: 'Checklist not found.' });
  const b = req.body as { items?: unknown };
  const items = parseItems(b.items);
  if (typeof items === 'string') return reply.code(400).send({ error: items });
  const max = db
    .prepare('SELECT MAX(version) AS v FROM checklist_versions WHERE template_id = ?')
    .get(templateId) as { v: number };
  const version = (max.v ?? 0) + 1;
  const versionId = uuid();
  const ts = nowIso();
  db.prepare('INSERT INTO checklist_versions (id, template_id, version, items_json, created_by, created_at) VALUES (?,?,?,?,?,?)')
    .run(versionId, templateId, version, JSON.stringify(items), u.id, ts);
  // Existing jobs keep their pinned version; new jobs use the latest.
  audit(u.businessId, u.id, 'checklist_version_created', 'checklist_template', templateId, { version });
  return reply.code(201).send({ versionId, version });
}