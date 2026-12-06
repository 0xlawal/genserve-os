import type { FastifyReply, FastifyRequest } from 'fastify';
import { atLeast, type SessionUser } from './auth.js';

export type ProtectedRoute = (fn: (req: FastifyRequest, reply: FastifyReply) => unknown) => unknown;

/** Returns an error response if the user lacks the role, else null. */
export function requireRole(
  user: SessionUser,
  reply: FastifyReply,
  role: string
): FastifyReply | null {
  if (!atLeast(user, role)) {
    return reply.code(403).send({ error: `Your role (${user.role}) cannot do this. Ask an owner or dispatcher.` });
  }
  return null;
}