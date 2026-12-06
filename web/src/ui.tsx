import type { ReactNode } from 'react';

/** Shared UI atoms. Status is always text + colour, never colour alone. */

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex items-center gap-3 py-8 text-[var(--color-ink-soft)]" role="status">
      <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-[var(--color-brand)] border-t-transparent" />
      {label}
    </div>
  );
}

export function ErrorNote({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="card border-l-4 !border-l-[var(--color-danger)] p-4" role="alert">
      <p className="font-semibold text-[var(--color-danger)]">Something went wrong</p>
      <p className="mt-1 text-sm text-[var(--color-ink-soft)]">{message}</p>
      {onRetry && (
        <button className="btn btn-outline mt-3" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="card p-8 text-center">
      <p className="font-semibold">{title}</p>
      {hint && <p className="mx-auto mt-2 max-w-md text-sm text-[var(--color-ink-soft)]">{hint}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export const STATUS_CHIP: Record<string, string> = {
  new: 'chip-info',
  scheduled: 'chip-info',
  in_progress: 'chip-ok',
  waiting_parts: 'chip-warn',
  waiting_customer: 'chip-warn',
  completed: 'chip-ok',
  invoiced: 'chip-ok',
  closed: '',
  cancelled: 'chip-bad',
};

export function statusLabel(status: string): string {
  return status.replace(/_/g, ' ');
}

export function StatusChip({ status }: { status: string }) {
  return <span className={`chip ${STATUS_CHIP[status] ?? ''}`}>{statusLabel(status)}</span>;
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-NG', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** Today/tomorrow strings in the user's own timezone. */
export function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <span className="label">{label}</span>
      {children}
    </div>
  );
}