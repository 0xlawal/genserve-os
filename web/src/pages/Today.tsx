import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { ErrorNote, Spinner, formatDate, formatDateTime } from '../ui';

interface TodayData {
  counts: {
    jobsToday: number; jobsOverdue: number; awaitingParts: number;
    completedThisMonth: number; agreementsNearingRenewal: number;
    unsentReports: number; assetsWithoutDueDate: number;
  };
  actions: { kind: string; label: string; detail: string; workOrderId?: string }[];
  techSync: { id: string; name: string; last_sync_at: string | null; open_jobs: number }[];
}
interface Activity {
  id: string; event_type: string; detail_json: string; created_at: string;
  actor_name: string; ref: string; customer_name: string;
}

const COUNT_META: { key: keyof TodayData['counts']; label: string; to: string; urgentWhen?: number }[] = [
  { key: 'jobsToday', label: 'Jobs scheduled today', to: '/jobs' },
  { key: 'jobsOverdue', label: 'Jobs overdue', to: '/jobs', urgentWhen: 1 },
  { key: 'awaitingParts', label: 'Waiting for parts', to: '/jobs' },
  { key: 'completedThisMonth', label: 'Visits completed this month', to: '/jobs' },
  { key: 'agreementsNearingRenewal', label: 'Agreements nearing renewal', to: '/agreements', urgentWhen: 1 },
  { key: 'unsentReports', label: 'Completed visits without a shared report', to: '/jobs' },
];

export default function TodayPage() {
  const { user } = useAuth();
  const [data, setData] = useState<TodayData | null>(null);
  const [activity, setActivity] = useState<Activity[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    Promise.all([api<TodayData>('/api/today'), api<Activity[]>('/api/activity?limit=12')])
      .then(([t, a]) => { if (live) { setData(t); setActivity(a); } })
      .catch((e) => live && setError(e.message))
      .finally(() => undefined);
    return () => { live = false; };
  }, [reload]);

  if (error) return <ErrorNote message={error} onRetry={() => { setError(null); setReload(reload + 1); }} />;
  if (!data) return <Spinner />;

  const showSync = user?.role === 'owner' || user?.role === 'dispatcher';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Today</h1>
          <p className="text-sm text-[var(--color-ink-soft)]">
            {new Date().toLocaleDateString('en-NG', { weekday: 'long', day: 'numeric', month: 'long' })}
          </p>
        </div>
        <div className="flex gap-2">
          <Link to="/jobs/new" className="btn btn-primary">Create a job</Link>
          <Link to="/import" className="btn btn-outline">Import assets</Link>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {COUNT_META.map((c) => {
          const n = data.counts[c.key];
          const urgent = c.urgentWhen !== undefined && n >= c.urgentWhen;
          return (
            <Link key={c.key} to={c.to} className="card block p-4 hover:border-[var(--color-brand)]">
              <div className={`text-2xl font-bold ${urgent ? 'text-[var(--color-urgent)]' : ''}`}>{n}</div>
              <div className="mt-1 text-xs font-medium text-[var(--color-ink-soft)]">
                {c.label}
                {urgent && <span className="ml-1 font-bold text-[var(--color-urgent)]">— needs attention</span>}
              </div>
            </Link>
          );
        })}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card p-5">
          <h2 className="font-semibold">What needs you next</h2>
          {data.actions.length === 0 ? (
            <p className="mt-3 text-sm text-[var(--color-ink-soft)]">
              Nothing overdue, unassigned or waiting. Good day for preventive work.
            </p>
          ) : (
            <ul className="mt-3 space-y-2">
              {data.actions.map((a, i) => (
                <li key={i} className="flex items-start justify-between gap-3 rounded-md border border-[var(--color-line)] px-3 py-2">
                  <div>
                    <p className="text-sm font-semibold">{a.label}</p>
                    <p className="text-xs text-[var(--color-ink-soft)]">{a.detail}</p>
                  </div>
                  {a.workOrderId && (
                    <Link to={`/jobs/${a.workOrderId}`} className="btn btn-outline !min-h-0 !px-3 !py-1 text-xs">Open</Link>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card p-5">
          <h2 className="font-semibold">Recent activity</h2>
          {!activity ? (
            <Spinner />
          ) : activity.length === 0 ? (
            <p className="mt-3 text-sm text-[var(--color-ink-soft)]">No activity yet in this workspace.</p>
          ) : (
            <ul className="mt-3 space-y-2 text-sm">
              {activity.map((a) => (
                <li key={a.id} className="border-b border-[var(--color-line)] pb-2 last:border-none">
                  <span className="mono text-xs text-[var(--color-ink-soft)]">{a.ref}</span>{' '}
                  <span className="font-medium">{a.event_type.replace(/_/g, ' ')}</span> — {a.customer_name}
                  <span className="text-[var(--color-ink-soft)]"> · {a.actor_name} · {formatDateTime(a.created_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {showSync && (
        <section className="card p-5">
          <h2 className="font-semibold">Technician sync</h2>
          <p className="mt-1 text-xs text-[var(--color-ink-soft)]">
            Last time each phone confirmed a successful sync. A technician with open jobs and no sync for a day may have a
            lost phone or no connectivity — check before trusting their last record.
          </p>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {data.techSync.map((t) => (
              <li key={t.id} className="flex items-center justify-between rounded-md border border-[var(--color-line)] px-3 py-2 text-sm">
                <span className="font-medium">{t.name}</span>
                <span className={t.last_sync_at ? 'text-[var(--color-ink-soft)]' : 'font-semibold text-[var(--color-urgent)]'}>
                  {t.last_sync_at ? `Synced ${formatDateTime(t.last_sync_at)}` : 'Never synced'} · {t.open_jobs} open jobs
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {data.counts.assetsWithoutDueDate > 0 && (
        <p className="text-xs text-[var(--color-ink-soft)]">
          {data.counts.assetsWithoutDueDate} assets still have no service due date —{' '}
          <Link to="/assets" className="font-semibold text-[var(--color-brand)]">review the register</Link>.
        </p>
      )}
      <p className="text-xs text-[var(--color-ink-soft)]">Next renewal window checked through {formatDate(new Date(Date.now() + 30 * 86400000).toISOString())}.</p>
    </div>
  );
}