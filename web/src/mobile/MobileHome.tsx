import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { EmptyState, ErrorNote, Spinner, StatusChip } from '../ui';
import OfflineBanner, { useOnline } from './OfflineBanner';
import { ThemeToggle } from '../theme';
import SyncBar from './SyncBar';
import { allOps } from './syncQueue';

interface MobileJobRow {
  id: string; ref: string; kind: string; status: string; priority: string;
  scheduled_date: string | null; scheduled_time: string | null;
  customer_name: string; site_name: string; address: string | null;
  access_instructions: string | null; site_contact_phone: string | null;
  asset_labels: string | null;
}

const KIND_LABEL: Record<string, string> = {
  maintenance: 'Maintenance', breakdown: 'Breakdown', inspection: 'Inspection',
  installation: 'Installation', followup: 'Follow-up',
};

export default function MobileHome() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const online = useOnline();
  const [jobs, setJobs] = useState<MobileJobRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(0);

  const load = () => {
    api<MobileJobRow[]>('/api/work-orders?mine=true')
      .then(setJobs)
      .catch((e) => setError(e.message));
  };
  useEffect(load, []);
  useEffect(() => { allOps().then((ops) => setPending(ops.filter((o) => o.state !== 'synced').length)); }, []);

  if (error) return <ErrorNote message={error} onRetry={load} />;

  return (
    <div className="min-h-screen pb-24">
      <OfflineBanner online={online} pending={pending} />
      {online && <SyncBar onSynced={load} />}
      <header className="flex items-center justify-between px-4 py-3">
        <div>
          <h1 className="text-lg font-bold">My jobs</h1>
          <p className="text-xs text-[var(--color-ink-soft)]">{user?.name}</p>
        </div>
        <div className="flex items-center gap-2">
          <ThemeToggle />
          <button className="btn btn-outline !min-h-0 !px-3 !py-1.5 text-xs" onClick={async () => { await logout(); navigate('/login'); }}>
            Sign out
          </button>
        </div>
      </header>

      <div className="space-y-3 px-4">
        {!jobs && <Spinner />}
        {jobs?.length === 0 && (
          <EmptyState title="No jobs assigned right now" hint="Your office will assign new visits here. Pull-to-refresh after they create one." />
        )}
        {jobs?.map((j) => {
          const today = new Date().toISOString().slice(0, 10);
          const overdue = j.scheduled_date && j.scheduled_date < today && !['completed', 'closed', 'cancelled'].includes(j.status);
          return (
            <Link key={j.id} to={`/m/job/${j.id}`} className="card block p-4 active:bg-[#fafaf7]">
              <div className="flex items-center gap-2">
                <span className="mono text-xs text-[var(--color-ink-soft)]">{j.ref}</span>
                <span className="chip">{KIND_LABEL[j.kind] ?? j.kind}</span>
                {j.priority === 'urgent' && <span className="chip chip-warn">Urgent</span>}
                {overdue && <span className="chip chip-bad">Overdue</span>}
                <span className="ml-auto"><StatusChip status={j.status} /></span>
              </div>
              <p className="mt-2 text-base font-bold">
                {j.scheduled_time ?? ''} {j.scheduled_date === today ? 'Today' : j.scheduled_date ?? 'Not scheduled'}
              </p>
              <p className="text-sm font-medium">{j.customer_name} — {j.site_name}</p>
              {j.asset_labels && <p className="text-sm text-[var(--color-ink-soft)]">{j.asset_labels}</p>}
              <div className="mt-3 flex gap-2">
                {j.address && (
                  <a
                    className="btn btn-outline flex-1 text-sm"
                    href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${j.site_name}, ${j.address}`)}`}
                    onClick={(e) => e.stopPropagation()}
                    target="_blank" rel="noreferrer"
                  >
                    Directions
                  </a>
                )}
                {j.site_contact_phone && (
                  <a className="btn btn-outline flex-1 text-sm" href={`tel:${j.site_contact_phone}`} onClick={(e) => e.stopPropagation()}>
                    Call site contact
                  </a>
                )}
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}