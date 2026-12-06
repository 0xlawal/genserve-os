import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, apiUrl } from '../api';
import { useAuth } from '../auth';
import { ErrorNote, Spinner, StatusChip, formatDate, formatDateTime } from '../ui';

interface JobFull {
  workOrder: Record<string, unknown> & {
    id: string; ref: string; kind: string; status: string; priority: string;
    technician_id: string | null; scheduled_date: string | null; scheduled_time: string | null;
    customer_name: string; customer_phone: string | null; site_name: string; site_address: string | null;
    access_notes: string | null; access_instructions: string | null; agreed_scope: string | null;
    technician_name: string | null; technician_phone: string | null; agreement_name: string | null;
    cancel_reason: string | null; due_date: string | null;
  };
  assets: { id: string; label: string; manufacturer: string | null; model: string | null; serial_number: string | null; current_meter_reading: number | null; agreement_name: string | null }[];
  events: { id: string; event_type: string; detail_json: string; created_at: string; actor_name: string }[];
  readings: unknown[]; findings: { body: string; recommendation: string | null }[];
  attachments: { id: string; kind: string; mime: string; size_bytes: number; share_in_report: number; uploaded_at: string }[];
  partUsages: { part_name: string; quantity: number }[];
  acknowledgements: { accepted_by_name: string; method: string; accepted_at: string }[];
  technicianLastSyncAt: string | null;
}

