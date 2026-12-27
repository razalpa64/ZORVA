import { Link, NavLink, useNavigate } from "react-router-dom";
import { Asterisk, LogOut, User as UserIcon } from "lucide-react";
import { useAuth } from "../lib/AuthContext";
import type { ReadingPreferences } from "../lib/data";
import Mascot from "./Mascot";

/**
 * Public site chrome for ZORVA.
 * The admin interface is deliberately NOT linked here — its existence is
 * not advertised, and access is enforced server-side (RLS + role checks).
 */
export default function Shell({
  children,
}: {
  children: React.ReactNode;
  /** Kept for compatibility with App; the public shell uses one editorial theme. */
  prefs?: ReadingPreferences | null;
}) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const linkCls = ({ isActive }: { isActive: boolean }) =>
    `site-link ${isActive ? "is-active" : ""}`;

  return (
    <div className="site-shell">
      <header className="site-header">
        <Link to="/" className="site-brand" aria-label="ZORVA home">
          <span className="brand-star">
            <Asterisk size={26} strokeWidth={2.75} />
          </span>
          ZORVA<sup>®</sup>
        </Link>

        <nav className="site-nav" aria-label="Primary">
          <NavLink to="/" end className={linkCls}>
            Home
          </NavLink>
          <NavLink to="/library" className={linkCls}>
            Library
          </NavLink>
          {user && (
            <NavLink to="/dashboard" className={linkCls}>
              My shelf
            </NavLink>
          )}
        </nav>

        <div className="site-auth">
          {user ? (
            <>
              <button className="site-link" onClick={() => navigate("/dashboard")}>
                <UserIcon size={15} /> {user.username}
              </button>
              <button
                className="site-link"
                onClick={async () => {
                  await logout();
                  navigate("/login");
                }}
              >
                <LogOut size={15} /> Sign out
              </button>
            </>
          ) : (
            <>
              <Link to="/login" className="site-link">
                Sign in
              </Link>
              <Link to="/register" className="site-cta">
                Get started
              </Link>
            </>
          )}
        </div>
      </header>

      <main className="site-main">
        {children}
        <footer className="home-foot" style={{ maxWidth: 1440, marginInline: "auto", paddingInline: 40 }}>
          <Mascot
            variant="sidekick"
            className="foot-mascot"
            bubble="Your shelf awaits!"
          />
          <div className="foot-mark" aria-hidden="true">
            Zorva<span style={{ color: "var(--accent)", WebkitTextStroke: "0px" }}>✳</span>
          </div>
          <div className="home-foot-row">
            <Link to="/library" className="home-foot-link">
              Full library
            </Link>
            <span className="home-foot-sep">·</span>
            <Link to={user ? "/dashboard" : "/login"} className="home-foot-link">
              {user ? "Your shelf" : "Sign in"}
            </Link>
            <span className="home-foot-note">Real page turns — no funny business</span>
          </div>
        </footer>
      </main>
    </div>
  );
}
