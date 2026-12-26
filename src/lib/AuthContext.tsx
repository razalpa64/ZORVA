import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { supabase } from "./store";
import {
  AuthUser,
  AuthResult,
  getSession,
  logout as doLogout,
  register as doRegister,
  refreshUser,
  signInWithUsername,
  setSession,
} from "./auth";

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  isAdmin: boolean;
  signIn: (u: string, p: string) => Promise<AuthResult>;
  signUp: (u: string, e: string, p: string) => Promise<AuthResult>;
  logout: () => Promise<void>;
  setUser: (u: AuthUser) => void;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUserState] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const u = await getSession();
      if (!cancelled) {
        setUserState(u);
        setLoading(false);
      }
    })();

    // Keep React state in sync with the real Supabase session: token
    // refresh, sign-in on another tab, and server-side sign-out all flow
    // through here. Authorization is still re-read from the database.
    if (!supabase) return;
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (cancelled) return;
      if (event === "SIGNED_OUT" || !session?.user) {
        setUserState(null);
        setLoading(false);
        return;
      }
      const fresh = await refreshUser(session.user.id);
      if (!cancelled && fresh) setUserState(fresh);
      setLoading(false);
    });
    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, []);

  const signIn = useCallback(async (username: string, password: string) => {
    const res = await signInWithUsername({ username, password });
    if (res.ok && res.user) {
      // Re-verify role server-side before trusting the session.
      const fresh = await refreshUser(res.user.id);
      if (fresh) {
        setUserState(fresh);
        await setSession(fresh);
      }
    }
    return res;
  }, []);

  const signUp = useCallback(
    async (username: string, email: string, password: string) => {
      const res = await doRegister({ username, email, password });
      if (res.ok && res.user) setUserState(res.user);
      return res;
    },
    []
  );

  const logout = useCallback(async () => {
    await doLogout();
    setUserState(null);
  }, []);

  const setUser = useCallback((u: AuthUser) => setUserState(u), []);

  const refresh = useCallback(async () => {
    if (!user) return;
    const fresh = await refreshUser(user.id);
    if (fresh) {
      setUserState(fresh);
      await setSession(fresh);
    }
  }, [user]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      isAdmin: user?.role === "admin",
      signIn,
      signUp,
      logout,
      setUser,
      refresh,
    }),
    [user, loading, signIn, signUp, logout, setUser, refresh]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
