import { useState, type ChangeEvent } from 'react';
import { api } from '../api';
import { ErrorNote, Field } from '../ui';

interface PreviewRow { rowNumber: number; data: Record<string, string>; problems: string[]; duplicate: boolean }
interface Preview {
  kind: string; header: string[]; rows: PreviewRow[];
  summary: { total: number; ok: number; withProblems: number; duplicates: number };
}
interface Result { importId: string; imported: number; skipped: number; failed: number; errors: { rowNumber: number; message: string }[] }

export default function ImportPage() {
  const [kind, setKind] = useState<'customers' | 'assets'>('customers');
  const [fileName, setFileName] = useState('');
  const [csv, setCsv] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [createMissingSites, setCreateMissingSites] = useState(false);

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setFileName(f.name);
    setResult(null);
    setPreview(null);
    setCsv(await f.text());
  };

  const doPreview = async () => {
    setBusy(true); setError(null);
    try {
      setPreview(await api<Preview>('/api/import/preview', { body: { kind, csv } }));
    } catch (e) { setError(e instanceof Error ? e.message : 'Preview failed.'); }
    finally { setBusy(false); }
  };

  const doCommit = async () => {
    setBusy(true); setError(null);
    try {
      setResult(await api<Result>('/api/import/commit', { body: { kind, csv, fileName, createMissingSites, skipDuplicates: true } }));
      setPreview(null);
    } catch (e) { setError(e instanceof Error ? e.message : 'Import failed.'); }
    finally { setBusy(false); }
  };

  const hasBlockers = preview ? preview.rows.some((r) => r.problems.length > 0) : false;

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <h1 className="text-xl font-bold">Guided CSV import</h1>
        <p className="text-sm text-[var(--color-ink-soft)]">
          Preview every row first. Duplicates and problems are highlighted before anything goes live; the file name, date and
          your user are recorded so the data source stays traceable.
        </p>
      </div>

      {error && <ErrorNote message={error} />}
      {result && (
        <div className="card border-l-4 !border-l-[var(--color-brand)] p-4" role="status">
          <p className="font-semibold text-[var(--color-brand-dark)]">Import finished</p>
          <p className="mt-1 text-sm">
            {result.imported} records imported · {result.skipped} duplicates skipped · {result.failed} failed.
          </p>
          {result.errors.length > 0 && (
            <ul className="mt-2 text-sm text-[var(--color-danger)]">
              {result.errors.slice(0, 10).map((e, i) => <li key={i}>Row {e.rowNumber}: {e.message}</li>)}
            </ul>
          )}
        </div>
      )}

      <div className="card space-y-4 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="What is in this file?">
            <select className="select" value={kind} onChange={(e) => { setKind(e.target.value as 'customers' | 'assets'); setPreview(null); }}>
              <option value="customers">Customers (+ their first site)</option>
              <option value="assets">Generator assets</option>
            </select>
          </Field>
          <Field label="CSV file">
            <input type="file" accept=".csv,text/csv" className="input !min-h-11 py-2 file:mr-3 file:rounded file:border-0 file:bg-[var(--color-brand-soft)] file:px-3 file:py-1 file:text-sm file:font-semibold file:text-[var(--color-brand-dark)]" onChange={onFile} />
          </Field>
        </div>
        <p className="text-xs text-[var(--color-ink-soft)]">
          {kind === 'customers'
            ? 'Expected columns: name, contact_name, phone, email, site_name, address'
            : 'Expected columns: customer_name, site_name, label, manufacturer, model, serial_number, rated_capacity_kva, installed_on, current_meter_reading'}
        </p>
        <button className="btn btn-outline" disabled={!csv || busy} onClick={doPreview}>
          {busy ? 'Checking…' : 'Preview rows'}
        </button>
      </div>

      {preview && (
        <div className="card overflow-x-auto">
          <div className="flex flex-wrap items-center gap-3 border-b border-[var(--color-line)] px-4 py-3 text-sm">
            <span className="font-semibold">{preview.summary.total} rows</span>
            <span className="chip chip-ok">{preview.summary.ok} ready</span>
            {preview.summary.withProblems > 0 && <span className="chip chip-bad">{preview.summary.withProblems} with problems</span>}
            {preview.summary.duplicates > 0 && <span className="chip chip-warn">{preview.summary.duplicates} duplicates</span>}
          </div>
          <table className="data">
            <thead><tr><th>Row</th><th>Data</th><th>Issues</th></tr></thead>
            <tbody>
              {preview.rows.map((r) => (
                <tr key={r.rowNumber} className={r.problems.length > 0 ? 'bg-[var(--color-danger-soft)]' : r.duplicate ? 'bg-[var(--color-urgent-soft)]' : ''}>
                  <td className="mono">{r.rowNumber}</td>
                  <td className="text-sm">{Object.entries(r.data).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join(' · ')}</td>
                  <td className="text-sm">
                    {r.duplicate && <span className="font-semibold text-[var(--color-urgent)]">Duplicate — will be skipped. </span>}
                    {r.problems.map((p, i) => <span key={i} className="text-[var(--color-danger)]">{p} </span>)}
                    {!r.duplicate && r.problems.length === 0 && <span className="text-[var(--color-brand-dark)]">OK</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex flex-wrap items-center gap-3 px-4 py-3">
            {kind === 'assets' && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={createMissingSites} onChange={(e) => setCreateMissingSites(e.target.checked)} />
                Create sites/customers that are not in the register yet
              </label>
            )}
            <button className="btn btn-primary ml-auto" disabled={busy || (hasBlockers && !(kind === 'assets' && createMissingSites))} onClick={doCommit}>
              {busy ? 'Importing…' : 'Import clean rows'}
            </button>
          </div>
          {hasBlockers && !(kind === 'assets' && createMissingSites) && (
            <p className="px-4 pb-3 text-xs text-[var(--color-ink-soft)]">
              Rows with problems will be reported as failed. Fix them in the file, or enable site creation for unknown sites.
            </p>
          )}
        </div>
      )}
    </div>
  );
}