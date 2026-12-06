import type { FastifyInstance } from 'fastify';
import { db, uuid, nowIso, prep } from '../db/index.js';
import { verifyPassword, createSession, revokeSession, audit } from '../auth.js';

export async function registerAuthRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/auth/login', async (req, reply) => {
    const body = req.body as { email?: string; password?: string; device?: string };
    if (!body.email || !body.password) {
      return reply.code(400).send({ error: 'Email and password are required.' });
    }
    const row = prep('SELECT id, business_id, name, email, role, password_hash, is_active FROM users WHERE email = ?')
      .get(body.email.trim().toLowerCase()) as
      | { id: string; business_id: string; name: string; email: string; role: string; password_hash: string; is_active: number }
      | undefined;
    if (!row || !row.is_active || !verifyPassword(body.password, row.password_hash)) {
      return reply.code(401).send({ error: 'Email or password is incorrect.' });
    }
    const { token, expiresAt } = createSession(row.id, body.device);
    audit(row.business_id, row.id, 'login', 'user', row.id);
    return {
      token,
      expiresAt,
      user: { id: row.id, businessId: row.business_id, name: row.name, email: row.email, role: row.role },
    };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const header = req.headers.authorization;
    if (header?.startsWith('Bearer ')) revokeSession(header.slice(7));
    return reply.code(204).send();
  });

  app.get('/api/auth/me', async (req, reply) => {
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    const { resolveSession } = await import('../auth.js');
    const user = resolveSession(token);
    if (!user) return reply.code(401).send({ error: 'Your session expired. Sign in again.' });
    const biz = prep('SELECT id, name, timezone, currency, is_demo FROM businesses WHERE id = ?')
      .get(user.businessId);
    return { user, business: biz };
  });

  // Owner-only: add a team member (used during onboarding).
  app.post('/api/users', async (req, reply) => {
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    const { resolveSession, hashPassword } = await import('../auth.js');
    const user = resolveSession(token);
    if (!user) return reply.code(401).send({ error: 'Sign in to continue.' });
    if (user.role !== 'owner') return reply.code(403).send({ error: 'Only the owner can add team members.' });
    const body = req.body as { name?: string; email?: string; role?: string; phone?: string; password?: string };
    if (!body.name || !body.email || !body.role) {
      return reply.code(400).send({ error: 'Name, email and role are required.' });
    }
    if (!body.password || body.password.length < 8) {
      return reply.code(400).send({ error: 'Set an initial password of at least 8 characters for this person.' });
    }
    if (!['owner', 'dispatcher', 'technician', 'client'].includes(body.role)) {
      return reply.code(400).send({ error: 'Role must be owner, dispatcher, technician or client.' });
    }
    const existing = prep('SELECT id FROM users WHERE email = ?').get(body.email.trim().toLowerCase());
    if (existing) return reply.code(409).send({ error: 'A team member with that email already exists.' });
    const id = uuid();
    prep(
      `INSERT INTO users (id, business_id, name, email, phone, role, password_hash, created_at)
       VALUES (?,?,?,?,?,?,?,?)`
    ).run(
      id,
      user.businessId,
      body.name.trim(),
      body.email.trim().toLowerCase(),
      body.phone ?? null,
      body.role,
      hashPassword(body.password),
      nowIso()
    );
    audit(user.businessId, user.id, 'user_created', 'user', id, { role: body.role });
    return reply.code(201).send({ id });
  });
}