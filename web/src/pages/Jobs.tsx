import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, downloadFile } from '../api';
import { EmptyState, ErrorNote, Spinner, StatusChip } from '../ui';

interface Job {
  id: string; ref: string; kind: string; status: string; priority: string;
  scheduled_date: string | null; scheduled_time: string | null;
  customer_name: string; site_name: string; technician_name: string | null;
  asset_labels: string | null; agreement_name: string | null;
}

const KIND_LABEL: Record<string, string> = {
  maintenance: 'Maintenance', breakdown: 'Breakdown', inspection: 'Inspection',
  installation: 'Installation', followup: 'Follow-up',
};

export default function JobsPage() {
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    const q = statusFilter ? `?status=${statusFilter}` : '';
    api<Job[]>(`/api/work-orders${q}`)
      .then((j) => live && setJobs(j))
      .catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [statusFilter, reload]);

  const grouped = useMemo(() => {
    if (!jobs) return null;
    const byDate = new Map<string, Job[]>();
    for (const j of jobs) {
      const key = j.scheduled_date ?? 'No date';
      if (!byDate.has(key)) byDate.set(key, []);
      byDate.get(key)!.push(j);
    }
    return [...byDate.entries()].sort((a, b) => (a[0] === 'No date' ? 1 : b[0] === 'No date' ? -1 : a[0].localeCompare(b[0])));
  }, [jobs]);

  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold">Jobs</h1>
        <div className="flex gap-2">
          <select className="select !w-auto" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter by status">
            <option value="">All statuses</option>
            {['new', 'scheduled', 'in_progress', 'waiting_parts', 'waiting_customer', 'completed', 'closed', 'cancelled'].map((s) => (
              <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>
            ))}
          </select>
          <button className="btn btn-outline" onClick={() => downloadFile('/api/export/work-orders', 'work-orders.csv').catch((e) => setError(e.message))}>Export CSV</button>
          <Link to="/jobs/new" className="btn btn-primary">New job</Link>
        </div>
      </div>

      {error && <ErrorNote message={error} onRetry={() => { setError(null); setReload(reload + 1); }} />}
      {!jobs && !error && <Spinner />}
      {grouped?.length === 0 && (
        <EmptyState
          title="No jobs match this view"
          hint="Create a job from a call or message, or clear the status filter."
          action={<Link to="/jobs/new" className="btn btn-primary">Create a job</Link>}
        />
      )}

      {grouped?.map(([date, list]) => (
        <section key={date}>
          <h2 className="mb-2 text-sm font-bold text-[var(--color-ink-soft)]">
            {date === 'No date' ? 'Not scheduled' : date === today ? 'Today' : date}
            {date < today && date !== 'No date' && (
              <span className="ml-2 font-bold text-[var(--color-urgent)]">overdue</span>
            )}
          </h2>
          <div className="card divide-y divide-[var(--color-line)]">
            {list.map((j) => (
              <Link key={j.id} to={`/jobs/${j.id}`} className="flex flex-wrap items-center gap-3 px-4 py-3 hover:bg-[#fafaf7]">
                <span className="mono w-20 shrink-0 text-[var(--color-ink-soft)]">{j.ref}</span>
                <span className="w-28 shrink-0 text-sm font-medium">{KIND_LABEL[j.kind] ?? j.kind}</span>
                <span className="min-w-0 flex-1 text-sm">
                  <span className="font-medium">{j.customer_name}</span>
                  <span className="text-[var(--color-ink-soft)]"> — {j.site_name}</span>
                  {j.asset_labels && <span className="block text-xs text-[var(--color-ink-soft)]">{j.asset_labels}</span>}
                </span>
                {j.priority === 'urgent' && <span className="chip chip-warn">Urgent</span>}
                <span className="w-36 shrink-0 text-sm text-[var(--color-ink-soft)]">
                  {j.scheduled_time ?? ''} {j.technician_name ?? <span className="font-semibold text-[var(--color-urgent)]">no technician</span>}
                </span>
                <StatusChip status={j.status} />
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}