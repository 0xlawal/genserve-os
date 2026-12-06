import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from './api';

export type Theme = 'light' | 'dark' | 'system';

interface ThemeState {
  theme: Theme;
  effective: 'light' | 'dark';
  setTheme: (t: Theme) => void;
  cycle: () => void;
}

const ThemeContext = createContext<ThemeState>(null as unknown as ThemeState);
export const useTheme = () => useContext(ThemeContext);

const KEY = 'genserve_theme';

function systemDark(): boolean {
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function apply(theme: Theme): 'light' | 'dark' {
  const dark = theme === 'dark' || (theme === 'system' && systemDark());
  document.documentElement.classList.toggle('dark', dark);
  return dark ? 'dark' : 'light';
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(() => (localStorage.getItem(KEY) as Theme) || 'system');
  const [effective, setEffective] = useState<'light' | 'dark'>(() => apply((localStorage.getItem(KEY) as Theme) || 'system'));

  useEffect(() => {
    setEffective(apply(theme));
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => { if ((localStorage.getItem(KEY) as Theme || 'system') === 'system') setEffective(apply('system')); };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [theme]);

  const setTheme = (t: Theme) => {
    localStorage.setItem(KEY, t);
    setThemeState(t);
    // Persist to the account so the same phone/office shows the same theme.
    api('/api/auth/theme', { method: 'PATCH' as never, body: { theme: t } }).catch(() => undefined);
  };

  const cycle = () => setTheme(theme === 'light' ? 'dark' : theme === 'dark' ? 'system' : 'light');

  return <ThemeContext.Provider value={{ theme, effective, setTheme, cycle }}>{children}</ThemeContext.Provider>;
}

/** Small toggle used in both office and mobile headers. */
export function ThemeToggle() {
  const { theme, cycle } = useTheme();
  const label = theme === 'system' ? 'Theme: system' : theme === 'dark' ? 'Theme: dark' : 'Theme: light';
  return (
    <button
      className="btn btn-outline !min-h-0 !px-3 !py-1.5 text-xs"
      onClick={cycle}
      aria-label={`${label} — click to change`}
      title={label}
    >
      {theme === 'system' ? '◐' : theme === 'dark' ? '●' : '○'}
    </button>
  );
}