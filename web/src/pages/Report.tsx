import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { api, apiUrl, waShareUrl } from '../api';
import { ErrorNote, Spinner, formatDate } from '../ui';

interface ChecklistItem { key: string; label: string; kind: string }
interface ReportData {
  business: { name: string; is_demo: number };
  workOrder: { id: string; ref: string; kind: string; scheduled_date: string | null; agreed_scope: string | null; due_date: string | null; customer_name: string; site_name: string; address: string | null; technician_name: string | null };
  assets: { label: string; manufacturer: string | null; model: string | null; serial_number: string | null; rated_capacity_kva: number | null }[];
  readings: { label: string; value: string; recorded_at: string }[];
  findings: { body: string; recommendation: string | null }[];
  checklist: { version: number; items: ChecklistItem[] } | null;
  results: { item_key: string; result_json: string }[];
  parts: { name: string; quantity: number }[];
  attachmentIds: string[];
  acknowledgement: { accepted_by_name: string; method: string; accepted_at: string } | null;
  sharedCount: number;
}

export default function ReportPage() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<ReportData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<ReportData>(`/api/work-orders/${id}/report`)
      .then(setData)
      .catch((e) => setError(e.message));
  }, [id]);

  if (error) return <ErrorNote message={error} />;
  if (!data) return <Spinner />;
  const wo = data.workOrder;
  const resultsByKey = new Map(data.results.map((r) => [r.item_key, JSON.parse(r.result_json) as Record<string, unknown>]));

  const shareText = `Service report ${wo.ref} — ${wo.customer_name}, ${wo.site_name}. Open in GenServe OS to view or print.`;

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex flex-wrap items-center gap-2 no-print">
        <Link to={`/jobs/${id}`} className="btn btn-outline">Back to job</Link>
        <button className="btn btn-outline" onClick={() => window.print()}>Print / save as PDF</button>
        <a
          className="btn btn-primary"
          href={waShareUrl(shareText)}
          target="_blank"
          rel="noreferrer"
          onClick={() => api(`/api/work-orders/${id}/report/shared`, { body: { channel: 'whatsapp' } }).catch(() => undefined)}
        >
          Share via WhatsApp
        </a>
        <a
          className="btn btn-outline"
          href={`mailto:?subject=${encodeURIComponent(`Service report ${wo.ref} — ${wo.customer_name}`)}&body=${encodeURIComponent(shareText)}`}
          onClick={() => api(`/api/work-orders/${id}/report/shared`, { body: { channel: 'email' } }).catch(() => undefined)}
        >
          Email
        </a>
        {data.sharedCount > 0 && <span className="text-xs text-[var(--color-ink-soft)]">Shared {data.sharedCount} time{data.sharedCount > 1 ? 's' : ''}</span>}
      </div>

      <article className="card p-8" id="service-report">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-[var(--color-brand)] pb-4">
          <div>
            <h1 className="text-xl font-bold text-[var(--color-brand)]">{data.business.name}</h1>
            <p className="text-sm text-[var(--color-ink-soft)]">Service report</p>
          </div>
          <div className="text-right text-sm">
            <p className="mono font-semibold">{wo.ref}</p>
            <p className="text-[var(--color-ink-soft)]">{formatDate(wo.scheduled_date)}</p>
          </div>
        </header>

        <section className="mt-5 grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <h2 className="label">Customer</h2>
            <p className="font-semibold">{wo.customer_name}</p>
            <p>{wo.site_name}{wo.address ? ` — ${wo.address}` : ''}</p>
          </div>
          <div>
            <h2 className="label">Technician</h2>
            <p className="font-semibold">{wo.technician_name ?? '—'}</p>
            <p className="capitalize text-[var(--color-ink-soft)]">{wo.kind} visit</p>
          </div>
        </section>

        <section className="mt-5">
          <h2 className="label">Equipment serviced</h2>
          <ul className="text-sm">
            {data.assets.map((a, i) => (
              <li key={i}>
                <span className="font-semibold">{a.label}</span>
                {' '}{[a.manufacturer, a.model].filter(Boolean).join(' ')}
                {a.serial_number ? ` · S/N ${a.serial_number}` : ''}
                {a.rated_capacity_kva ? ` · ${a.rated_capacity_kva} kVA` : ''}
              </li>
            ))}
          </ul>
        </section>

        {data.readings.length > 0 && (
          <section className="mt-5">
            <h2 className="label">Readings</h2>
            <table className="data">
              <tbody>
                {data.readings.map((r, i) => (
                  <tr key={i}><td>{r.label}</td><td className="mono font-semibold">{r.value}</td></tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {data.checklist && (
          <section className="mt-5">
            <h2 className="label">Inspection checklist (v{data.checklist.version})</h2>
            <table className="data">
              <tbody>
                {data.checklist.items.map((item) => {
                  const r = resultsByKey.get(item.key);
                  const value = r ? ('pass' in r ? (r.pass ? 'Pass' : 'Needs attention') : 'value' in r ? String(r.value) : 'note' in r ? String(r.note) : '—') : 'Not recorded';
                  return <tr key={item.key}><td>{item.label}</td><td className={value === 'Needs attention' ? 'font-semibold text-[var(--color-urgent)]' : ''}>{value}</td></tr>;
                })}
              </tbody>
            </table>
          </section>
        )}

        {data.findings.length > 0 && (
          <section className="mt-5">
            <h2 className="label">Findings and recommendations</h2>
            <ul className="space-y-2 text-sm">
              {data.findings.map((f, i) => (
                <li key={i}>
                  <p>{f.body}</p>
                  {f.recommendation && <p className="text-[var(--color-ink-soft)]">Recommendation: {f.recommendation}</p>}
                </li>
              ))}
            </ul>
          </section>
        )}

        {data.parts.length > 0 && (
          <section className="mt-5">
            <h2 className="label">Parts used</h2>
            <ul className="text-sm">{data.parts.map((p, i) => <li key={i}>{p.quantity} × {p.name}</li>)}</ul>
            <p className="mt-1 text-xs text-[var(--color-ink-soft)]">Part prices are internal and not shown on customer reports.</p>
          </section>
        )}

        {data.attachmentIds.length > 0 && (
          <section className="mt-5">
            <h2 className="label">Photos</h2>
            <div className="grid grid-cols-3 gap-2">
              {data.attachmentIds.map((aid) => (
                <img key={aid} src={apiUrl(`/api/attachments/${aid}`)} alt="Service photo" className="aspect-square w-full rounded-md object-cover" loading="lazy" />
              ))}
            </div>
          </section>
        )}

        {wo.agreed_scope && (
          <section className="mt-5">
            <h2 className="label">Agreed scope</h2>
            <p className="text-sm">{wo.agreed_scope}</p>
          </section>
        )}

        {wo.due_date && (
          <section className="mt-5 rounded-md bg-[var(--color-brand-soft)] px-4 py-3 text-sm">
            <strong>Next recommended visit:</strong> {formatDate(wo.due_date)}
          </section>
        )}

        <footer className="mt-6 border-t border-[var(--color-line)] pt-4 text-sm">
          {data.acknowledgement ? (
            <p>
              Accepted by <strong>{data.acknowledgement.accepted_by_name}</strong> ({data.acknowledgement.method} acknowledgement)
              on {formatDate(data.acknowledgement.accepted_at)}.
            </p>
          ) : (
            <p className="font-semibold text-[var(--color-urgent)]">Customer acknowledgement pending.</p>
          )}
          <p className="mt-2 text-xs text-[var(--color-ink-soft)]">
            This report records the service performed. It is not a manufacturer certification and does not replace the
            equipment manual. {data.business.is_demo === 1 ? 'DEMO DATA — fictional records.' : ''}
          </p>
        </footer>
      </article>
    </div>
  );
}