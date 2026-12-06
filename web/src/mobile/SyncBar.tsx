import { useEffect, useState } from 'react';
import { syncAll, type PushResult } from './syncQueue';
import { useOnline } from './OfflineBanner';

/**
 * Honest sync state. Never shows a cloud checkmark before the server confirms.
 */
export default function SyncBar({ onSynced }: { onSynced?: () => void }) {
  const online = useOnline();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PushResult | null>(null);

  useEffect(() => {
    if (online && !busy) {
      setBusy(true);
      syncAll()
        .then((r) => { if (r) { setResult(r); onSynced?.(); } })
        .finally(() => setBusy(false));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online]);

  if (!online) return null;
  if (busy) return <div className="px-4 py-2 text-center text-sm font-medium text-[var(--color-ink-soft)]" role="status">Syncing…</div>;
  if (!result) return null;

  const failedCount = result.failed.length;
  const conflictCount = result.conflicts.length;
  return (
    <div className={`px-4 py-2 text-center text-sm font-medium ${failedCount ? 'bg-[var(--color-danger-soft)] text-[var(--color-danger)]' : 'text-[var(--color-brand-dark)]'}`} role="status">
      {failedCount === 0 && conflictCount === 0 && `Synced — ${result.applied.length + result.alreadyApplied.length} record(s) confirmed by the office server.`}
      {failedCount > 0 && (
        <>
          {failedCount} record(s) failed to sync. Your office has been notified via the conflict log.
          {' '}<button className="font-bold underline" onClick={() => { setBusy(true); syncAll().then((r) => r && setResult(r)).finally(() => setBusy(false)); }}>Retry now</button>
        </>
      )}
      {conflictCount > 0 && failedCount === 0 && `${conflictCount} edit(s) reached the server but conflict with office changes — the office will resolve them; nothing was lost.`}
    </div>
  );
}