import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.GENSERVE_DB ?? join(here, '..', '..', 'genserve.db');
// Create the parent directory so a fresh volume (or a nested path) just works.
mkdirSync(dirname(dbPath), { recursive: true });

export const db = new DatabaseSync(dbPath);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export function migrate(): void {
  const schema = readFileSync(join(here, 'schema.sql'), 'utf8');
  db.exec(schema);
  const now = new Date().toISOString();
  const insert = db.prepare(
    'INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)'
  );
  insert.run(1, now);
}

/**
 * Permissive prepared-statement wrapper: undefined binds as NULL, params are
 * cast to the driver's input type. Keeps route code free of driver noise.
 */
export function prep(sql: string) {
  const s = db.prepare(sql);
  const conv = (params: unknown[]) =>
    params.map((p) => (p === undefined ? null : p)) as never[];
  return {
    run: (...params: unknown[]) => s.run(...conv(params)),
    all: (...params: unknown[]): Record<string, unknown>[] => s.all(...conv(params)) as Record<string, unknown>[],
    get: (...params: unknown[]): Record<string, unknown> | undefined => s.get(...conv(params)) as Record<string, unknown> | undefined,
  };
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function uuid(): string {
  return crypto.randomUUID();
}

export function tx<T>(fn: () => T): T {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}