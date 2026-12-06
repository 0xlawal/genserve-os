import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const user = await login(email, password);
      navigate(user.role === 'technician' ? '/m' : '/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <h1 className="text-2xl font-bold text-[var(--color-brand)]">GenServe<span className="text-[var(--color-ink)]"> OS</span></h1>
        <p className="mt-1 text-sm text-[var(--color-ink-soft)]">
          Every generator your team services: history, due date, technician, report.
        </p>
        <form onSubmit={submit} className="card mt-6 space-y-4 p-6">
          {error && (
            <p className="rounded-md bg-[var(--color-danger-soft)] px-3 py-2 text-sm font-medium text-[var(--color-danger)]" role="alert">
              {error}
            </p>
          )}
          <div>
            <span className="label">Email</span>
            <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required />
          </div>
          <div>
            <span className="label">Password</span>
            <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
          </div>
          <button className="btn btn-primary w-full" disabled={busy}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
        <p className="mt-4 text-xs text-[var(--color-ink-soft)]">
          Demo workspace: owner@demo.genserve.test / dispatch@demo.genserve.test / tech@demo.genserve.test — password demo-pass-1234
        </p>
      </div>
    </div>
  );
}