import { scryptSync, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { db, uuid, nowIso } from './db/index.js';

const SESSION_TTL_DAYS = 14;

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const candidate = scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function createSession(userId: string, deviceLabel?: string): { token: string; expiresAt: string } {
  const token = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 86_400_000).toISOString();
  db.prepare(
    'INSERT INTO sessions (token_hash, user_id, device_label, expires_at, created_at) VALUES (?,?,?,?,?)'
  ).run(tokenHash(token), userId, deviceLabel ?? null, expiresAt, nowIso());
  return { token, expiresAt };
}

export interface SessionUser {
  id: string;
  businessId: string;
  name: string;
  email: string;
  role: 'owner' | 'dispatcher' | 'technician' | 'client';
  lastSyncAt: string | null;
}

export function resolveSession(token: string | undefined): SessionUser | null {
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT s.expires_at, u.id, u.business_id, u.name, u.email, u.role, u.is_active, u.last_sync_at
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash(token)) as
    | {
        expires_at: string;
        id: string;
        business_id: string;
        name: string;
        email: string;
        role: SessionUser['role'];
        is_active: number;
        last_sync_at: string | null;
      }
    | undefined;
  if (!row || !row.is_active) return null;
  if (row.expires_at < nowIso()) return null;
  return {
    id: row.id,
    businessId: row.business_id,
    name: row.name,
    email: row.email,
    role: row.role,
    lastSyncAt: row.last_sync_at,
  };
}

export function revokeSession(token: string): void {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash(token));
}

export function audit(
  businessId: string,
  actorId: string | null,
  action: string,
  targetType?: string,
  targetId?: string,
  detail?: unknown
): void {
  db.prepare(
    `INSERT INTO audit_events (id, business_id, actor_id, action, target_type, target_id, detail_json, created_at)
     VALUES (?,?,?,?,?,?,?,?)`
  ).run(uuid(), businessId, actorId, action, targetType ?? null, targetId ?? null, detail ? JSON.stringify(detail) : null, nowIso());
}

const ROLE_RANK: Record<string, number> = { client: 0, technician: 1, dispatcher: 2, owner: 3 };

export function hasRole(user: SessionUser, ...roles: string[]): boolean {
  return roles.includes(user.role);
}

export function atLeast(user: SessionUser, role: string): boolean {
  return (ROLE_RANK[user.role] ?? -1) >= (ROLE_RANK[role] ?? 99);
}