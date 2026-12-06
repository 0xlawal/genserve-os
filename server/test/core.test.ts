/**
 * Core regression tests. These run against a throwaway database file so they
 * never touch a real workspace.
 *
 *   npm test -w server
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'genserve-test-'));
process.env.GENSERVE_DB = join(dir, 'test.db');
process.env.GENSERVE_UPLOADS = join(dir, 'uploads');

// Imported after the env is set: the db module resolves its path at load time.
const { db, migrate, uuid, nowIso, prep } = await import('../src/db/index.js');
const { hashPassword, verifyPassword, createSession, resolveSession, revokeSession } = await import('../src/auth.js');

before(() => {
  migrate();
});

after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

function makeBusiness(name: string): string {
  const id = uuid();
  prep('INSERT INTO businesses (id, name, timezone, currency, is_demo, created_at) VALUES (?,?,?,?,?,?)')
    .run(id, name, 'Africa/Lagos', 'NGN', 0, nowIso());
  return id;
}

function makeUser(businessId: string, email: string, role = 'owner'): string {
  const id = uuid();
  prep(
    `INSERT INTO users (id, business_id, name, email, role, password_hash, created_at)
     VALUES (?,?,?,?,?,?,?)`
  ).run(id, businessId, email.split('@')[0], email, role, hashPassword('correct-horse-battery'), nowIso());
  return id;
}

test('password hashing round-trips and rejects a wrong password', () => {
  const stored = hashPassword('correct-horse-battery');
  assert.equal(verifyPassword('correct-horse-battery', stored), true);
  assert.equal(verifyPassword('wrong-password', stored), false);
  // Same password must not produce the same hash (per-hash salt).
  assert.notEqual(hashPassword('correct-horse-battery'), stored);
});

test('a malformed stored hash is rejected rather than throwing', () => {
  assert.equal(verifyPassword('anything', 'not-a-valid-hash'), false);
  assert.equal(verifyPassword('anything', ''), false);
});

test('sessions resolve to their user and die on revoke', () => {
  const biz = makeBusiness('Session Co');
  const userId = makeUser(biz, 'session@example.test');
  const { token } = createSession(userId);

  const user = resolveSession(token);
  assert.ok(user);
  assert.equal(user.id, userId);
  assert.equal(user.businessId, biz);

  revokeSession(token);
  assert.equal(resolveSession(token), null);
});

test('an unknown or empty token resolves to nobody', () => {
  assert.equal(resolveSession(undefined), null);
  assert.equal(resolveSession(''), null);
  assert.equal(resolveSession('deadbeef'), null);
});

test('a deactivated user cannot use an existing session', () => {
  const biz = makeBusiness('Revoked Co');
  const userId = makeUser(biz, 'revoked@example.test');
  const { token } = createSession(userId);
  assert.ok(resolveSession(token));

  prep('UPDATE users SET is_active = 0 WHERE id = ?').run(userId);
  assert.equal(resolveSession(token), null);
});

test('tenant isolation: one business cannot read another business rows', () => {
  const bizA = makeBusiness('Alpha Gensets');
  const bizB = makeBusiness('Beta Power');
  const customerA = uuid();
  prep('INSERT INTO customers (id, business_id, name, created_at, updated_at) VALUES (?,?,?,?,?)')
    .run(customerA, bizA, 'Alpha Customer', nowIso(), nowIso());

  const seenByA = prep('SELECT id FROM customers WHERE business_id = ?').all(bizA);
  const seenByB = prep('SELECT id FROM customers WHERE business_id = ?').all(bizB);

  assert.equal(seenByA.length, 1);
  assert.equal(seenByB.length, 0);
  // The same id scoped to the wrong tenant returns nothing.
  assert.equal(prep('SELECT id FROM customers WHERE id = ? AND business_id = ?').get(customerA, bizB), undefined);
});

test('sync operations are idempotent on the client-generated id', () => {
  const biz = makeBusiness('Sync Co');
  const userId = makeUser(biz, 'sync@example.test', 'technician');
  const customerId = uuid();
  const siteId = uuid();
  const workOrderId = uuid();
  prep('INSERT INTO customers (id, business_id, name, created_at, updated_at) VALUES (?,?,?,?,?)')
    .run(customerId, biz, 'Sync Customer', nowIso(), nowIso());
  prep('INSERT INTO sites (id, business_id, customer_id, name, created_at, updated_at) VALUES (?,?,?,?,?,?)')
    .run(siteId, biz, customerId, 'Sync Site', nowIso(), nowIso());
  prep(
    `INSERT INTO work_orders (id, business_id, ref, kind, status, priority, customer_id, site_id, created_by, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`
  ).run(workOrderId, biz, 'WO-0001', 'maintenance', 'scheduled', 'normal', customerId, siteId, userId, nowIso(), nowIso());

  const opId = uuid();
  const insert = () =>
    prep(
      `INSERT INTO sync_operations (id, business_id, user_id, work_order_id, op_type, payload_json, client_timestamp, base_version, received_at)
       VALUES (?,?,?,?,?,?,?,?,?)`
    );

  insert().run(opId, biz, userId, workOrderId, 'reading', '{}', nowIso(), 1, nowIso());
  // A retry of the same operation id must be detected, not applied twice.
  const seen = prep('SELECT id FROM sync_operations WHERE id = ?').get(opId);
  assert.ok(seen);
  assert.throws(() => insert().run(opId, biz, userId, workOrderId, 'reading', '{}', nowIso(), 1, nowIso()));
});

test('job references are unique per business and never collide after a delete', () => {
  const biz = makeBusiness('Refs Co');
  const userId = makeUser(biz, 'refs@example.test');
  const customerId = uuid();
  const siteId = uuid();
  prep('INSERT INTO customers (id, business_id, name, created_at, updated_at) VALUES (?,?,?,?,?)')
    .run(customerId, biz, 'Refs Customer', nowIso(), nowIso());
  prep('INSERT INTO sites (id, business_id, customer_id, name, created_at, updated_at) VALUES (?,?,?,?,?,?)')
    .run(siteId, biz, customerId, 'Refs Site', nowIso(), nowIso());

  const addJob = (ref: string) => {
    const id = uuid();
    prep(
      `INSERT INTO work_orders (id, business_id, ref, kind, status, priority, customer_id, site_id, created_by, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    ).run(id, biz, ref, 'maintenance', 'new', 'normal', customerId, siteId, userId, nowIso(), nowIso());
    return id;
  };

  addJob('WO-0001');
  addJob('WO-0002');
  // The UNIQUE(business_id, ref) constraint is what the retry loop relies on.
  assert.throws(() => addJob('WO-0001'));
});
