/**
 * Offline operation queue (IndexedDB).
 *
 * Rules this module enforces:
 * - Every edit gets a UUID before it touches the network; retries reuse the id.
 * - Nothing shows "synced" until the server confirms receipt.
 * - The queue survives app close/reopen. If the browser storage is cleared,
 *   unsynced work is gone — the UI says so plainly (see MobileJob).
 */
import { openDB, type IDBPDatabase } from 'idb';

export interface QueuedOp {
  id: string; // client uuid — the idempotency key
  workOrderId: string;
  type: 'reading' | 'checklist_result' | 'finding' | 'part_usage' | 'acknowledgement' | 'arrival' | 'status';
  payload: Record<string, unknown>;
  clientTimestamp: string;
  baseVersion: number;
  state: 'queued' | 'syncing' | 'synced' | 'failed';
  lastError?: string;
}

const DB_NAME = 'genserve-field';
const STORE = 'ops';

let dbPromise: Promise<IDBPDatabase> | null = null;
function getDb(): Promise<IDBPDatabase> {
  if (!dbPromise) dbPromise = openDB(DB_NAME, 1, { upgrade(db) { db.createObjectStore(STORE, { keyPath: 'id' }); } });
  return dbPromise;
}

export async function enqueue(op: Omit<QueuedOp, 'state'>): Promise<void> {
  const db = await getDb();
  await db.put(STORE, { ...op, state: 'queued' });
}

export async function allOps(): Promise<QueuedOp[]> {
  const db = await getDb();
  return db.getAll(STORE) as Promise<QueuedOp[]>;
}

export async function opsForJob(workOrderId: string): Promise<QueuedOp[]> {
  const db = await getDb();
  const all = (await db.getAll(STORE)) as QueuedOp[];
  return all.filter((o) => o.workOrderId === workOrderId);
}

export async function setState(id: string, state: QueuedOp['state'], lastError?: string): Promise<void> {
  const db = await getDb();
  const op = await db.get(STORE, id);
  if (op) await db.put(STORE, { ...op, state, lastError });
}

export async function removeSynced(ids: string[]): Promise<void> {
  const db = await getDb();
  const txn = db.transaction(STORE, 'readwrite');
  for (const id of ids) await txn.store.delete(id);
  await txn.done;
}

export async function jobSyncSummary(workOrderId: string): Promise<'synced' | 'failed' | 'pending' | 'empty'> {
  const ops = await opsForJob(workOrderId);
  if (ops.length === 0) return 'empty';
  if (ops.some((o) => o.state === 'failed')) return 'failed';
  if (ops.some((o) => o.state !== 'synced')) return 'pending';
  return 'synced';
}

import { api } from '../api';

export interface PushResult {
  applied: string[]; alreadyApplied: string[];
  conflicts: { operationId: string; field: string }[];
  failed: { operationId: string; error: string }[];
}

/** Push everything not yet confirmed. Returns per-op outcomes. */
export async function syncAll(): Promise<PushResult | null> {
  const ops = (await allOps()).filter((o) => o.state !== 'synced');
  if (ops.length === 0) return null;
  for (const o of ops) await setState(o.id, 'syncing');
  try {
    const res = await api<PushResult>('/api/sync/push', {
      body: {
        operations: ops.map((o) => ({
          id: o.id, workOrderId: o.workOrderId, type: o.type,
          payload: o.payload, clientTimestamp: o.clientTimestamp, baseVersion: o.baseVersion,
        })),
      },
    });
    for (const id of [...res.applied, ...res.alreadyApplied]) await setState(id, 'synced');
    for (const f of res.failed) await setState(f.operationId, 'failed', f.error);
    for (const c of res.conflicts) await setState(c.operationId, 'synced'); // conflict recorded server-side for office review
    await removeSynced([...res.applied, ...res.alreadyApplied]);
    return res;
  } catch (err) {
    for (const o of ops) {
      if (o.state === 'syncing') await setState(o.id, 'failed', err instanceof Error ? err.message : 'No connection.');
    }
    return null;
  }
}