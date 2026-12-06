import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, apiUrl, getToken } from '../api';
import { ErrorNote, Spinner, StatusChip, formatDate } from '../ui';
import OfflineBanner, { useOnline } from './OfflineBanner';
import SignaturePad from './SignaturePad';
import { enqueue, opsForJob, jobSyncSummary, syncAll } from './syncQueue';

interface JobPayload {
  id: string; ref: string; kind: string; status: string; priority: string;
  scheduled_date: string | null; scheduled_time: string | null;
  customer_name: string; site_name: string; address: string | null; access_notes: string | null;
  access_instructions: string | null; agreed_scope: string | null; base_version: number;
}
interface ChecklistItem { key: string; label: string; kind: 'pass_fail' | 'value' | 'note' }
interface AssetInfo { id: string; label: string; site_name: string; customer_name: string }

export default function MobileJob() {
  const { id } = useParams<{ id: string }>();
  const online = useOnline();
  const [job, setJob] = useState<JobPayload | null>(null);
  const [asset, setAsset] = useState<AssetInfo | null>(null);
  const [items, setItems] = useState<ChecklistItem[]>([]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [finding, setFinding] = useState('');
  const [recommendation, setRecommendation] = useState('');
  const [partName, setPartName] = useState('');
  const [partQty, setPartQty] = useState('1');
  const [acceptedBy, setAcceptedBy] = useState('');
  const [showSignature, setShowSignature] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoMsg, setPhotoMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [syncState, setSyncState] = useState<'empty' | 'pending' | 'synced' | 'failed'>('empty');
  const [savedFlash, setSavedFlash] = useState<string | null>(null);
  const queuedIds = useRef<Set<string>>(new Set());

  const load = useCallback(() => {
    api<{ jobs: (JobPayload & Record<string, unknown>)[]; assets: AssetInfo[]; checklists: { id: string; items_json: string }[]; history: unknown[] }>('/api/sync/pull')
      .then((d) => {
        const j = d.jobs.find((x) => x.id === id);
        if (!j) { setError('This job is not in your assigned list. It may have been closed by your office.'); return; }
        setJob(j as JobPayload);
        // Pull full detail for assets + checklist.
        return api<{ assets: AssetInfo[]; checklist: { items_json: string } | null; workOrder: JobPayload }>(`/api/work-orders/${id}`)
          .then((full) => {
            setAsset(full.assets[0] ?? null);
            if (full.checklist) setItems(JSON.parse(full.checklist.items_json) as ChecklistItem[]);
          })
          .catch(() => undefined);
      })
      .then(() => jobSyncSummary(id!))
      .then((s) => setSyncState(s))
      .catch((e) => setError(e.message));
  }, [id]);

  useEffect(load, [load]);

  // Autosave note text into the queue as a draft finding (deduped by key).
  const saveField = async (type: 'reading' | 'checklist_result' | 'finding' | 'part_usage' | 'acknowledgement', payload: Record<string, unknown>) => {
    if (!job) return;
    const key = `${type}:${payload.itemKey ?? 'finding'}`;
    if (queuedIds.current.has(key)) return;
    queuedIds.current.add(key);
    await enqueue({
      id: crypto.randomUUID(),
      workOrderId: job.id,
      type,
      payload,
      clientTimestamp: new Date().toISOString(),
      baseVersion: job.base_version,
    });
    setSyncState('pending');
    setSavedFlash('Saved on this phone');
    setTimeout(() => setSavedFlash(null), 1500);
  };

  const queueStatus = async (to: string) => {
    if (!job) return;
    await enqueue({
      id: crypto.randomUUID(),
      workOrderId: job.id,
      type: 'status',
      payload: { to },
      clientTimestamp: new Date().toISOString(),
      baseVersion: job.base_version,
    });
    setSyncState('pending');
    if (online) {
      await syncAll();
      load();
    }
  };

  if (error) return <div className="p-4"><ErrorNote message={error} /><Link to="/m" className="btn btn-outline mt-3">Back to my jobs</Link></div>;
  if (!job) return <div className="p-4"><Spinner /></div>;

  const syncChip = {
    empty: null,
    pending: <span className="chip chip-warn">Saved on this phone — waiting to sync</span>,
    syncing: <span className="chip chip-info">Syncing…</span>,
    synced: <span className="chip chip-ok">Synced</span>,
    failed: <span className="chip chip-bad">Sync failed — tap Retry</span>,
  }[syncState];

  const finished = ['completed', 'invoiced', 'closed'].includes(job.status);

  return (
    <div className="min-h-screen pb-28">
      <OfflineBanner online={online} pending={0} />
      <header className="sticky top-0 z-20 border-b border-[var(--color-line)] bg-[var(--color-card)] px-4 py-3">
        <div className="flex items-center gap-2">
          <Link to="/m" className="btn btn-outline !min-h-0 !px-3 !py-1.5 text-xs">← Jobs</Link>
          <span className="mono text-xs text-[var(--color-ink-soft)]">{job.ref}</span>
          <StatusChip status={job.status} />
          <span className="ml-auto">{syncChip}</span>
        </div>
        <h1 className="mt-2 text-lg font-bold">{job.customer_name}</h1>
        <p className="text-sm text-[var(--color-ink-soft)]">
          {job.site_name}{asset ? ` · ${asset.label}` : ''}
        </p>
        {job.access_instructions && (
          <p className="mt-1 rounded-md bg-[var(--color-urgent-soft)] px-3 py-1.5 text-sm font-medium text-[var(--color-urgent)]">
            Access: {job.access_instructions}
          </p>
        )}
      </header>

      <div className="space-y-4 px-4 py-4">
        {/* History reminder */}
        {asset && (
          <div className="card p-4 text-sm">
            <p className="font-semibold">Last recorded reading: meter history on the asset page</p>
            <p className="text-[var(--color-ink-soft)]">Open the asset in the office app for full service history. This phone keeps only what your jobs need.</p>
          </div>
        )}

        {/* Checklist */}
        {items.length > 0 && !finished && (
          <section className="card p-4">
            <h2 className="font-semibold">Checklist</h2>
            <div className="mt-3 space-y-3">
              {items.map((item) => (
                <div key={item.key}>
                  <p className="mb-1 text-sm font-medium">{item.label}</p>
                  {item.kind === 'pass_fail' && (
                    <div className="flex gap-2" role="group" aria-label={item.label}>
                      {(['pass', 'fail'] as const).map((v) => (
                        <button
                          key={v}
                          className={`btn flex-1 ${values[item.key] === v ? 'btn-primary' : 'btn-outline'}`}
                          onClick={() => {
                            setValues((prev) => ({ ...prev, [item.key]: v }));
                            saveField('checklist_result', { itemKey: item.key, pass: v === 'pass' });
                          }}
                        >
                          {v === 'pass' ? 'Pass' : 'Needs attention'}
                        </button>
                      ))}
                    </div>
                  )}
                  {(item.kind === 'value' || item.key.startsWith('meter')) && (
                    <input
                      className="input mono !text-xl"
                      inputMode="decimal"
                      placeholder="0"
                      value={values[item.key] ?? ''}
                      onChange={(e) => setValues((prev) => ({ ...prev, [item.key]: e.target.value }))}
                      onBlur={() => {
                        const v = values[item.key];
                        if (v !== undefined && v !== '') {
                          const isMeter = item.key.includes('meter') || item.label.toLowerCase().includes('hour meter');
                          saveField('reading', {
                            assetId: asset?.id ?? '',
                            kind: isMeter && item.key.includes('end') ? 'meter_end' : isMeter ? 'meter_start' : 'custom',
                            label: item.label,
                            value: v,
                          });
                          if (!item.key.includes('meter') && !item.label.toLowerCase().includes('hour meter')) {
                            saveField('checklist_result', { itemKey: item.key, value: v });
                          }
                        }
                      }}
                    />
                  )}
                  {item.kind === 'note' && (
                    <textarea
                      className="input"
                      rows={3}
                      value={values[item.key] ?? ''}
                      onChange={(e) => setValues((prev) => ({ ...prev, [item.key]: e.target.value }))}
                      onBlur={() => {
                        const v = values[item.key];
                        if (v) saveField('checklist_result', { itemKey: item.key, note: v });
                      }}
                    />
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Findings */}
        {!finished && (
          <section className="card p-4">
            <h2 className="font-semibold">What did you do and find?</h2>
            <textarea
              className="input mt-2" rows={3} placeholder="Work performed, issues found…"
              value={finding}
              onChange={(e) => setFinding(e.target.value)}
              onBlur={() => { if (finding.trim()) saveField('finding', { body: finding.trim(), recommendation: recommendation.trim() || undefined }); }}
            />
            <textarea
              className="input mt-2" rows={2} placeholder="Recommendation for the customer (optional)"
              value={recommendation}
              onChange={(e) => setRecommendation(e.target.value)}
            />
          </section>
        )}

        {/* Parts */}
        {!finished && (
          <section className="card p-4">
            <h2 className="font-semibold">Parts used</h2>
            <div className="mt-2 flex gap-2">
              <input className="input flex-1" placeholder="Part name" value={partName} onChange={(e) => setPartName(e.target.value)} />
              <input className="input mono !w-20" inputMode="decimal" value={partQty} onChange={(e) => setPartQty(e.target.value)} aria-label="Quantity" />
              <button
                className="btn btn-outline"
                disabled={!partName.trim()}
                onClick={() => {
                  saveField('part_usage', { partName: partName.trim(), quantity: Number(partQty) || 1 });
                  setPartName(''); setPartQty('1');
                }}
              >
                Add
              </button>
            </div>
          </section>
        )}

        {/* Photos */}
        {!finished && (
          <section className="card p-4">
            <h2 className="font-semibold">Photos</h2>
            <p className="mt-1 text-xs text-[var(--color-ink-soft)]">
              Photos upload when you have a connection; they stay private until your office marks them for the report.
            </p>
            <label className="btn btn-outline mt-2 w-full">
              <input
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                disabled={photoBusy}
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (!f || !job) return;
                  setPhotoBusy(true);
                  setPhotoMsg(null);
                  try {
                    const fd = new FormData();
                    fd.append('file', f);
                    const res = await fetch(apiUrl(`/api/work-orders/${job.id}/attachments`), {
                      method: 'POST',
                      headers: { authorization: `Bearer ${getToken() ?? ''}` },
                      body: fd,
                    });
                    if (res.ok) setPhotoMsg('Photo uploaded.');
                    else if (!navigator.onLine) setPhotoMsg('No connection — the photo will stay on this phone only if you keep this page open. Retake after syncing.');
                    else setPhotoMsg('Upload failed. Check the file and try again.');
                  } catch {
                    setPhotoMsg('Upload failed — no connection right now.');
                  } finally {
                    setPhotoBusy(false);
                  }
                }}
              />
              {photoBusy ? 'Uploading…' : 'Take or choose photo'}
            </label>
            {photoMsg && <p className="mt-2 text-sm font-medium text-[var(--color-ink-soft)]" role="status">{photoMsg}</p>}
          </section>
        )}

        {/* Sign-off */}
        {!finished && (
          <section className="card p-4">
            <h2 className="font-semibold">Customer acknowledgement</h2>
            <div className="mt-2 flex gap-2">
              <input className="input flex-1" placeholder="Accepted by (name)" value={acceptedBy} onChange={(e) => setAcceptedBy(e.target.value)} />
              <button
                className="btn btn-outline"
                disabled={!acceptedBy.trim() || showSignature}
                onClick={() => { setAcceptedBy((v) => v); setShowSignature(true); }}
              >
                Sign
              </button>
            </div>
            {showSignature && (
              <div className="mt-3">
                <SignaturePad
                  onSigned={(png) => {
                    saveField('acknowledgement', { acceptedBy: acceptedBy.trim(), signatureDataUrl: png });
                    setShowSignature(false);
                    setAcceptedBy('');
                  }}
                />
              </div>
            )}
            <button
              className="btn btn-outline mt-2 w-full"
              disabled={!acceptedBy.trim()}
              onClick={() => saveField('acknowledgement', { acceptedBy: acceptedBy.trim(), method: 'typed' })}
            >
              Record typed acknowledgement
            </button>
          </section>
        )}

        {finished && (
          <div className="card p-4 text-sm">
            This visit is complete. {job.status === 'completed' ? 'Your office will review and share the report.' : `Status: ${job.status}.`}
          </div>
        )}
      </div>

      {/* Sticky action bar */}
      {!finished && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--color-line)] bg-[var(--color-card)] px-4 py-3">
          {savedFlash && <p className="mb-1 text-center text-xs font-semibold text-[var(--color-brand-dark)]">{savedFlash}</p>}
          {syncState === 'failed' && (
            <button className="mb-2 w-full text-center text-sm font-semibold text-[var(--color-danger)] underline" onClick={async () => { await syncAll(); load(); }}>
              Sync failed — tap to retry
            </button>
          )}
          <div className="flex gap-2">
            {job.status !== 'in_progress' && job.status !== 'waiting_parts' && job.status !== 'waiting_customer' && (
              <button className="btn btn-outline flex-1" onClick={() => queueStatus('in_progress')}>
                Start visit
              </button>
            )}
            <button className="btn btn-primary flex-1 !min-h-12 text-base" onClick={() => queueStatus('completed')}>
              Complete visit
            </button>
          </div>
          <p className="mt-1 text-center text-[10px] text-[var(--color-ink-soft)]">
            Unsynced records live only on this phone. If the phone is lost or storage cleared, they are lost — sync when you have signal.
          </p>
        </div>
      )}
      <p className="px-4 pb-4 text-xs text-[var(--color-ink-soft)]">Scheduled {formatDate(job.scheduled_date)}{job.scheduled_time ? ` ${job.scheduled_time}` : ''}</p>
    </div>
  );
}