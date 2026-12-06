import { useEffect, useState } from 'react';
import { api } from '../api';
import { ErrorNote, Field, Spinner } from '../ui';

interface Item { key?: string; label: string; kind: 'pass_fail' | 'value' | 'note' }
interface ChecklistRow { template_id: string; name: string; id: string; version: number; items_json: string }

export default function ChecklistsPage() {
  const [lists, setLists] = useState<ChecklistRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<Item[]>([
    { label: 'Engine oil level and condition', kind: 'pass_fail' },
    { label: 'Hour meter at completion (h)', kind: 'value' },
  ]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null); // template_id being re-versioned

  const load = () => {
    setError(null);
    api<ChecklistRow[]>('/api/checklists').then(setLists).catch((e) => setError(e.message));
  };
  useEffect(load, []);

  const create = async () => {
    setBusy(true); setMsg(null); setError(null);
    try {
      await api('/api/checklists', { body: { name, items } });
      setMsg(`Checklist "${name}" created (v1).`);
      setName(''); setItems([{ label: '', kind: 'pass_fail' }]);
      load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save.'); }
    finally { setBusy(false); }
  };

  const saveVersion = async (templateId: string) => {
    setBusy(true); setMsg(null); setError(null);
    try {
      const res = await api<{ version: number }>(`/api/checklists/${templateId}/versions`, { body: { items } });
      setMsg(`New version v${res.version} saved. Existing jobs keep their old version; new jobs use v${res.version}.`);
      setEditing(null);
      load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save.'); }
    finally { setBusy(false); }
  };

  const startEdit = (row: ChecklistRow) => {
    setEditing(row.template_id);
    setItems(JSON.parse(row.items_json) as Item[]);
  };

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div>
        <h1 className="text-xl font-bold">Inspection checklists</h1>
        <p className="text-sm text-[var(--color-ink-soft)]">
          Configure items from your equipment manuals and contracts. The software does not prescribe manufacturer intervals —
          versions are frozen per job so a completed report never changes after the fact.
        </p>
      </div>
      {error && <ErrorNote message={error} />}
      {msg && <div className="card border-l-4 !border-l-[var(--color-brand)] p-4 text-sm" role="status">{msg}</div>}
      {!lists && <Spinner />}

      {lists?.map((row) => (
        <div key={row.template_id} className="card p-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{row.name}</span>
            <span className="chip">v{row.version}</span>
            <button className="btn btn-outline ml-auto !min-h-0 !px-3 !py-1.5 text-xs" onClick={() => startEdit(row)}>
              Edit (creates new version)
            </button>
          </div>
          <ul className="mt-2 text-sm text-[var(--color-ink-soft)]">
            {(JSON.parse(row.items_json) as Item[]).map((it, i) => (
              <li key={i}>{it.label} — <span className="capitalize">{it.kind.replace('_', ' ')}</span></li>
            ))}
          </ul>
        </div>
      ))}

      <div className="card space-y-3 p-5">
        <h2 className="font-semibold">{editing ? 'New version' : 'New checklist'}</h2>
        {!editing && (
          <Field label="Checklist name">
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Quarterly PM — diesel genset" />
          </Field>
        )}
        {items.map((it, i) => (
          <div key={i} className="flex gap-2">
            <input
              className="input flex-1"
              placeholder="Item label"
              value={it.label}
              onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
            />
            <select
              className="select !w-36"
              value={it.kind}
              onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, kind: e.target.value as Item['kind'] } : x)))}
            >
              <option value="pass_fail">Pass / attention</option>
              <option value="value">Numeric value</option>
              <option value="note">Free note</option>
            </select>
            <button className="btn btn-outline" onClick={() => setItems(items.filter((_, j) => j !== i))} aria-label={`Remove item ${i + 1}`}>
              Remove
            </button>
          </div>
        ))}
        <button className="btn btn-outline" onClick={() => setItems([...items, { label: '', kind: 'pass_fail' }])}>
          Add item
        </button>
        <button
          className="btn btn-primary"
          disabled={busy || !items.some((i) => i.label.trim()) || (!editing && !name.trim())}
          onClick={() => (editing ? saveVersion(editing) : create())}
        >
          {busy ? 'Saving…' : editing ? 'Save new version' : 'Create checklist'}
        </button>
      </div>
    </div>
  );
}