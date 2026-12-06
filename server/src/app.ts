import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import { resolveSession, type SessionUser } from './auth.js';
import type { ProtectedRoute } from './guards.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerRegisterRoutes } from './routes/register.js';
import { registerImportRoutes } from './routes/import.js';
import { registerAgreementRoutes } from './routes/agreements.js';
import { registerJobRoutes } from './routes/jobs.js';
import { registerSyncRoutes } from './routes/sync.js';
import { registerDashboardRoutes } from './routes/dashboard.js';
import { registerReportRoutes } from './routes/reports.js';

declare module 'fastify' {
  interface FastifyRequest {
    user: SessionUser;
  }
}

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await app.register(cors, { origin: true, credentials: true });

  app.get('/api/health', async () => ({ ok: true, service: 'genserve-os' }));

  // Every route that needs auth wraps its handler with protectedRoute, which
  // resolves the session and rejects requests from another tenant's token.
  const protectedRoute: ProtectedRoute = (fn) => {
    return async (req: FastifyRequest, reply: FastifyReply) => {
      const header = req.headers.authorization;
      const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
      const user = resolveSession(token);
      if (!user) return reply.code(401).send({ error: 'Your session expired. Sign in again.' });
      (req as FastifyRequest & { user: SessionUser }).user = user;
      return fn(req, reply);
    };
  };

  await app.register(registerAuthRoutes);
  await app.register(async (instance) => registerDashboardRoutes(instance, protectedRoute));
  await app.register(async (instance) => registerRegisterRoutes(instance, protectedRoute));
  await app.register(async (instance) => registerImportRoutes(instance, protectedRoute));
  await app.register(async (instance) => registerAgreementRoutes(instance, protectedRoute));
  await app.register(async (instance) => registerJobRoutes(instance, protectedRoute));
  await app.register(async (instance) => registerSyncRoutes(instance, protectedRoute));
  await app.register(async (instance) => registerReportRoutes(instance, protectedRoute));

  return app;
}