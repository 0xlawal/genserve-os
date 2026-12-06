/**
 * DEMO workspace seed — clearly marked, safe to reset. Never loaded into a
 * live customer workspace: businesses.is_demo = 1 and the web app shows a
 * persistent "DEMO DATA" banner for it.
 *
 * All people, companies and readings below are fictional Lagos examples.
 */
import { db, migrate, uuid, nowIso, tx, prep } from './index.js';
import { hashPassword } from '../auth.js';

migrate();

const existing = prep("SELECT id FROM businesses WHERE is_demo = 1").get() as { id: string } | undefined;
if (existing) {
  console.log('Demo workspace already exists — delete the .db file and re-run db:migrate + db:seed to reset.');
  process.exit(0);
}

const PASSWORD = 'demo-pass-1234';
const ts = nowIso();
const bizId = uuid();

const users = {
  owner: { id: uuid(), name: 'Adebayo Ogunlesi', email: 'owner@demo.genserve.test', role: 'owner' },
  dispatch: { id: uuid(), name: 'Ngozi Eze', email: 'dispatch@demo.genserve.test', role: 'dispatcher' },
  tech1: { id: uuid(), name: 'Emeka Nwosu', email: 'tech@demo.genserve.test', role: 'technician' },
  tech2: { id: uuid(), name: 'Ibrahim Musa', email: 'tech2@demo.genserve.test', role: 'technician' },
};

const customers = {
  lagoon: { id: uuid(), name: 'Lagoon Foods PLC', site: ' Ikeja Plant, Ikeja', contact: 'Folake A.', phone: '+234 803 555 0142' },
  eco: { id: uuid(), name: 'Eco Bank Nigeria', site: 'Branch — Victoria Island', contact: 'Danjuma K.', phone: '+234 812 555 0177' },
  residence: { id: uuid(), name: 'Mr & Mrs Balogun', site: 'Private Residence, Lekki Phase 1', contact: 'Tokunbo B.', phone: '+234 703 555 0119' },
  clinic: { id: uuid(), name: 'Redemption Hospital', site: 'Garki, Abuja (serviced from Lagos office)', contact: 'Dr. Ada U.', phone: '+234 809 555 0164' },
};

function ins(sql: string, ...p: unknown[]) {
  prep(sql).run(...p);
}

