import { useEffect, useState } from 'react';
import { api } from '../api';
import { EmptyState, ErrorNote, Field, Spinner, formatDate } from '../ui';

// Status tracking only — GenServe OS never holds or moves money. Totals and
// balances are recorded by the office; the app tracks lifecycle status.

interface Estimate {
  id: string; ref: string; work_order_id: string | null; status: string;
  total: number | null; valid_until: string | null; follow_up_date: string | null;
  customer_name: string | null; job_ref: string | null;
}
interface Invoice {
  id: string; ref: string; work_order_id: string | null; status: string;
  total: number | null; balance: number | null; follow_up_date: string | null;
  customer_name: string | null; job_ref: string | null;
}

const ESTIMATE_STATUSES = ['draft', 'sent', 'approved', 'declined', 'expired'];
const INVOICE_STATUSES = ['draft', 'sent', 'partly_paid', 'paid', 'overdue', 'voided'];

const money = (n: number | null) => (n === null ? '—' : `₦${n.toLocaleString('en-NG')}`);

export default function MoneyPage() {
  const [tab, setTab] = useState<'estimates' | 'invoices'>('estimates');
  const [estimates, setEstimates] = useState<Estimate[] | null>(null);
  const [invoices, setInvoices] = useState<Invoice[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [form, setForm] = useState(false);
  const [fRef, setFRef] = useState('');
  const [fTotal, setFTotal] = useState('');
  const [fFollowUp, setFFollowUp] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    Promise.all([
      api<Estimate[]>('/api/estimates').catch((e) => { throw e; }),
      api<Invoice[]>('/api/invoices'),
    ])
      .then(([e, i]) => live && (setEstimates(e), setInvoices(i)))
      .catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [reload]);

  if (error) return <ErrorNote message={error} onRetry={() => { setError(null); setReload(reload + 1); }} />;

  const setStatus = async (kind: 'estimates' | 'invoices', id: string, status: string) => {
    await api(`/api/${kind}/${id}`, { method: 'PATCH', body: { status } });
    setReload(reload + 1);
  };

  const create = async () => {
    if (!fRef.trim()) return;
    setSaving(true);
    try {
      const body = { ref: fRef.trim(), total: fTotal ? Number(fTotal) : undefined, followUpDate: fFollowUp || undefined };
      await api(tab === 'estimates' ? '/api/estimates' : '/api/invoices', { body });
      setForm(false); setFRef(''); setFTotal(''); setFFollowUp('');
      setReload(reload + 1);
    } finally { setSaving(false); }
  };

  const list = tab === 'estimates' ? estimates : invoices;
  const statuses = tab === 'estimates' ? ESTIMATE_STATUSES : INVOICE_STATUSES;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Quotes &amp; invoices</h1>
          <p className="text-sm text-[var(--color-ink-soft)]">Status tracking only — GenServe OS never holds or moves money.</p>
        </div>
        <div className="flex gap-2">
          <div className="flex gap-1" role="group" aria-label="Type">
            <button className={`btn ${tab === 'estimates' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setTab('estimates')}>Quotes</button>
            <button className={`btn ${tab === 'invoices' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setTab('invoices')}>Invoices</button>
          </div>
          <button className="btn btn-primary" onClick={() => setForm(!form)}>{form ? 'Cancel' : `New ${tab === 'estimates' ? 'quote' : 'invoice'}`}</button>
        </div>
      </div>

      {form && (
        <div className="card space-y-3 p-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Reference">
              <input className="input" value={fRef} onChange={(e) => setFRef(e.target.value)} placeholder={tab === 'estimates' ? 'EST-1002' : 'INV-2002'} />
            </Field>
            <Field label={tab === 'estimates' ? 'Total (₦)' : 'Total (₦)'}>
              <input className="input" type="number" min="0" value={fTotal} onChange={(e) => setFTotal(e.target.value)} placeholder="450000" />
            </Field>
            <Field label="Follow-up date">
              <input className="input" type="date" value={fFollowUp} onChange={(e) => setFFollowUp(e.target.value)} />
            </Field>
          </div>
          <button className="btn btn-primary" disabled={saving || !fRef.trim()} onClick={create}>
            {saving ? 'Saving…' : 'Save draft'}
          </button>
        </div>
      )}

      {!list && <Spinner />}
      {list?.length === 0 && (
        <EmptyState
          title={tab === 'estimates' ? 'No quotes yet' : 'No invoices yet'}
          hint={tab === 'estimates' ? 'Record a quote when you send one to a customer, then track its status here.' : 'Record an invoice when you send one, then track payment status here.'}
        />
      )}

      <div className="card divide-y divide-[var(--color-line)]">
        {list?.map((row) => {
          const r = row as Estimate & Invoice;
          return (
            <div key={row.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{r.ref}</p>
                <p className="text-sm text-[var(--color-ink-soft)]">
                  {[r.customer_name, r.job_ref ? `job ${r.job_ref}` : null, money(r.total), r.balance !== undefined && r.balance !== null && r.status !== 'paid' ? `balance ${money(r.balance)}` : null]
                    .filter(Boolean).join(' · ')}
                  {r.follow_up_date ? ` · follow up ${formatDate(r.follow_up_date)}` : ''}
                </p>
              </div>
              <label className="sr-only" htmlFor={`status-${row.id}`}>Status for {r.ref}</label>
              <select
                id={`status-${row.id}`}
                className="input !w-auto"
                value={r.status}
                onChange={(e) => setStatus(tab === 'estimates' ? 'estimates' : 'invoices', row.id, e.target.value)}
              >
                {statuses.map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
              </select>
            </div>
          );
        })}
      </div>
    </div>
  );
}