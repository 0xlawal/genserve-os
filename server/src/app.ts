import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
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
  const app = Fastify({ logger: false, trustProxy: true });

  // CORS: in production only the configured web origin may call the API.
  // GENSERVE_WEB_ORIGIN accepts a comma-separated list. Unset = same-origin
  // only (the default when the API also serves the built web app).
  const allowedOrigins = (process.env.GENSERVE_WEB_ORIGIN ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  await app.register(cors, {
    origin: allowedOrigins.length > 0 ? allowedOrigins : false,
    credentials: true,
  });

  // Login is the one unauthenticated write endpoint — cap it so a public
  // deployment cannot be brute-forced. Other routes are per-session.
  await app.register(rateLimit, { global: false, max: 100, timeWindow: '1 minute' });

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

  // Single-origin deployment: serve the built web app from the same process so
  // the browser's relative /api calls resolve without a proxy or CORS setup.
  // Set GENSERVE_WEB_DIST to point elsewhere; skipped entirely if not built.
  const here = dirname(fileURLToPath(import.meta.url));
  const webDist = process.env.GENSERVE_WEB_DIST ?? join(here, '..', '..', 'web', 'dist');
  if (existsSync(join(webDist, 'index.html'))) {
    await app.register(fastifyStatic, { root: webDist, prefix: '/' });
    // SPA fallback: any non-API GET returns index.html so client routes work
    // on a hard refresh or a deep link.
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/')) {
        return reply.sendFile('index.html');
      }
      return reply.code(404).send({ error: 'Not found.' });
    });
  }

  return app;
}