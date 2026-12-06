import { useEffect, useState } from 'react';
import { api } from '../api';
import { EmptyState, ErrorNote, Spinner, formatDateTime } from '../ui';

interface AuditEvent {
  id: string; action: string; target_type: string | null; target_id: string | null;
  detail_json: string | null; created_at: string; actor_name: string | null;
}

export default function AuditPage() {
  const [events, setEvents] = useState<AuditEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    api<AuditEvent[]>('/api/audit?limit=200')
      .then((e) => live && setEvents(e))
      .catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [reload]);

  if (error) return <ErrorNote message={error} onRetry={() => { setError(null); setReload(reload + 1); }} />;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">Audit trail</h1>
        <p className="text-sm text-[var(--color-ink-soft)]">Every recorded action, newest first. Read-only — corrections are new events, never edits.</p>
      </div>
      {!events && <Spinner />}
      {events?.length === 0 && <EmptyState title="No audit events yet" hint="Actions like logins, imports, job changes and report shares appear here." />}
      <div className="card divide-y divide-[var(--color-line)]">
        {events?.map((e) => (
          <div key={e.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2.5 text-sm">
            <span className="font-mono text-xs text-[var(--color-ink-soft)]">{formatDateTime(e.created_at)}</span>
            <span className="font-semibold">{e.action}</span>
            <span className="text-[var(--color-ink-soft)]">
              {e.actor_name ?? 'system'}
              {e.target_type ? ` · ${e.target_type}` : ''}
            </span>
            {e.detail_json && (
              <span className="ml-auto font-mono text-xs text-[var(--color-ink-soft)]">{e.detail_json.slice(0, 80)}</span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}