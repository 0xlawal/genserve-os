import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { ErrorNote, Field } from '../ui';

interface Customer { id: string; name: string }
interface Site { id: string; customer_id: string; name: string }
interface Asset { id: string; site_id: string; label: string; agreement_name: string | null }
interface Tech { id: string; name: string }
interface Checklist { id: string; name: string; version: number }

export default function NewJobPage() {
  const navigate = useNavigate();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [sites, setSites] = useState<Site[]>([]);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [techs, setTechs] = useState<Tech[]>([]);
  const [checklists, setChecklists] = useState<Checklist[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [form, setForm] = useState({
    kind: 'maintenance', customerId: '', siteId: '', technicianId: '',
    scheduledDate: new Date().toISOString().slice(0, 10), scheduledTime: '',
    priority: 'normal', accessInstructions: '', agreedScope: '',
    checklistVersionId: '', dueDate: '',
  });
  const [assetIds, setAssetIds] = useState<string[]>([]);

  useEffect(() => {
    Promise.all([
      api<Customer[]>('/api/customers'),
      api<Site[]>('/api/sites'),
      api<Asset[]>('/api/assets'),
      api<Tech[]>('/api/technicians').catch(() => []),
      api<Checklist[]>('/api/checklists').catch(() => []),
    ])
      .then(([c, s, a, t, cl]) => { setCustomers(c); setSites(s); setAssets(a); setTechs(t); setChecklists(cl); })
      .catch((e) => setError(e.message));
  }, []);

  const siteAssets = assets.filter((a) => a.site_id === form.siteId);
  const siteCustomers = sites.filter((s) => s.customer_id === form.customerId);

  const toggleAsset = (id: string) =>
    setAssetIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (assetIds.length === 0) { setError('Link at least one generator to this job.'); return; }
    setBusy(true);
    try {
      const res = await api<{ id: string }>('/api/work-orders', {
        body: {
          ...form,
          scheduledTime: form.scheduledTime || undefined,
          dueDate: form.dueDate || undefined,
          checklistVersionId: form.checklistVersionId || undefined,
          assetIds,
        },
      });
      navigate(`/jobs/${res.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the job.');
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="text-xl font-bold">Create a job</h1>
      {error && <ErrorNote message={error} />}
      <form onSubmit={submit} className="card space-y-4 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Job type">
            <select className="select" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
              <option value="maintenance">Planned maintenance</option>
              <option value="breakdown">Breakdown callout</option>
              <option value="inspection">Inspection</option>
              <option value="installation">Installation / commissioning</option>
              <option value="followup">Follow-up visit</option>
            </select>
          </Field>
          <Field label="Priority">
            <select className="select" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
              <option value="normal">Normal</option>
              <option value="urgent">Urgent</option>
            </select>
          </Field>
          <Field label="Customer">
            <select className="select" value={form.customerId} required onChange={(e) => setForm({ ...form, customerId: e.target.value, siteId: '' })}>
              <option value="">Select customer…</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label="Site">
            <select className="select" value={form.siteId} required disabled={!form.customerId} onChange={(e) => { setForm({ ...form, siteId: e.target.value }); setAssetIds([]); }}>
              <option value="">Select site…</option>
              {siteCustomers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
          <Field label="Date">
            <input type="date" className="input" value={form.scheduledDate} onChange={(e) => setForm({ ...form, scheduledDate: e.target.value })} />
          </Field>
          <Field label="Time (optional)">
            <input type="time" className="input" value={form.scheduledTime} onChange={(e) => setForm({ ...form, scheduledTime: e.target.value })} />
          </Field>
        </div>

        <Field label={`Generators on this job${form.siteId ? '' : ' (choose a site first)'}`}>
          {form.siteId && siteAssets.length === 0 && (
            <p className="text-sm text-[var(--color-urgent)]">No assets registered at this site yet — add them from the Assets page first.</p>
          )}
          <div className="space-y-1">
            {siteAssets.map((a) => (
              <label key={a.id} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-[var(--color-line)] px-3 py-2 text-sm">
                <input type="checkbox" checked={assetIds.includes(a.id)} onChange={() => toggleAsset(a.id)} />
                <span className="font-medium">{a.label}</span>
                {a.agreement_name && <span className="text-xs text-[var(--color-ink-soft)]">· {a.agreement_name}</span>}
              </label>
            ))}
          </div>
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Technician (optional now)">
            <select className="select" value={form.technicianId} onChange={(e) => setForm({ ...form, technicianId: e.target.value })}>
              <option value="">Assign later</option>
              {techs.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </Field>
          <Field label="Checklist (optional)">
            <select className="select" value={form.checklistVersionId} onChange={(e) => setForm({ ...form, checklistVersionId: e.target.value })}>
              <option value="">No checklist</option>
              {checklists.map((c) => <option key={c.id} value={c.id}>{c.name} (v{c.version})</option>)}
            </select>
          </Field>
        </div>

        <Field label="Access instructions">
          <input className="input" value={form.accessInstructions} onChange={(e) => setForm({ ...form, accessInstructions: e.target.value })} placeholder="Gate code, escort, who to ask for…" />
        </Field>
        <Field label="Agreed scope">
          <input className="input" value={form.agreedScope} onChange={(e) => setForm({ ...form, agreedScope: e.target.value })} placeholder="What was agreed with the customer" />
        </Field>

        <div className="flex gap-2">
          <button className="btn btn-primary" disabled={busy}>
            {busy ? 'Creating…' : 'Create job'}
          </button>
          <button type="button" className="btn btn-outline" onClick={() => navigate(-1)}>Back</button>
        </div>
      </form>
    </div>
  );
}