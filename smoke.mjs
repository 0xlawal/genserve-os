// End-to-end smoke test for phase-2 features against the running dev servers.
const base = 'http://127.0.0.1:4000';
const login = async (email) =>
  (await (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'demo-pass-1234' }) })).json()).token;

const owner = await login('owner@demo.genserve.test');
const tech = await login('tech@demo.genserve.test');
const OH = { authorization: `Bearer ${owner}`, 'content-type': 'application/json' };
const TH = { authorization: `Bearer ${tech}` };

// 1. Theme preference
const theme = await (await fetch(base + '/api/auth/theme', { method: 'PATCH', headers: OH, body: JSON.stringify({ theme: 'dark' }) })).json();
console.log('theme:', JSON.stringify(theme));

// 2. Checklist creation + versioning
const cl = await (await fetch(base + '/api/checklists', { method: 'POST', headers: OH, body: JSON.stringify({ name: 'Smoke test checklist', items: [{ label: 'Oil level', kind: 'pass_fail' }, { label: 'Hour meter (h)', kind: 'value' }] }) })).json();
console.log('checklist:', JSON.stringify(cl));
const v2 = await (await fetch(base + `/api/checklists/${cl.templateId}/versions`, { method: 'POST', headers: OH, body: JSON.stringify({ items: [{ label: 'Oil level', kind: 'pass_fail' }, { label: 'Hour meter (h)', kind: 'value' }, { label: 'Coolant', kind: 'pass_fail' }] }) })).json();
console.log('v2:', JSON.stringify(v2));

// 3. Photo upload (tiny PNG) as technician on an assigned job
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const jobs = await (await fetch(base + '/api/work-orders?mine=true', { headers: TH })).json();
const job = jobs.find((j) => !['completed', 'closed', 'cancelled'].includes(j.status));
const fd = new FormData();
fd.append('file', new Blob([png], { type: 'image/png' }), 'test.png');
const up = await (await fetch(base + `/api/work-orders/${job.id}/attachments`, { method: 'POST', headers: { authorization: `Bearer ${tech}` }, body: fd })).json();
console.log('upload:', JSON.stringify(up));

// 4. Serve it back, and mark for report
const got = await fetch(base + `/api/attachments/${up.id}`, { headers: TH });
console.log('serve photo:', got.status, got.headers.get('content-type'));
await fetch(base + `/api/attachments/${up.id}`, { method: 'PATCH', headers: OH, body: JSON.stringify({ shareInReport: true }) });

// 5. Tenant isolation: another business cannot read it
// (no second business exists; verify unauthed access is refused instead)
const noauth = await fetch(base + `/api/attachments/${up.id}`);
console.log('unauthed photo:', noauth.status);

// 6. Signature via sync push
const woFull = await (await fetch(base + `/api/work-orders/${job.id}`, { headers: TH })).json();
const sigOp = {
  id: 'smoke-sig-1', workOrderId: job.id, type: 'acknowledgement',
  payload: { acceptedBy: 'Folake A.', signatureDataUrl: 'data:image/png;base64,' + png.toString('base64') },
  clientTimestamp: new Date().toISOString(), baseVersion: woFull.workOrder.base_version,
};
const pushed = await (await fetch(base + '/api/sync/push', { method: 'POST', headers: { ...TH, 'content-type': 'application/json' }, body: JSON.stringify({ operations: [sigOp] }) })).json();
console.log('signature push:', JSON.stringify(pushed));
// Idempotency: retrying the same op must not duplicate it.
const retry = await (await fetch(base + '/api/sync/push', { method: 'POST', headers: { ...TH, 'content-type': 'application/json' }, body: JSON.stringify({ operations: [sigOp] }) })).json();
console.log('signature retry:', JSON.stringify(retry.alreadyApplied), 'conflicts:', JSON.stringify(retry.conflicts));

// 7. Revoke procedure: owner revokes tech2, their session dies
const users = await (await fetch(base + '/api/users', { headers: OH })).json();
const tech2 = users.find((u) => u.email === 'tech2@demo.genserve.test');
const t2token = await login('tech2@demo.genserve.test');
const revokeRes = await fetch(base + `/api/users/${tech2.id}/revoke`, { method: 'POST', headers: { ...OH, 'content-type': 'application/json' }, body: '{}' });
console.log('revoke call:', revokeRes.status, JSON.stringify(await revokeRes.json()));
const after = await fetch(base + '/api/auth/me', { headers: { authorization: `Bearer ${t2token}` } });
console.log('revoked user session after revoke:', after.status, '(expect 401)');
const usersAfter = await (await fetch(base + '/api/users', { headers: OH })).json();
console.log('team list shows is_active=0:', usersAfter.some((u) => u.id === tech2.id && u.is_active === 0));
// 8. Phase 3: quote/invoice status tracking, audit trail, CSV exports
const est = await (await fetch(base + '/api/estimates', { method: 'POST', headers: OH, body: JSON.stringify({ ref: 'EST-SMOKE-' + Date.now(), workOrderId: job.id, total: 450000 }) })).json();
console.log('estimate create:', JSON.stringify(est));
const estUpd = await fetch(base + `/api/estimates/${est.id}`, { method: 'PATCH', headers: OH, body: JSON.stringify({ status: 'sent' }) });
console.log('estimate -> sent:', estUpd.status);
const inv = await (await fetch(base + '/api/invoices', { method: 'POST', headers: OH, body: JSON.stringify({ ref: 'INV-SMOKE-' + Date.now(), workOrderId: job.id, total: 450000 }) })).json();
console.log('invoice create:', JSON.stringify(inv));
const invPaid = await fetch(base + `/api/invoices/${inv.id}`, { method: 'PATCH', headers: OH, body: JSON.stringify({ status: 'paid' }) });
console.log('invoice -> paid:', invPaid.status);
const invBad = await fetch(base + `/api/invoices/${inv.id}`, { method: 'PATCH', headers: OH, body: JSON.stringify({ status: 'nonsense' }) });
console.log('invoice bad status:', invBad.status, '(expect 400)');
const auditList = await (await fetch(base + '/api/audit?limit=5', { headers: OH })).json();
console.log('audit trail newest:', auditList.map((a) => a.action).join(', '));
const auditDenied = await fetch(base + '/api/audit', { headers: { authorization: `Bearer ${tech}` } });
console.log('technician audit access:', auditDenied.status, '(expect 403)');
for (const name of ['assets', 'work-orders', 'customers', 'agreements']) {
  const res = await fetch(base + `/api/export/${name}`, { headers: OH });
  const text = await res.text();
  console.log(`export ${name}:`, res.status, res.headers.get('content-type'), '| header:', text.split('\r\n')[0]?.slice(0, 60));
}
const exportDenied = await fetch(base + '/api/export/assets', { headers: { authorization: `Bearer ${t2token}` } });
console.log('revoked user export:', exportDenied.status, '(expect 401)');
