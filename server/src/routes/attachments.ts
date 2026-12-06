import type { FastifyReply, FastifyRequest } from 'fastify';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { db, uuid, nowIso } from '../db/index.js';
import { audit } from '../auth.js';
import type { ProtectedRoute } from '../guards.js';

const UPLOAD_DIR = process.env.GENSERVE_UPLOADS ?? join(process.cwd(), 'uploads');

const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export function registerAttachmentRoutes(
  app: { post: Function; get: Function; patch: Function },
  protectedRoute: ProtectedRoute
): void {
  // Upload a photo (or signature PNG) for a job.
  app.post('/api/work-orders/:id/attachments', protectedRoute(uploadAttachment));
  // Serve a private attachment. Expiring signed links arrive with phase 4;
  // phase 2 serves through the authenticated API only.
  app.get('/api/attachments/:attachmentId', protectedRoute(serveAttachment));
  // Choose which photos appear on the client report.
  app.patch('/api/attachments/:attachmentId', protectedRoute(setShareFlag));
}

async function uploadAttachment(req: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  const u = req.user;
  const id = (req.params as { id: string }).id;
  const wo = db
    .prepare('SELECT technician_id, status FROM work_orders WHERE id = ? AND business_id = ?')
    .get(id, u.businessId) as { technician_id: string | null; status: string } | undefined;
  if (!wo) return reply.code(404).send({ error: 'Job not found.' });
  if (u.role === 'technician' && wo.technician_id !== u.id) {
    return reply.code(403).send({ error: 'This job is not assigned to you.' });
  }

  const file = await req.file();
  if (!file) return reply.code(400).send({ error: 'No file received.' });
  if (!ALLOWED_MIME.has(file.mimetype)) {
    return reply.code(400).send({ error: 'Only photos (JPEG, PNG, WebP) can be attached.' });
  }
  const buffer = await file.toBuffer();
  if (buffer.length === 0) return reply.code(400).send({ error: 'The file is empty.' });

  mkdirSync(UPLOAD_DIR, { recursive: true });
  const attachmentId = uuid();
  const storageKey = `${u.businessId}/${attachmentId}.${EXT[file.mimetype]}`;
  mkdirSync(join(UPLOAD_DIR, ...storageKey.split('/').slice(0, -1)), { recursive: true });
  writeFileSync(join(UPLOAD_DIR, ...storageKey.split('/')), buffer);

  const ts = nowIso();
  db.prepare(
    `INSERT INTO attachments (id, business_id, work_order_id, kind, storage_key, mime, size_bytes, share_in_report, uploaded_by, uploaded_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`
  ).run(attachmentId, u.businessId, id, 'photo', storageKey, file.mimetype, buffer.length, 0, u.id, ts);
  audit(u.businessId, u.id, 'attachment_uploaded', 'attachment', attachmentId, { workOrderId: id, size: buffer.length });
  return reply.code(201).send({ id: attachmentId, sizeBytes: buffer.length });
}

function serveAttachment(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const attachmentId = (req.params as { attachmentId: string }).attachmentId;
  const row = db
    .prepare('SELECT storage_key, mime, business_id FROM attachments WHERE id = ?')
    .get(attachmentId) as { storage_key: string; mime: string; business_id: string } | undefined;
  if (!row) return reply.code(404).send({ error: 'Attachment not found.' });
  if (row.business_id !== u.businessId) {
    // Another tenant: do not reveal that it exists.
    return reply.code(404).send({ error: 'Attachment not found.' });
  }
  const path = join(UPLOAD_DIR, ...row.storage_key.split('/'));
  if (!existsSync(path)) return reply.code(410).send({ error: 'This photo is no longer stored on the server.' });
  const buf = readFileSync(path);
  return reply.header('content-type', row.mime).header('cache-control', 'private, max-age=3600').send(buf);
}

function setShareFlag(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const blocked = requireRoleCheck(u, reply);
  if (blocked) return blocked;
  const attachmentId = (req.params as { attachmentId: string }).attachmentId;
  const b = req.body as { shareInReport?: boolean };
  const row = db
    .prepare('SELECT id FROM attachments WHERE id = ? AND business_id = ?')
    .get(attachmentId, u.businessId);
  if (!row) return reply.code(404).send({ error: 'Attachment not found.' });
  db.prepare('UPDATE attachments SET share_in_report = ? WHERE id = ? AND business_id = ?')
    .run(b.shareInReport ? 1 : 0, attachmentId, u.businessId);
  return { ok: true };
}

function requireRoleCheck(u: { role: string }, reply: FastifyReply): FastifyReply | null {
  if (u.role !== 'owner' && u.role !== 'dispatcher') {
    return reply.code(403).send({ error: 'Only the office can choose which photos appear on reports.' });
  }
  return null;
}