tx(() => {
  ins(
    `INSERT INTO businesses (id, name, is_demo, timezone, currency, created_at) VALUES (?,?,?,?,?,?)`,
    bizId, 'PowerTrack Generator Services (DEMO)', 1, 'Africa/Lagos', 'NGN', ts
  );
  for (const u of Object.values(users)) {
    ins(
      `INSERT INTO users (id, business_id, name, email, role, password_hash, created_at) VALUES (?,?,?,?,?,?,?)`,
      u.id, bizId, u.name, u.email, u.role, hashPassword(PASSWORD), ts
    );
  }
  ins(`UPDATE users SET phone = '+234 803 555 0101' WHERE email = 'tech@demo.genserve.test'`);
  ins(`UPDATE users SET phone = '+234 805 555 0102' WHERE email = 'tech2@demo.genserve.test'`);

  for (const c of Object.values(customers)) {
    ins(
      `INSERT INTO customers (id, business_id, name, contact_name, phone, created_at, updated_at) VALUES (?,?,?,?,?,?,?)`,
      c.id, bizId, c.name, c.contact, c.phone, ts, ts
    );
  }

  const siteIds: Record<string, string> = {};
  const assetIds: Record<string, string> = {};
  const assetSpecs: [keyof typeof customers, string, string, string, string, number, number][] = [
    ['lagoon', 'gens1', 'Ikeja Plant 500 kVA', 'Cummins', 'C2250-D5', 500, 12480],
    ['lagoon', 'gens2', 'Ikeja Plant 250 kVA standby', 'Perkins', '1106A-70GB', 250, 3105],
    ['eco', 'eco1', 'VI Branch 150 kVA', 'CAT', '2006F-T', 150, 8742],
    ['residence', 'res1', 'Lekki home 40 kVA', 'Mikano', 'MK40', 40, 1930],
    ['clinic', 'clinic1', 'Theatre block 300 kVA', 'Cummins', 'QSC850-3.7', 300, 20115],
  ];
  for (const [ck, ak, label, mfr, model, kva, hours] of assetSpecs) {
    const c = customers[ck];
    if (!siteIds[ck]) {
      siteIds[ck] = uuid();
      ins(
        `INSERT INTO sites (id, business_id, customer_id, name, address, contact_name, contact_phone, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        siteIds[ck], bizId, c.id, c.site.trim(), c.site.trim(), c.contact, c.phone, ts, ts
      );
    }
    assetIds[ak] = uuid();
    ins(
      `INSERT INTO assets (id, business_id, site_id, label, manufacturer, model, rated_capacity_kva,
        current_meter_reading, installed_on, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      assetIds[ak], bizId, siteIds[ck], label, mfr, model, kva, hours, '2021-03-15', ts, ts
    );
  }

  // Checklist template + version
  const tmplId = uuid();
  const checkVerId = uuid();
  const items = [
    { key: 'oil', label: 'Engine oil level and condition', kind: 'pass_fail' },
    { key: 'filter', label: 'Oil / fuel / air filters replaced or inspected', kind: 'pass_fail' },
    { key: 'coolant', label: 'Coolant level', kind: 'pass_fail' },
    { key: 'battery', label: 'Battery voltage (V)', kind: 'value' },
    { key: 'meter_start', label: 'Hour meter at start (h)', kind: 'value' },
    { key: 'meter_end', label: 'Hour meter at completion (h)', kind: 'value' },
    { key: 'test_run', label: 'Test run under load', kind: 'pass_fail' },
    { key: 'notes', label: 'General notes', kind: 'note' },
  ];
  ins(`INSERT INTO checklist_templates (id, business_id, name, created_at) VALUES (?,?,?,?)`,
    tmplId, bizId, 'Quarterly PM — diesel genset', ts);
  ins(`INSERT INTO checklist_versions (id, template_id, version, items_json, created_by, created_at) VALUES (?,?,?,?,?,?)`,
    checkVerId, tmplId, 1, JSON.stringify(items), users.dispatch.id, ts);

  // Agreement
  const agrId = uuid();
  ins(
    `INSERT INTO agreements (id, business_id, customer_id, name, start_date, end_date, scope, billing_note,
      visit_cadence_days, owner_user_id, reminder_window_days, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    agrId, bizId, customers.lagoon.id, 'Ikeja Plant PM agreement — 2026', '2026-01-10', '2027-01-09',
    'Quarterly preventive maintenance, 24h emergency callout', '₦1,800,000 / year', 90, users.owner.id, 30, ts, ts
  );
  ins('INSERT INTO agreement_assets (agreement_id, asset_id) VALUES (?,?)', agrId, assetIds.gens1);
  ins('INSERT INTO agreement_assets (agreement_id, asset_id) VALUES (?,?)', agrId, assetIds.gens2);

  // Completed maintenance job (full record) — last quarter's visit
  const wo1 = uuid();
  ins(
    `INSERT INTO work_orders (id, business_id, ref, kind, status, priority, customer_id, site_id, agreement_id,
      checklist_version_id, technician_id, scheduled_date, access_instructions, agreed_scope, due_date,
      created_by, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    wo1, bizId, 'WO-0001', 'maintenance', 'completed', 'normal', customers.lagoon.id, siteIds.lagoon, agrId,
    checkVerId, users.tech1.id, '2026-09-12', 'Gate code 4471#; ask for Folake at security office',
    'Quarterly PM per agreement', '2026-12-12', users.dispatch.id, ts, ts
  );
  ins('INSERT INTO work_order_assets (work_order_id, asset_id) VALUES (?,?)', wo1, assetIds.gens1);
  ins(`INSERT INTO work_order_events (id, business_id, work_order_id, actor_id, event_type, detail_json, created_at) VALUES (?,?,?,?,?,?,?)`,
    uuid(), bizId, wo1, users.dispatch.id, 'created', JSON.stringify({ kind: 'maintenance', ref: 'WO-0001' }), ts);
  ins(`INSERT INTO work_order_events (id, business_id, work_order_id, actor_id, event_type, detail_json, created_at) VALUES (?,?,?,?,?,?,?)`,
    uuid(), bizId, wo1, users.tech1.id, 'completed', JSON.stringify({ from: 'scheduled', to: 'completed' }), ts);
  ins(`INSERT INTO readings (id, business_id, work_order_id, asset_id, kind, label, value, recorded_by, recorded_at) VALUES (?,?,?,?,?,?,?,?,?)`,
    uuid(), bizId, wo1, assetIds.gens1, 'meter_end', 'Hour meter at completion', '12480', users.tech1.id, ts);
  ins(`INSERT INTO checklist_results (id, business_id, work_order_id, item_key, result_json, recorded_by, recorded_at) VALUES (?,?,?,?,?,?,?)`,
    uuid(), bizId, wo1, 'oil', JSON.stringify({ pass: true }), users.tech1.id, ts);
  ins(`INSERT INTO checklist_results (id, business_id, work_order_id, item_key, result_json, recorded_by, recorded_at) VALUES (?,?,?,?,?,?,?)`,
    uuid(), bizId, wo1, 'battery', JSON.stringify({ value: 24.3 }), users.tech1.id, ts);
  ins(`INSERT INTO findings (id, business_id, work_order_id, body, recommendation, recorded_by, recorded_at) VALUES (?,?,?,?,?,?,?)`,
    uuid(), bizId, wo1, 'Air filter heavily dusty — plant room faces the generator yard.',
    'Replace air filter at next visit; consider relocating intake.', users.tech1.id, ts);
  ins(`INSERT INTO acknowledgements (id, business_id, work_order_id, accepted_by_name, method, accepted_at) VALUES (?,?,?,?,?,?)`,
    uuid(), bizId, wo1, 'Folake A.', 'typed', ts);

  // Scheduled job today for tech1
  const today = new Date();
  const todayStr = today.toISOString().slice(0, 10);
  const wo2 = uuid();
  ins(
    `INSERT INTO work_orders (id, business_id, ref, kind, status, priority, customer_id, site_id, agreement_id,
      checklist_version_id, technician_id, scheduled_date, scheduled_time, access_instructions, agreed_scope,
      created_by, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    wo2, bizId, 'WO-0002', 'maintenance', 'scheduled', 'normal', customers.eco.id, siteIds.eco, null,
    checkVerId, users.tech1.id, todayStr, '10:00', 'Bank branch — arrive via gate B, sign at security desk',
    'Quarterly PM', users.dispatch.id, ts, ts
  );
  ins('INSERT INTO work_order_assets (work_order_id, asset_id) VALUES (?,?)', wo2, assetIds.eco1);
  ins(`INSERT INTO work_order_events (id, business_id, work_order_id, actor_id, event_type, detail_json, created_at) VALUES (?,?,?,?,?,?,?)`,
    uuid(), bizId, wo2, users.dispatch.id, 'created', JSON.stringify({ kind: 'maintenance', ref: 'WO-0002' }), ts);

  // Breakdown callout tomorrow for tech2
  const tomorrow = new Date(today.getTime() + 86_400_000).toISOString().slice(0, 10);
  const wo3 = uuid();
  ins(
    `INSERT INTO work_orders (id, business_id, ref, kind, status, priority, customer_id, site_id,
      technician_id, scheduled_date, scheduled_time, access_instructions, agreed_scope,
      created_by, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    wo3, bizId, 'WO-0003', 'breakdown', 'scheduled', 'urgent', customers.clinic.id, siteIds.clinic,
    users.tech2.id, tomorrow, '08:30', 'Hospital estate — escort required at theatre block',
    'Set would not start; reported no crank', users.dispatch.id, ts, ts
  );
  ins('INSERT INTO work_order_assets (work_order_id, asset_id) VALUES (?,?)', wo3, assetIds.clinic1);
  ins(`INSERT INTO work_order_events (id, business_id, work_order_id, actor_id, event_type, detail_json, created_at) VALUES (?,?,?,?,?,?,?)`,
    uuid(), bizId, wo3, users.dispatch.id, 'created', JSON.stringify({ kind: 'breakdown', ref: 'WO-0003' }), ts);

  // Unassigned new job
  const wo4 = uuid();
  ins(
    `INSERT INTO work_orders (id, business_id, ref, kind, status, priority, customer_id, site_id,
      scheduled_date, access_instructions, agreed_scope, created_by, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    wo4, bizId, 'WO-0004', 'inspection', 'new', 'normal', customers.residence.id, siteIds.residence,
    null, 'Family not home until 14:00 — call Tokunbo on arrival', 'Annual inspection', users.dispatch.id, ts, ts
  );
  ins('INSERT INTO work_order_assets (work_order_id, asset_id) VALUES (?,?)', wo4, assetIds.res1);
  ins(`INSERT INTO work_order_events (id, business_id, work_order_id, actor_id, event_type, detail_json, created_at) VALUES (?,?,?,?,?,?,?)`,
    uuid(), bizId, wo4, users.dispatch.id, 'created', JSON.stringify({ kind: 'inspection', ref: 'WO-0004' }), ts);
});

console.log('Demo workspace seeded.');
console.log('  owner@demo.genserve.test  / demo-pass-1234  (owner)');
console.log('  dispatch@demo.genserve.test / demo-pass-1234  (dispatcher)');
console.log('  tech@demo.genserve.test    / demo-pass-1234  (technician)');