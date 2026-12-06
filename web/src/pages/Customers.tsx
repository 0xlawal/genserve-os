import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { EmptyState, ErrorNote, Field, Spinner } from '../ui';

interface Customer {
  id: string; name: string; contact_name: string | null; phone: string | null; email: string | null;
  site_count: number; asset_count: number;
}
interface Site { id: string; customer_id: string; name: string; address: string | null; contact_phone: string | null; asset_count: number }

export default function CustomersPage() {
  const [customers, setCustomers] = useState<Customer[] | null>(null);
  const [sites, setSites] = useState<Site[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: '', contactName: '', phone: '', siteName: '', siteAddress: '' });

  const load = () => {
    setError(null);
    Promise.all([api<Customer[]>('/api/customers'), api<Site[]>('/api/sites')])
      .then(([c, s]) => { setCustomers(c); setSites(s); })
      .catch((e) => setError(e.message));
  };
  useEffect(load, []);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const c = await api<{ id: string }>('/api/customers', { body: { name: form.name, contactName: form.contactName || undefined, phone: form.phone || undefined } });
      await api('/api/sites', { body: { customerId: c.id, name: form.siteName, address: form.siteAddress || undefined } });
      setShowForm(false);
      setForm({ name: '', contactName: '', phone: '', siteName: '', siteAddress: '' });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold">Customers</h1>
        <button className="btn btn-primary" onClick={() => setShowForm(!showForm)}>Add customer</button>
      </div>

      {error && <ErrorNote message={error} onRetry={load} />}
      {!customers && !error && <Spinner />}

      {showForm && (
        <form onSubmit={add} className="card space-y-4 p-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Customer name"><input className="input" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label="Contact person"><input className="input" value={form.contactName} onChange={(e) => setForm({ ...form, contactName: e.target.value })} /></Field>
            <Field label="Phone"><input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+234…" /></Field>
            <Field label="First site name"><input className="input" required value={form.siteName} onChange={(e) => setForm({ ...form, siteName: e.target.value })} placeholder="e.g. Ikeja Plant" /></Field>
            <Field label="Site address"><input className="input" value={form.siteAddress} onChange={(e) => setForm({ ...form, siteAddress: e.target.value })} /></Field>
          </div>
          <div className="flex gap-2">
            <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save customer'}</button>
            <button type="button" className="btn btn-outline" onClick={() => setShowForm(false)}>Cancel</button>
          </div>
        </form>
      )}

      {customers?.length === 0 && !showForm && (
        <EmptyState
          title="No customers yet"
          hint="Import your client list with the CSV import (name, contact, phone, site), or add one here by hand."
        />
      )}

      <div className="card divide-y divide-[var(--color-line)]">
        {customers?.map((c) => (
          <div key={c.id}>
            <button
              className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-[#fafaf7]"
              onClick={() => setExpanded(expanded === c.id ? null : c.id)}
            >
              <span className="flex-1 font-semibold">{c.name}</span>
              <span className="text-sm text-[var(--color-ink-soft)]">{c.contact_name ?? ''}{c.phone ? ` · ${c.phone}` : ''}</span>
              <span className="chip">{c.site_count} sites</span>
              <span className="chip">{c.asset_count} generators</span>
            </button>
            {expanded === c.id && (
              <div className="bg-[#fafaf7] px-6 py-3">
                <ul className="space-y-1 text-sm">
                  {sites.filter((s) => s.customer_id === c.id).map((s) => (
                    <li key={s.id} className="flex flex-wrap gap-2">
                      <span className="font-medium">{s.name}</span>
                      <span className="text-[var(--color-ink-soft)]">{s.address ?? ''}{s.contact_phone ? ` · ${s.contact_phone}` : ''} · {s.asset_count} generators</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}