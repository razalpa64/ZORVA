import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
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
    (async () => {
      const u = await getSession();
      setUserState(u);
      setLoading(false);
    })();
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