export default function JobDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const [data, setData] = useState<JobFull | null>(null);
  const [techs, setTechs] = useState<{ id: string; name: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState<'none' | 'assign' | 'reschedule' | 'cancel'>('none');
  const [note, setNote] = useState('');
  const [techId, setTechId] = useState('');
  const [newDate, setNewDate] = useState('');
  const [reason, setReason] = useState('');

  const load = useCallback(() => {
    setError(null);
    Promise.all([api<JobFull>(`/api/work-orders/${id}`), api<{ id: string; name: string }[]>('/api/users?role=technician').catch(() => [] as { id: string; name: string }[])])
      .then(([j]) => setData(j))
      .catch((e) => setError(e.message));
  }, [id]);

  useEffect(load, [load]);

  useEffect(() => {
    // Technicians list comes from the users table; office-only endpoint is owner-scoped,
    // so dispatchers get it via the assign panel fallback below when empty.
    api<{ id: string; name: string }[]>('/api/technicians')
      .then(setTechs)
      .catch(() => undefined);
  }, []);

  if (error) return <ErrorNote message={error} onRetry={load} />;
  if (!data) return <Spinner />;
  const wo = data.workOrder;
  const office = user?.role === 'owner' || user?.role === 'dispatcher';
  const finished = ['completed', 'invoiced', 'closed', 'cancelled'].includes(wo.status);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      setPanel('none');
      setReason('');
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Action failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="card p-5">
        <div className="flex flex-wrap items-center gap-3">
          <span className="mono text-[var(--color-ink-soft)]">{wo.ref}</span>
          <h1 className="text-lg font-bold capitalize">{wo.kind}</h1>
          <StatusChip status={wo.status} />
          {wo.priority === 'urgent' && <span className="chip chip-warn">Urgent</span>}
          {wo.agreement_name && <span className="chip">{wo.agreement_name}</span>}
          <div className="ml-auto flex gap-2 no-print">
            {['completed', 'invoiced', 'closed'].includes(wo.status) && (
              <Link to={`/report/${wo.id}`} className="btn btn-primary">View report</Link>
            )}
            {office && !finished && (
              <>
                <button className="btn btn-outline" onClick={() => setPanel(panel === 'assign' ? 'none' : 'assign')}>
                  {wo.technician_name ? 'Reassign' : 'Assign technician'}
                </button>
                <button className="btn btn-outline" onClick={() => setPanel(panel === 'reschedule' ? 'none' : 'reschedule')}>
                  Reschedule
                </button>
                <button className="btn btn-outline !text-[var(--color-danger)]" onClick={() => setPanel(panel === 'cancel' ? 'none' : 'cancel')}>
                  Cancel job
                </button>
              </>
            )}
          </div>
        </div>
        {wo.cancel_reason && (
          <p className="mt-3 rounded-md bg-[var(--color-danger-soft)] px-3 py-2 text-sm font-medium text-[var(--color-danger)]">
            Cancelled: {wo.cancel_reason}
          </p>
        )}

        {panel !== 'none' && (
          <div className="mt-4 rounded-lg border border-[var(--color-line)] bg-[#fafaf7] p-4 no-print">
            {panel === 'assign' && (
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex-1">
                  <span className="label">Technician</span>
                  <select className="select" value={techId} onChange={(e) => setTechId(e.target.value)}>
                    <option value="">Unassigned</option>
                    {techs.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                </div>
                <button className="btn btn-primary" disabled={busy} onClick={() => act(() => api(`/api/work-orders/${wo.id}/assign`, { method: 'PATCH', body: { technicianId: techId || null } }))}>
                  Save assignment
                </button>
              </div>
            )}
            {panel === 'reschedule' && (
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <span className="label">New date</span>
                  <input type="date" className="input" value={newDate} onChange={(e) => setNewDate(e.target.value)} />
                </div>
                <div className="flex-1">
                  <span className="label">Reason (optional)</span>
                  <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. customer asked to move" />
                </div>
                <button className="btn btn-primary" disabled={busy || !newDate} onClick={() => act(() => api(`/api/work-orders/${wo.id}/reschedule`, { method: 'PATCH', body: { scheduledDate: newDate, reason } }))}>
                  Save new date
                </button>
              </div>
            )}
            {panel === 'cancel' && (
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex-1">
                  <span className="label">Reason (required)</span>
                  <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why is this job cancelled?" />
                </div>
                <button className="btn btn-danger" disabled={busy || !reason.trim()} onClick={() => act(() => api(`/api/work-orders/${wo.id}/status`, { method: 'PATCH', body: { status: 'cancelled', reason } }))}>
                  Cancel this job
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card p-5">
          <h2 className="font-semibold">Customer and site</h2>
          <dl className="mt-3 space-y-2 text-sm">
            <div><dt className="label !mb-0">Customer</dt><dd className="font-medium">{wo.customer_name}{wo.customer_phone ? ` · ${wo.customer_phone}` : ''}</dd></div>
            <div><dt className="label !mb-0">Site</dt><dd>{wo.site_name}{wo.site_address ? ` — ${wo.site_address}` : ''}</dd></div>
            {wo.access_notes && <div><dt className="label !mb-0">Access notes</dt><dd>{wo.access_notes}</dd></div>}
            {wo.access_instructions && <div><dt className="label !mb-0">For this job</dt><dd>{wo.access_instructions}</dd></div>}
            {wo.agreed_scope && <div><dt className="label !mb-0">Agreed scope</dt><dd>{wo.agreed_scope}</dd></div>}
            <div><dt className="label !mb-0">Schedule</dt><dd>{formatDate(wo.scheduled_date)}{wo.scheduled_time ? ` at ${wo.scheduled_time}` : ''} — {wo.technician_name ?? <span className="font-semibold text-[var(--color-urgent)]">no technician assigned</span>}</dd></div>
            {wo.due_date && <div><dt className="label !mb-0">Next visit due</dt><dd>{formatDate(wo.due_date)}</dd></div>}
          </dl>
        </section>

        <section className="card p-5">
          <h2 className="font-semibold">Generators on this job</h2>
          <ul className="mt-3 space-y-2 text-sm">
            {data.assets.map((a) => (
              <li key={a.id}>
                <Link to={`/assets/${a.id}`} className="font-medium text-[var(--color-brand)] hover:underline">{a.label}</Link>
                <span className="text-[var(--color-ink-soft)]">
                  {' '}{[a.manufacturer, a.model].filter(Boolean).join(' ')}
                  {a.serial_number ? ` · S/N ${a.serial_number}` : ''} · meter {a.current_meter_reading ?? '—'} h
                  {a.agreement_name ? ` · ${a.agreement_name}` : ''}
                </span>
              </li>
            ))}
          </ul>
          {data.findings.length > 0 && (
            <>
              <h3 className="mt-4 font-semibold">Findings</h3>
              <ul className="mt-2 space-y-2 text-sm">
                {data.findings.map((f, i) => (
                  <li key={i} className="rounded-md border border-[var(--color-line)] p-3">
                    <p>{f.body}</p>
                    {f.recommendation && <p className="mt-1 text-[var(--color-ink-soft)]">Recommendation: {f.recommendation}</p>}
                  </li>
                ))}
              </ul>
            </>
          )}
          {data.attachments.length > 0 && office && (
            <>
              <h3 className="mt-4 font-semibold">Photos ({data.attachments.length})</h3>
              <p className="mt-1 text-xs text-[var(--color-ink-soft)]">Mark the photos that should appear on the customer report.</p>
              <ul className="mt-2 space-y-2">
                {data.attachments.map((a) => (
                  <li key={a.id} className="flex items-center gap-3 rounded-md border border-[var(--color-line)] p-2">
                    <img src={apiUrl(`/api/attachments/${a.id}`)} alt="Service photo" className="h-14 w-14 rounded object-cover" loading="lazy" />
                    <span className="flex-1 text-xs text-[var(--color-ink-soft)]">{formatDateTime(a.uploaded_at)} · {(a.size_bytes / 1024).toFixed(0)} KB</span>
                    <label className="flex items-center gap-1 text-sm">
                      <input
                        type="checkbox"
                        checked={a.share_in_report === 1}
                        onChange={(e) =>
                          api(`/api/attachments/${a.id}`, { method: 'PATCH', body: { shareInReport: e.target.checked } }).then(load).catch(() => undefined)
                        }
                      />
                      On report
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}
          {data.partUsages.length > 0 && (
            <>
              <h3 className="mt-4 font-semibold">Parts used</h3>
              <ul className="mt-2 text-sm">
                {data.partUsages.map((p, i) => <li key={i}>{p.quantity} × {p.part_name}</li>)}
              </ul>
            </>
          )}
          {data.acknowledgements.length > 0 && (
            <p className="mt-4 rounded-md bg-[var(--color-brand-soft)] px-3 py-2 text-sm">
              Accepted by <strong>{data.acknowledgements[0].accepted_by_name}</strong> ({data.acknowledgements[0].method}) at {formatDateTime(data.acknowledgements[0].accepted_at)}
            </p>
          )}
          {wo.status === 'completed' && data.acknowledgements.length === 0 && (
            <p className="mt-4 rounded-md bg-[var(--color-urgent-soft)] px-3 py-2 text-sm font-medium text-[var(--color-urgent)]">
              Waiting for customer sign-off.
            </p>
          )}
        </section>
      </div>

      <section className="card p-5">
        <h2 className="font-semibold">History</h2>
        <p className="mt-1 text-xs text-[var(--color-ink-soft)]">
          Technician last sync: {data.technicianLastSyncAt ? formatDateTime(data.technicianLastSyncAt) : 'never'}
        </p>
        <ol className="mt-3 space-y-2 border-l-2 border-[var(--color-line)] pl-4 text-sm">
          {[...data.events].reverse().map((e) => {
            const d = JSON.parse(e.detail_json || '{}') as Record<string, unknown>;
            return (
              <li key={e.id} className="relative">
                <span className="absolute -left-[1.35rem] top-1.5 h-2 w-2 rounded-full bg-[var(--color-brand)]" />
                <span className="font-medium capitalize">{e.event_type.replace(/_/g, ' ')}</span>
                {d.from && d.to ? <span className="text-[var(--color-ink-soft)]"> — {String(d.from)} → {String(d.to)}</span> : null}
                {d.reason ? <span className="text-[var(--color-ink-soft)]"> — {String(d.reason)}</span> : null}
                {d.note ? <span> — {String(d.note)}</span> : null}
                <span className="block text-xs text-[var(--color-ink-soft)]">{e.actor_name} · {formatDateTime(e.created_at)}</span>
              </li>
            );
          })}
        </ol>
        {office && (
          <form
            className="mt-4 flex gap-2 no-print"
            onSubmit={(e) => { e.preventDefault(); if (note.trim()) act(() => api(`/api/work-orders/${wo.id}/events`, { body: { note } })); setNote(''); }}
          >
            <input className="input flex-1" placeholder="Add a note (who changed what, and why)" value={note} onChange={(e) => setNote(e.target.value)} />
            <button className="btn btn-outline" disabled={!note.trim() || busy}>Add note</button>
          </form>
        )}
      </section>
    </div>
  );
}