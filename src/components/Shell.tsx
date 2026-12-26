import { Link, useNavigate } from "react-router-dom";
import { BookOpen, LogIn, User as UserIcon } from "lucide-react";
import { useAuth } from "../lib/AuthContext";
import { getPreferences } from "../lib/data";
import type { ReadingPreferences } from "../lib/data";

/**
 * Public site chrome. The admin interface is deliberately NOT linked here —
 * its existence is not advertised, and access is enforced server-side.
 */
export default function Shell({
  children,
  prefs,
}: {
  children: React.ReactNode;
  prefs: ReadingPreferences | null;
}) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const theme = prefs?.theme || "charcoal";
  const isDark = theme === "charcoal" || theme === "black";

  return (
    <div className={`site-shell ${isDark ? "theme-dark" : "theme-light"}`}>
      <header className="site-header">
        <Link to="/" className="site-brand">
          <BookOpen size={20} />
          <span>Folio</span>
        </Link>
        <nav className="site-nav">
          <Link to="/" className="site-link">Home</Link>
          <Link to="/library" className="site-link">Library</Link>
        </nav>
        <div className="site-auth">
          {user ? (
            <>
              <button
                className="site-link"
                onClick={() => navigate("/dashboard")}
              >
                <UserIcon size={16} /> {user.username}
              </button>
              <button className="site-link" onClick={logout}>Sign out</button>
            </>
          ) : (
            <>
              <Link to="/login" className="site-link">Sign in</Link>
              <Link to="/register" className="site-cta">Get started</Link>
            </>
          )}
        </div>
      </header>

      <main className="site-main">{children}</main>
    </div>
  );
}

// Re-export for convenience so preference consumers can read stored prefs.
export { getPreferences };
