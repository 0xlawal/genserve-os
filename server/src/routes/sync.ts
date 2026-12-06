import type { FastifyReply, FastifyRequest } from 'fastify';
import { db, uuid, nowIso, tx, prep } from '../db/index.js';
import { audit } from '../auth.js';
import type { ProtectedRoute } from '../guards.js';

interface SyncOp {
  id: string;
  workOrderId: string;
  type: 'reading' | 'checklist_result' | 'finding' | 'part_usage' | 'acknowledgement' | 'arrival' | 'status';
  payload: Record<string, unknown>;
  clientTimestamp: string;
  baseVersion: number;
}

export function registerSyncRoutes(
  app: { post: Function; get: Function },
  protectedRoute: ProtectedRoute
): void {
  // Bulk push of queued offline operations. Idempotent on op.id.
  app.post('/api/sync/push', protectedRoute(pushOperations));
  // Pull everything the technician needs for their assigned jobs.
  app.get('/api/sync/pull', protectedRoute(pullForTechnician));
}

async function pushOperations(req: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  const u = req.user;
  if (u.role !== 'technician' && u.role !== 'owner') {
    return reply.code(403).send({ error: 'Only technicians sync field records.' });
  }
  const ops = (req.body as { operations?: SyncOp[] }).operations;
  if (!Array.isArray(ops) || ops.length === 0) {
    return reply.code(400).send({ error: 'No operations to apply.' });
  }
  if (ops.length > 200) return reply.code(400).send({ error: 'Too many operations in one push (max 200).' });

  const applied: string[] = [];
  const alreadyApplied: string[] = [];
  const conflicts: { operationId: string; field: string; serverValue: unknown; clientValue: unknown }[] = [];
  const failed: { operationId: string; error: string }[] = [];
  const ts = nowIso();

  for (const op of ops) {
    try {
      // Idempotency: the same op id was already stored.
      const seen = prep('SELECT id FROM sync_operations WHERE id = ?')
        .get(op.id);
      if (seen) { alreadyApplied.push(op.id); continue; }

      const wo = prep('SELECT * FROM work_orders WHERE id = ? AND business_id = ?')
        .get(op.workOrderId, u.businessId) as Record<string, unknown> | undefined;
      if (!wo) { failed.push({ operationId: op.id, error: 'Job not found in your workspace.' }); continue; }
      if (u.role === 'technician' && wo.technician_id !== u.id) {
        failed.push({ operationId: op.id, error: 'This job is not assigned to you.' });
        continue;
      }

      const result = await tx(() => applyOperation(op, u, wo, ts));
      if (result.conflict) {
        conflicts.push({ operationId: op.id, field: result.conflict.field, serverValue: result.conflict.server, clientValue: result.conflict.client });
        // The op is still recorded as received so retries stay idempotent.
        prep(
          `INSERT INTO sync_operations (id, business_id, user_id, work_order_id, op_type, payload_json, client_timestamp, base_version, received_at)
           VALUES (?,?,?,?,?,?,?,?,?)`
        ).run(op.id, u.businessId, u.id, op.workOrderId, op.type, JSON.stringify(op.payload), op.clientTimestamp, op.baseVersion, ts);
      } else {
        applied.push(op.id);
      }
    } catch (err) {
      failed.push({ operationId: op.id, error: err instanceof Error ? err.message : 'Unexpected error.' });
    }
  }

  if (applied.length > 0 || conflicts.length > 0) {
    prep('UPDATE users SET last_sync_at = ? WHERE id = ?').run(ts, u.id);
    audit(u.businessId, u.id, 'sync_push', 'sync', undefined, {
      applied: applied.length, alreadyApplied: alreadyApplied.length, conflicts: conflicts.length, failed: failed.length,
    });
  }

  return { applied, alreadyApplied, conflicts, failed, serverTime: ts };
}

