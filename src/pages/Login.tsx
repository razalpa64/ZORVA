import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Eye, EyeOff, LogIn, ArrowRight } from "lucide-react";
import { useAuth } from "../lib/AuthContext";
import { readCookie } from "../lib/data";

/**
 * The single login page for everyone — users and administrators alike.
 * There is no admin button, no admin registration, no mention of admin
 * privileges. Authorization is decided server-side after authentication.
 */
export default function Login() {
  const { signIn } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await signIn(username.trim(), password);
    setBusy(false);
    if (!res.ok) {
      setError(res.error || "Invalid username or password.");
      return;
    }
    // Remember-me toggles cookie retention.
    if (remember) {
      const { writeCookie } = await import("../lib/data");
      writeCookie("folio:remember", username.trim(), 30);
    }
    // Server-verified role determines destination.
    const u = res.user!;
    navigate(u.role === "admin" && !u.onboardingCompleted ? "/admin" : u.role === "admin" ? "/admin" : "/");
  };

  return (
    <div className="auth-shell">
      <div className="auth-visual">
        <img src="/login-hero.jpg" alt="" className="auth-hero" />
        <div className="auth-visual-grain" />
        <div className="auth-brand">
          <span className="auth-brand-mark">Folio</span>
        </div>
        <blockquote className="auth-quote">
          “Every page turn should feel like opening a real book.”
        </blockquote>
      </div>

      <div className="auth-panel">
        <div className="auth-form-wrap">
          <div className="auth-head">
            <h1 className="display">Welcome back</h1>
            <p className="auth-sub">Sign in to return to your shelf.</p>
          </div>

          <form onSubmit={submit} className="auth-form" noValidate>
            <label className="field">
              <span className="field-label">Username</span>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Your username"
                autoComplete="username"
                autoFocus
                required
              />
            </label>

            <label className="field">
              <span className="field-label">Password</span>
              <div className="field-with-action">
                <input
                  type={show ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  autoComplete="current-password"
                  required
                />
                <button
                  type="button"
                  className="field-action"
                  onClick={() => setShow((s) => !s)}
                  aria-label={show ? "Hide password" : "Show password"}
                >
                  {show ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </label>

            <div className="auth-row">
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                />
                <span>Remember me</span>
              </label>
              <a className="auth-link" href="#forgot" onClick={(e) => e.preventDefault()}>
                Forgot password?
              </a>
            </div>

            {error && <div className="auth-error">{error}</div>}

            <button type="submit" className="auth-submit" disabled={busy}>
              {busy ? "Signing in…" : "Sign in"}
              {!busy && <ArrowRight size={17} />}
            </button>
          </form>

          <p className="auth-foot">
            New to Folio?{" "}
            <Link to="/register" className="auth-link">
              Create an account
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}

// Re-exported helper used by Register to pre-fill a remembered username.
export function rememberedUsername(): string {
  return readCookie("folio:remember") || "";
}
