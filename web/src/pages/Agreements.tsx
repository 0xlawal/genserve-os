import { useEffect, useState } from 'react';
import { api, waShareUrl } from '../api';
import { EmptyState, ErrorNote, Spinner, formatDate, formatDateTime } from '../ui';

interface Agreement {
  id: string; name: string; customer_name: string; end_date: string; start_date: string;
  visit_cadence_days: number | null; asset_labels: string | null; last_visit_at: string | null;
  owner_name: string | null; billing_note: string | null;
}

const WINDOWS = [30, 60, 90];

export default function AgreementsPage() {
  const [agreements, setAgreements] = useState<Agreement[] | null>(null);
  const [window_, setWindow] = useState(30);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    api<Agreement[]>(`/api/renewals?days=${window_}`)
      .then((a) => live && setAgreements(a))
      .catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [window_, reload]);

  if (error) return <ErrorNote message={error} onRetry={() => { setError(null); setReload(reload + 1); }} />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Agreements nearing renewal</h1>
          <p className="text-sm text-[var(--color-ink-soft)]">Contact these customers before the agreement lapses.</p>
        </div>
        <div className="flex gap-1" role="group" aria-label="Renewal window">
          {WINDOWS.map((w) => (
            <button key={w} className={`btn ${window_ === w ? 'btn-primary' : 'btn-outline'}`} onClick={() => setWindow(w)}>
              {w} days
            </button>
          ))}
        </div>
      </div>

      {!agreements && <Spinner />}
      {agreements?.length === 0 && (
        <EmptyState title={`No agreements ending in the next ${window_} days`} hint="Widen the window, or check the full agreement list from the demo data." />
      )}

      <div className="card divide-y divide-[var(--color-line)]">
        {agreements?.map((a) => {
          const daysLeft = Math.ceil((new Date(a.end_date).getTime() - Date.now()) / 86400000);
          const urgent = daysLeft <= 14;
          const summary = `Renewal reminder — ${a.name} with ${a.customer_name} ends ${formatDate(a.end_date)}. Covered: ${a.asset_labels ?? 'see register'}. Last visit: ${a.last_visit_at ? formatDate(a.last_visit_at) : 'not recorded'}.`;
          return (
            <div key={a.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{a.name}</p>
                <p className="text-sm text-[var(--color-ink-soft)]">
                  {a.customer_name}{a.asset_labels ? ` — ${a.asset_labels}` : ''}
                  {a.last_visit_at ? ` · last visit ${formatDateTime(a.last_visit_at)}` : ' · no visit recorded yet'}
                </p>
              </div>
              <span className={`chip ${urgent ? 'chip-warn' : ''}`}>
                {urgent ? `Ends ${formatDate(a.end_date)} — ${daysLeft} days left` : `Ends ${formatDate(a.end_date)}`}
              </span>
              <a className="btn btn-outline" href={waShareUrl(summary)} target="_blank" rel="noreferrer">
                Share renewal note
              </a>
            </div>
          );
        })}
      </div>
    </div>
  );
}