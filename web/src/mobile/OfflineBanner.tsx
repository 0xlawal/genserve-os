import { useEffect, useState } from 'react';

/**
 * Persistent offline banner. Visible without covering the form: it is a fixed
 * strip above the content, and the page pads for it.
 */
export function useOnline(): boolean {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  return online;
}

export default function OfflineBanner({ online, pending }: { online: boolean; pending: number }) {
  if (online) return null;
  return (
    <div className="sticky top-0 z-30 bg-[var(--color-urgent)] px-4 py-2 text-center text-sm font-semibold text-white" role="status">
      No connection — work is saved on this phone, waiting to sync
      {pending > 0 ? ` (${pending} record${pending > 1 ? 's' : ''} queued)` : ''}.
    </div>
  );
}