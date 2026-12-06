import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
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
import { registerAttachmentRoutes } from './routes/attachments.js';
import { registerChecklistRoutes } from './routes/checklists.js';
import { registerMoneyRoutes } from './routes/money.js';
import { registerAuditRoutes } from './routes/audit.js';
import { registerExportRoutes } from './routes/exports.js';

declare module 'fastify' {
  interface FastifyRequest {
    user: SessionUser;
  }
}

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await app.register(cors, { origin: true, credentials: true });
  await app.register(multipart, { limits: { fileSize: 12 * 1024 * 1024, files: 4 } });

  app.get('/api/health', async () => ({ ok: true, service: 'genserve-os' }));

  // Lightweight schema upgrade for existing local databases (additive columns).
  app.addHook('onReady', async () => {
    const { db } = await import('./db/index.js');
    const cols = db.prepare('PRAGMA table_info(users)').all() as { name: string }[];
    if (!cols.some((c) => c.name === 'theme')) {
      db.exec("ALTER TABLE users ADD COLUMN theme TEXT NOT NULL DEFAULT 'system'");
    }
  });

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
  await app.register(async (instance) => registerAttachmentRoutes(instance, protectedRoute));
  await app.register(async (instance) => registerChecklistRoutes(instance, protectedRoute));
await app.register(async (instance) => registerMoneyRoutes(instance, protectedRoute));
await app.register(async (instance) => registerAuditRoutes(instance, protectedRoute));
await app.register(async (instance) => registerExportRoutes(instance, protectedRoute));

  return app;
}