import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { ErrorNote, Field, Spinner, formatDateTime } from '../ui';

interface Member {
  id: string; name: string; email: string; phone: string | null;
  role: string; is_active: number; theme: string; last_sync_at: string | null;
}

export default function TeamPage() {
  const [members, setMembers] = useState<Member[] | null>(null);

  const load = () => api<Member[]>('/api/users').then(setMembers).catch(() => undefined);
  useEffect(() => { load(); }, []);

  const revoke = async (m: Member) => {
    if (!window.confirm(`Revoke access for ${m.name}? Their sessions end immediately and they can no longer sign in. Unsynced jobs on their phone are lost — this is the lost-phone procedure.`)) return;
    await api(`/api/users/${m.id}/revoke`, { method: 'POST', body: {} }).catch(() => undefined);
    load();
  };
  const [form, setForm] = useState({ name: '', email: '', role: 'technician', phone: '', password: '' });
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null); setMsg(null);
    try {
      await api('/api/users', { body: form });
      setMsg(`${form.name} added as ${form.role}. Share their sign-in details privately — this password is not stored in a readable form.`);
      setForm({ name: '', email: '', role: 'technician', phone: '', password: '' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add the team member.');
    } finally { setBusy(false); }
  };

  return (
    <div className="mx-auto max-w-lg space-y-4">
      <section className="card p-5">
        <h2 className="font-semibold">Team</h2>
        {!members ? <Spinner /> : (
          <ul className="mt-3 space-y-2">
            {members.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-2 rounded-md border border-[var(--color-line)] px-3 py-2 text-sm">
                <span className="font-medium">{m.name}</span>
                <span className="text-[var(--color-ink-soft)]">{m.role}</span>
                <span className="text-xs text-[var(--color-ink-soft)]">
                  {m.role === 'technician'
                    ? m.last_sync_at ? `last sync ${formatDateTime(m.last_sync_at)}` : 'never synced'
                    : ''}
                </span>
                {!m.is_active && <span className="chip chip-bad">Access revoked</span>}
                {m.is_active === 1 && (
                  <button className="btn btn-outline ml-auto !min-h-0 !px-3 !py-1 text-xs !text-[var(--color-danger)]" onClick={() => revoke(m)}>
                    Revoke access
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      <div>
        <h1 className="text-xl font-bold">Add a team member</h1>
        <p className="text-sm text-[var(--color-ink-soft)]">
          Roles are checked by the server on every action, not hidden in the interface.
        </p>
      </div>
      {error && <ErrorNote message={error} />}
      {msg && <div className="card border-l-4 !border-l-[var(--color-brand)] p-4 text-sm" role="status">{msg}</div>}
      <form onSubmit={submit} className="card space-y-4 p-5">
        <Field label="Full name"><input className="input" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label="Email"><input className="input" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
        <Field label="Phone (optional)"><input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
        <Field label="Role">
          <select className="select" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
            <option value="technician">Technician</option>
            <option value="dispatcher">Dispatcher</option>
            <option value="owner">Owner</option>
            <option value="client">Client contact (read-only)</option>
          </select>
        </Field>
        <Field label="Initial password (min 8 characters)">
          <input className="input" type="password" minLength={8} required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        </Field>
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Adding…' : 'Add team member'}</button>
      </form>
    </div>
  );
}