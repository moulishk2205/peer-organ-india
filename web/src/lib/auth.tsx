import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from './api';

export type Me = {
  id: string;
  kind: 'STAFF' | 'CITIZEN';
  name: string;
  email: string | null;
  phone: string | null;
  roles: string[];
  roleLabels: string[];
  designation: string | null;
  org_id: string | null;
  org_name: string | null;
  org_type: string | null;
  mfa_enabled: boolean;
  mfaRequired: boolean;
  hpr_id: string | null;
  hpr_verified: boolean;
  abha_id: string | null;
  aadhaar_last4: string | null;
  identity_verified_at: string | null;
  preferred_lang: 'en' | 'ta';
};

type Ctx = {
  user: Me | null;
  loading: boolean;
  mfaPending: boolean;
  refresh: () => Promise<void>;
  setUser: (u: Me | null) => void;
  logout: () => Promise<void>;
  can: (...roles: string[]) => boolean;
  stateWide: boolean;
};

const AuthCtx = createContext<Ctx>(null as unknown as Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [mfaPending, setMfaPending] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const r = await api.get<{ user: Me | null; mfaRequired?: boolean }>('/auth/me');
      setUser(r.user);
      setMfaPending(!!r.mfaRequired && !r.user);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const onUnauth = () => setUser(null);
    window.addEventListener('po:unauthorized', onUnauth);
    return () => window.removeEventListener('po:unauthorized', onUnauth);
  }, [refresh]);

  const logout = async () => {
    await api.post('/auth/logout').catch(() => {});
    setUser(null);
  };
  const can = (...roles: string[]) => !!user && user.roles.some((r) => roles.includes(r));
  const stateWide = can('SOTTO_OFFICER', 'SYSTEM_ADMIN');
  return <AuthCtx.Provider value={{ user, loading, mfaPending, refresh, setUser, logout, can, stateWide }}>{children}</AuthCtx.Provider>;
}

export const useAuth = () => useContext(AuthCtx);
