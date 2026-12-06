import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { ErrorNote, Spinner, formatDate, formatDateTime } from '../ui';

interface AssetDetail {
  asset: Record<string, unknown> & {
    id: string; label: string; manufacturer: string | null; model: string | null; serial_number: string | null;
    rated_capacity_kva: number | null; current_meter_reading: number | null; installed_on: string | null;
    site_name: string; customer_name: string; address: string | null; access_notes: string | null;
    customer_phone: string | null;
  };
  history: { id: string; ref: string; kind: string; status: string; last_event_at: string }[];
  readings: { id: string; kind: string; label: string; value: string; recorded_at: string; ref: string }[];
}

export default function AssetDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<AssetDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    api<AssetDetail>(`/api/assets/${id}`)
      .then((d) => live && setData(d))
      .catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [id, reload]);

  if (error) return <ErrorNote message={error} onRetry={() => { setError(null); setReload(reload + 1); }} />;
  if (!data) return <Spinner />;
  const a = data.asset;

  return (
    <div className="space-y-4">
      <div className="card p-5">
        <p className="text-sm text-[var(--color-ink-soft)]">
          <Link to="/assets" className="text-[var(--color-brand)]">Generator register</Link> · {a.customer_name} · {a.site_name}
        </p>
        <h1 className="mt-1 text-xl font-bold">{a.label}</h1>
        <dl className="mt-3 grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div><dt className="label !mb-0">Manufacturer / model</dt><dd>{[a.manufacturer, a.model].filter(Boolean).join(' ') || 'Unknown'}</dd></div>
          <div><dt className="label !mb-0">Serial number</dt><dd className="mono">{a.serial_number || 'Unknown'}</dd></div>
          <div><dt className="label !mb-0">Rated capacity</dt><dd>{a.rated_capacity_kva ? `${a.rated_capacity_kva} kVA` : 'Unknown'}</dd></div>
          <div><dt className="label !mb-0">Installed</dt><dd>{a.installed_on ? formatDate(a.installed_on) : 'Unknown'}</dd></div>
          <div><dt className="label !mb-0">Current meter reading</dt><dd className="mono">{a.current_meter_reading != null ? `${a.current_meter_reading} h` : 'No reading recorded'}</dd></div>
          <div><dt className="label !mb-0">Site contact</dt><dd>{a.customer_phone ?? '—'}</dd></div>
        </dl>
        {(a.address || a.access_notes) && (
          <p className="mt-3 rounded-md bg-[#fafaf7] px-3 py-2 text-sm text-[var(--color-ink-soft)]">
            {a.address}{a.access_notes ? ` · Access: ${a.access_notes}` : ''}
          </p>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card p-5">
          <h2 className="font-semibold">Service history</h2>
          {data.history.length === 0 ? (
            <p className="mt-3 text-sm text-[var(--color-ink-soft)]">No completed visits recorded yet.</p>
          ) : (
            <ol className="mt-3 space-y-2 border-l-2 border-[var(--color-line)] pl-4 text-sm">
              {data.history.map((h) => (
                <li key={h.id} className="relative">
                  <span className="absolute -left-[1.35rem] top-1.5 h-2 w-2 rounded-full bg-[var(--color-brand)]" />
                  <Link to={`/jobs/${h.id}`} className="font-medium text-[var(--color-brand)] hover:underline">{h.ref}</Link>
                  <span className="capitalize text-[var(--color-ink-soft)]"> — {h.kind}, {h.status.replace(/_/g, ' ')}</span>
                  <span className="block text-xs text-[var(--color-ink-soft)]">{formatDate(h.last_event_at)}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
        <section className="card p-5">
          <h2 className="font-semibold">Recent readings</h2>
          {data.readings.length === 0 ? (
            <p className="mt-3 text-sm text-[var(--color-ink-soft)]">No readings recorded yet.</p>
          ) : (
            <table className="data mt-3">
              <thead><tr><th>Reading</th><th>Value</th><th>From job</th><th>When</th></tr></thead>
              <tbody>
                {data.readings.map((r) => (
                  <tr key={r.id}>
                    <td>{r.label}</td>
                    <td className="mono">{r.value}</td>
                    <td><Link to={`/jobs/${r.ref}`} className="text-[var(--color-brand)]">{r.ref}</Link></td>
                    <td className="text-xs text-[var(--color-ink-soft)]">{formatDateTime(r.recorded_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </div>
  );
}