async function applyOperation(
  op: SyncOp,
  u: { id: string; businessId: string },
  wo: Record<string, unknown>,
  ts: string
): Promise<{ conflict?: { field: string; server: unknown; client: unknown } }> {
  // Version guard: only the arrival/status ops can conflict; field captures
  // are additive and never overwrite.
  if ((op.type === 'status' || op.type === 'arrival') && op.baseVersion !== wo.base_version) {
    const serverValue = { status: wo.status, baseVersion: wo.base_version };
    prep(
      `INSERT INTO sync_conflicts (id, business_id, work_order_id, field, server_value_json, client_value_json, created_at)
       VALUES (?,?,?,?,?,?,?)`
    ).run(uuid(), u.businessId, op.workOrderId, op.type, JSON.stringify(serverValue), JSON.stringify(op.payload), ts);
    return { conflict: { field: op.type, server: serverValue, client: op.payload } };
  }

  const p = op.payload;
  switch (op.type) {
    case 'reading':
      prep(
        `INSERT INTO readings (id, business_id, work_order_id, asset_id, kind, label, value, recorded_by, recorded_at)
         VALUES (?,?,?,?,?,?,?,?,?)`
      ).run(uuid(), u.businessId, op.workOrderId, String(p.assetId), String(p.kind ?? 'custom'), String(p.label ?? 'Reading'), String(p.value), u.id, op.clientTimestamp);
      if (p.kind === 'meter_end' && p.assetId) {
        prep(
          `UPDATE assets SET current_meter_reading = ?, updated_at = ?
           WHERE id = ? AND business_id = ? AND (current_meter_reading IS NULL OR current_meter_reading < ?)`
        ).run(Number(p.value), ts, String(p.assetId), u.businessId, Number(p.value));
      }
      break;
    case 'checklist_result':
      prep(
        `INSERT INTO checklist_results (id, business_id, work_order_id, item_key, result_json, recorded_by, recorded_at)
         VALUES (?,?,?,?,?,?,?)`
      ).run(uuid(), u.businessId, op.workOrderId, String(p.itemKey), JSON.stringify(p), u.id, op.clientTimestamp);
      break;
    case 'finding':
      prep(
        `INSERT INTO findings (id, business_id, work_order_id, body, recommendation, recorded_by, recorded_at)
         VALUES (?,?,?,?,?,?,?)`
      ).run(uuid(), u.businessId, op.workOrderId, String(p.body ?? ''), (p.recommendation as string) ?? null, u.id, op.clientTimestamp);
      break;
    case 'part_usage': {
      let partId = String(p.partId ?? '');
      if (!partId && p.partName) {
        const existing = prep('SELECT id FROM parts WHERE business_id = ? AND name COLLATE NOCASE = ?')
          .get(u.businessId, String(p.partName)) as { id: string } | undefined;
        if (existing) partId = existing.id;
        else {
          partId = uuid();
          prep('INSERT INTO parts (id, business_id, name, created_at) VALUES (?,?,?,?)')
            .run(partId, u.businessId, String(p.partName), ts);
        }
      }
      prep(
        `INSERT INTO part_usages (id, business_id, work_order_id, part_id, quantity, recorded_by, recorded_at)
         VALUES (?,?,?,?,?,?,?)`
      ).run(uuid(), u.businessId, op.workOrderId, partId, Number(p.quantity ?? 1), u.id, op.clientTimestamp);
      break;
    }
    case 'acknowledgement': {
      // A signature arrives as a PNG data URL; store the bytes as a private
      // attachment so the record references storage, never inline image data.
      let signatureKey: string | null = null;
      if (typeof p.signatureDataUrl === 'string' && p.signatureDataUrl.startsWith('data:image/png;base64,')) {
        const b64 = p.signatureDataUrl.slice('data:image/png;base64,'.length);
        if (b64.length <= 2 * 1024 * 1024) {
          const { mkdirSync, writeFileSync } = await import('node:fs');
          const { join } = await import('node:path');
          const uploadDir = process.env.GENSERVE_UPLOADS ?? join(process.cwd(), 'uploads');
          const attId = uuid();
          signatureKey = `${u.businessId}/${attId}.png`;
          mkdirSync(join(uploadDir, u.businessId), { recursive: true });
          writeFileSync(join(uploadDir, ...signatureKey.split('/')), Buffer.from(b64, 'base64'));
          prep(
            `INSERT INTO attachments (id, business_id, work_order_id, kind, storage_key, mime, size_bytes, share_in_report, uploaded_by, uploaded_at)
             VALUES (?,?,?,?,?,?,?,?,?,?)`
          ).run(attId, u.businessId, op.workOrderId, 'document', signatureKey, 'image/png', Math.floor(b64.length * 0.75), 0, u.id, ts);
        }
      }
      prep(
        `INSERT INTO acknowledgements (id, business_id, work_order_id, accepted_by_name, method, signature_png, accepted_at)
         VALUES (?,?,?,?,?,?,?)`
      ).run(uuid(), u.businessId, op.workOrderId, String(p.acceptedBy ?? ''), signatureKey ? 'signature' : 'typed', signatureKey, op.clientTimestamp);
      break;
    }
    case 'arrival':
      prep(
        `INSERT INTO work_order_events (id, business_id, work_order_id, actor_id, event_type, detail_json, created_at)
         VALUES (?,?,?,?,?,?,?)`
      ).run(uuid(), u.businessId, op.workOrderId, u.id, 'arrival', JSON.stringify(p), op.clientTimestamp);
      if (wo.status === 'scheduled' || wo.status === 'new') {
        prep(
          "UPDATE work_orders SET status = 'in_progress', updated_at = ?, base_version = base_version + 1 WHERE id = ? AND business_id = ?"
        ).run(ts, op.workOrderId, u.businessId);
      }
      break;
    case 'status': {
      const to = String(p.to ?? '');
      const allowed = ['in_progress', 'waiting_parts', 'waiting_customer', 'completed'];
      if (!allowed.includes(to)) throw new Error('Office-only status change.');
      prep(
        `INSERT INTO work_order_events (id, business_id, work_order_id, actor_id, event_type, detail_json, created_at)
         VALUES (?,?,?,?,?,?,?)`
      ).run(uuid(), u.businessId, op.workOrderId, u.id, to === 'completed' ? 'completed' : 'status_change', JSON.stringify({ from: wo.status, to, reason: p.reason ?? null }), op.clientTimestamp);
      prep(
        'UPDATE work_orders SET status = ?, updated_at = ?, base_version = base_version + 1 WHERE id = ? AND business_id = ?'
      ).run(to, ts, op.workOrderId, u.businessId);
      break;
    }
    default:
      throw new Error(`Unknown operation type: ${op.type}`);
  }
  prep(
    `INSERT INTO sync_operations (id, business_id, user_id, work_order_id, op_type, payload_json, client_timestamp, base_version, received_at)
     VALUES (?,?,?,?,?,?,?,?,?)`
  ).run(op.id, u.businessId, u.id, op.workOrderId, op.type, JSON.stringify(op.payload), op.clientTimestamp, op.baseVersion, ts);
  return {};
}

