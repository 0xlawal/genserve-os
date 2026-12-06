import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, getToken, setToken } from './api';

export interface User {
  id: string;
  businessId: string;
  name: string;
  email: string;
  role: 'owner' | 'dispatcher' | 'technician' | 'client';
}
export interface Business {
  id: string;
  name: string;
  timezone: string;
  currency: string;
  is_demo: number;
}

interface AuthState {
  user: User | null;
  business: Business | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<User>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthState>(null as unknown as AuthState);
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [business, setBusiness] = useState<Business | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!getToken()) {
      setLoading(false);
      return;
    }
    api<{ user: User; business: Business }>('/api/auth/me')
      .then((d) => {
        setUser(d.user);
        setBusiness(d.business);
      })
      .catch(() => setToken(null))
      .finally(() => setLoading(false));
  }, []);

  const login = async (email: string, password: string) => {
    const d = await api<{ token: string; user: User }>('/api/auth/login', {
      body: { email, password, device: navigator.userAgent.slice(0, 80) },
    });
    setToken(d.token);
    const me = await api<{ user: User; business: Business }>('/api/auth/me');
    setUser(me.user);
    setBusiness(me.business);
    return d.user;
  };

  const logout = async () => {
    await api('/api/auth/logout', { method: 'POST', body: {} }).catch(() => undefined);
    setToken(null);
    setUser(null);
    setBusiness(null);
  };

  return (
    <AuthContext.Provider value={{ user, business, loading, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}