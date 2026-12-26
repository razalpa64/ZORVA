import { useEffect, useState } from "react";
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  useLocation,
} from "react-router-dom";
import { AuthProvider, useAuth } from "./lib/AuthContext";
import {
  getPreferences,
  savePreferences,
  readCookie,
  writeCookie,
  type ReadingPreferences,
} from "./lib/data";
import Login from "./pages/Login";
import Register from "./pages/Register";
import Onboarding from "./pages/Onboarding";
import Home from "./pages/Home";
import TitleDetail from "./pages/TitleDetail";
import { PublisherPage, RunPage, VolumePage } from "./pages/CatalogHierarchy";
import CatalogReader from "./pages/CatalogReader";
import LocalReader from "./pages/LocalReader";
import Library, { GenrePage } from "./pages/Library";
import Dashboard from "./pages/Dashboard";
import Admin from "./pages/Admin";
import Shell from "./components/Shell";
import CookieConsent from "./components/CookieConsent";

const CONSENT_KEY = "zorva:consent";

/** Loads and persists preferences for the current user / guest. */
function PreferenceSync({
  userId,
}: {
  userId: string | null;
  prefs: ReadingPreferences | undefined;
}) {
  useEffect(() => {
    // merge guest cookie prefs into account on login without clobbering
    if (userId) {
      const cookie = readCookie("zorva:prefs") || readCookie("folio:prefs");
      if (cookie) {
        try {
          const guest = JSON.parse(cookie) as Partial<ReadingPreferences>;
          savePreferences(userId, guest);
        } catch {
          /* ignore */
        }
      }
    }
  }, [userId]);
  return null;
}

/** Route guard for admin — re-verified, never trusts the frontend alone. */
function AdminRoute({ children }: { children: React.ReactNode }) {
  const { user, isAdmin, loading } = useAuth();
  const location = useLocation();
  if (loading) return <div className="page-loading">Verifying access</div>;
  if (!user) return <Navigate to="/login" state={{ from: location }} replace />;
  if (!isAdmin) return <Navigate to="/" replace />;
  return <>{children}</>;
}

/** Route guard for account routes. */
function AccountRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="page-loading">Loading</div>;
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

/**
 * Keyed route wrapper: every navigation re-mounts with a soft rise/fade
 * so page changes feel like turning to a new spread. Scroll resets to top.
 */
function Routed({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation();
  useEffect(() => {
    document
      .querySelector(".site-main")
      ?.scrollTo({ top: 0, behavior: "auto" });
    window.scrollTo({ top: 0 });
  }, [pathname]);
  return (
    <div className="route-enter" key={pathname}>
      {children}
    </div>
  );
}

function AppRoutes() {
  const { user, loading } = useAuth();
  const [prefs, setPrefs] = useState<ReadingPreferences | null>(null);

  useEffect(() => {
    getPreferences(user?.id ?? null).then((p) => {
      setPrefs(p);
      writeCookie("zorva:prefs", JSON.stringify(p), 90);
    });
  }, [user]);

  const loggedIn = Boolean(user) && !loading;

  return (
    <>
      <PreferenceSync userId={user?.id ?? null} prefs={prefs ?? undefined} />
      <Routes>
        <Route
          path="/login"
          element={loggedIn ? <Navigate to="/" replace /> : <Login />}
        />
        <Route
          path="/register"
          element={loggedIn ? <Navigate to="/" replace /> : <Register />}
        />
        <Route
          path="/onboarding"
          element={
            <AccountRoute>
              <Routed>
                <Onboarding />
              </Routed>
            </AccountRoute>
          }
        />
        <Route
          path="/dashboard"
          element={
            <AccountRoute>
              <Dashboard />
            </AccountRoute>
          }
        />
        <Route
          path="/admin/*"
          element={
            <AdminRoute>
              <Admin />
            </AdminRoute>
          }
        />
        <Route
          path="/"
          element={
            <Shell prefs={prefs}>
              <Routed>
                <Home />
              </Routed>
            </Shell>
          }
        />
        <Route
          path="/library"
          element={
            <Shell prefs={prefs}>
              <Routed>
                <Library />
              </Routed>
            </Shell>
          }
        />
        <Route
          path="/genre/:genreId"
          element={
            <Shell prefs={prefs}>
              <Routed>
                <GenrePage />
              </Routed>
            </Shell>
          }
        />
        <Route
          path="/title/:slug"
          element={
            <Shell prefs={prefs}>
              <Routed>
                <TitleDetail />
              </Routed>
            </Shell>
          }
        />
        <Route
          path="/publisher/:publisherId"
          element={
            <Shell prefs={prefs}>
              <Routed>
                <PublisherPage />
              </Routed>
            </Shell>
          }
        />
        <Route
          path="/run/:seriesId"
          element={
            <Shell prefs={prefs}>
              <Routed>
                <RunPage />
              </Routed>
            </Shell>
          }
        />
        <Route
          path="/volume/:volumeId"
          element={
            <Shell prefs={prefs}>
              <Routed>
                <VolumePage />
              </Routed>
            </Shell>
          }
        />
        <Route path="/read/local" element={<LocalReader />} />
        <Route path="/read/:issueId" element={<CatalogReader />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <AppRoutes />
        <CookieConsent />
      </BrowserRouter>
    </AuthProvider>
  );
}

export { CONSENT_KEY };