/** Everything a technician needs offline: assigned open jobs + asset history + checklist versions. */
function pullForTechnician(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  if (u.role !== 'technician') return reply.code(403).send({ error: 'Only technicians pull field data.' });
  const jobs = prep(
      `SELECT wo.id, wo.ref, wo.kind, wo.status, wo.priority, wo.scheduled_date, wo.scheduled_time,
        wo.access_instructions, wo.agreed_scope, wo.checklist_version_id, wo.base_version,
        c.name AS customer_name, c.phone AS customer_phone,
        s.name AS site_name, s.address, s.access_notes, s.contact_name AS site_contact_name, s.contact_phone AS site_contact_phone,
        (SELECT GROUP_CONCAT(a.label, '; ') FROM work_order_assets wa JOIN assets a ON a.id = wa.asset_id WHERE wa.work_order_id = wo.id) AS asset_labels
       FROM work_orders wo
       JOIN customers c ON c.id = wo.customer_id
       JOIN sites s ON s.id = wo.site_id
       WHERE wo.business_id = ? AND wo.technician_id = ?
         AND wo.status NOT IN ('closed','cancelled','invoiced')
       ORDER BY wo.scheduled_date, wo.scheduled_time`
    )
    .all(u.businessId, u.id);

  // Asset detail for the linked assets, including recent service history.
  const assetIds = (jobs as { id: string }[]).flatMap((j) =>
    (prep('SELECT asset_id FROM work_order_assets WHERE work_order_id = ?').all(j.id) as { asset_id: string }[]).map((r) => r.asset_id)
  );
  const uniqueAssetIds = [...new Set(assetIds)];
  const placeholders = uniqueAssetIds.map(() => '?').join(',');
  const assets = uniqueAssetIds.length
    ? prep(
          `SELECT a.id, a.label, a.manufacturer, a.model, a.serial_number, a.rated_capacity_kva,
            a.current_meter_reading, s.name AS site_name, c.name AS customer_name
           FROM assets a JOIN sites s ON s.id = a.site_id JOIN customers c ON c.id = s.customer_id
           WHERE a.id IN (${placeholders})`
        )
        .all(...uniqueAssetIds)
    : [];
  const history = uniqueAssetIds.length
    ? prep(
          `SELECT wa.asset_id, wo.ref, wo.kind, MAX(we.created_at) AS at
           FROM work_order_assets wa JOIN work_orders wo ON wo.id = wa.work_order_id
           JOIN work_order_events we ON we.work_order_id = wo.id AND we.event_type = 'completed'
           WHERE wa.asset_id IN (${placeholders})
           GROUP BY wa.asset_id, wo.id ORDER BY at DESC LIMIT 100`
        )
        .all(...uniqueAssetIds)
    : [];

  const checklistIds = [...new Set((jobs as { checklist_version_id: string | null }[]).map((j) => j.checklist_version_id).filter(Boolean))];
  const checklists = checklistIds.length
    ? prep(`SELECT id, template_id, version, items_json FROM checklist_versions WHERE id IN (${checklistIds.map(() => '?').join(',')})`)
        .all(...checklistIds)
    : [];

  const pendingConflicts = prep('SELECT * FROM sync_conflicts WHERE business_id = ? AND resolved = 0')
    .all(u.businessId);

  return { jobs, assets, history, checklists, pendingConflicts, serverTime: nowIso() };
}