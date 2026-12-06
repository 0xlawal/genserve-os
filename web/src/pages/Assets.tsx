import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, downloadFile } from '../api';
import { EmptyState, ErrorNote, Spinner, formatDate } from '../ui';

interface AssetRow {
  id: string; label: string; manufacturer: string | null; model: string | null;
  serial_number: string | null; rated_capacity_kva: number | null; current_meter_reading: number | null;
  customer_name: string; site_name: string; agreement_name: string | null; agreement_end: string | null;
  last_service_at: string | null; next_due: string | null;
}

export default function AssetsPage() {
  const [assets, setAssets] = useState<AssetRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [siteFilter, setSiteFilter] = useState('');
  const [sites, setSites] = useState<{ id: string; name: string; customer_name: string }[]>([]);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    api<{ id: string; name: string; customer_name: string }[]>('/api/sites').then(setSites).catch(() => undefined);
  }, []);

  useEffect(() => {
    let live = true;
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (siteFilter) params.set('siteId', siteFilter);
    const t = setTimeout(() => {
      api<AssetRow[]>(`/api/assets?${params}`)
        .then((a) => live && setAssets(a))
        .catch((e) => live && setError(e.message));
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [q, siteFilter, reload]);

  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold">Generator register</h1>
        <div className="flex gap-2">
          <button className="btn btn-outline" onClick={() => downloadFile('/api/export/assets', 'assets.csv').catch((e) => setError(e.message))}>Export CSV</button>
          <Link to="/import" className="btn btn-outline">Import from CSV</Link>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <input
          className="input max-w-xs flex-1"
          placeholder="Search label, model, customer, site…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Search assets"
        />
        <select className="select !w-auto" value={siteFilter} onChange={(e) => setSiteFilter(e.target.value)} aria-label="Filter by site">
          <option value="">All sites</option>
          {sites.map((s) => <option key={s.id} value={s.id}>{s.customer_name} — {s.name}</option>)}
        </select>
      </div>

      {error && <ErrorNote message={error} onRetry={() => { setError(null); setReload(reload + 1); }} />}
      {!assets && !error && <Spinner />}
      {assets?.length === 0 && (
        <EmptyState
          title="No assets yet"
          hint="Import your spreadsheet with the guided CSV import, or add single sites and assets by hand from the Customers page."
          action={<Link to="/import" className="btn btn-primary">Start CSV import</Link>}
        />
      )}

      {assets && assets.length > 0 && (
        <div className="card overflow-x-auto">
          <table className="data">
            <thead>
              <tr>
                <th>Asset</th><th>Customer</th><th>Site</th><th>Model</th>
                <th>Last service</th><th>Next due</th><th>Meter (h)</th><th>Agreement</th>
              </tr>
            </thead>
            <tbody>
              {assets.map((a) => {
                const overdue = a.next_due && a.next_due < today;
                const noAgreement = !a.agreement_name;
                return (
                  <tr key={a.id}>
                    <td>
                      <Link to={`/assets/${a.id}`} className="font-semibold text-[var(--color-brand)] hover:underline">{a.label}</Link>
                      {a.serial_number && <span className="mono block text-xs text-[var(--color-ink-soft)]">S/N {a.serial_number}</span>}
                    </td>
                    <td>{a.customer_name}</td>
                    <td>{a.site_name}</td>
                    <td>{[a.manufacturer, a.model].filter(Boolean).join(' ') || '—'}{a.rated_capacity_kva ? <span className="block text-xs text-[var(--color-ink-soft)]">{a.rated_capacity_kva} kVA</span> : null}</td>
                    <td>{formatDate(a.last_service_at)}</td>
                    <td className={overdue ? 'font-semibold text-[var(--color-urgent)]' : ''}>
                      {formatDate(a.next_due)}{overdue && <span className="block text-xs">overdue</span>}
                    </td>
                    <td className="mono">{a.current_meter_reading ?? '—'}</td>
                    <td>
                      {a.agreement_name ? (
                        <span>{a.agreement_name}<span className="block text-xs text-[var(--color-ink-soft)]">until {formatDate(a.agreement_end)}</span></span>
                      ) : (
                        <span className="text-[var(--color-ink-soft)]">{noAgreement ? 'No agreement' : ''}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}