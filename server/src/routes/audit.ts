import type { FastifyReply, FastifyRequest } from 'fastify';
import { prep } from '../db/index.js';
import { requireRole, type ProtectedRoute } from '../guards.js';

export function registerAuditRoutes(
  app: { get: Function },
  protectedRoute: ProtectedRoute
): void {
  // Audit trail review — owner-only. Read-only: corrections are new events,
  // nothing here edits or deletes history.
  app.get('/api/audit', protectedRoute(listAudit));
}

function listAudit(req: FastifyRequest, reply: FastifyReply): unknown {
  const u = req.user;
  const blocked = requireRole(u, reply, 'owner');
  if (blocked) return blocked;
  const q = req.query as { action?: string; limit?: string };
  const limit = Math.min(Math.max(parseInt(q.limit ?? '100', 10) || 100, 1), 500);
  const clauses = ['a.business_id = ?'];
  const params: unknown[] = [u.businessId];
  if (q.action) { clauses.push('a.action = ?'); params.push(q.action); }
  return prep(
    `SELECT a.id, a.action, a.target_type, a.target_id, a.detail_json, a.created_at, u.name AS actor_name
     FROM audit_events a LEFT JOIN users u ON u.id = a.actor_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY a.created_at DESC LIMIT ?`
  ).all(...params, limit);
}