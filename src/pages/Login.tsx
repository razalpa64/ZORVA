import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, Eye, EyeOff } from "lucide-react";
import { useAuth } from "../lib/AuthContext";
import { readCookie, writeCookie } from "../lib/data";
import { requestPasswordReset } from "../lib/auth";
import AuthVisual from "../components/AuthVisual";

/**
 * The single login page for everyone — readers and administrators alike.
 * There is no admin button and no mention of admin privileges; the
 * server-verified role (from the database) decides the destination.
 */
export default function Login() {
  const { signIn } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetCooldownUntil, setResetCooldownUntil] = useState(0);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const resetCooling = nowTick < resetCooldownUntil;

  useEffect(() => {
    if (!resetCooling) return;
    const id = window.setInterval(() => setNowTick(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [resetCooling]);

  useEffect(() => {
    const remembered = readCookie("zorva:remember") || readCookie("folio:remember");
    if (remembered) setUsername(remembered);
  }, []);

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
    if (remember) writeCookie("zorva:remember", username.trim(), 30);
    const u = res.user!;
    if (u.role === "admin") navigate("/admin", { replace: true });
    else if (!u.onboardingCompleted) navigate("/onboarding", { replace: true });
    else navigate("/", { replace: true });
  };

  return (
    <div className="auth-shell">
      <AuthVisual
        title={
          <>
            Welcome
            <br />
            back<span className="serif-it">.</span>
          </>
        }
        quote={
          <>
            “Every page turn should feel like{" "}
            <span className="serif-it">opening a real book</span> — spine, shadow
            and all.”
          </>
        }
        sticker="Pick up where you left off"
      />

      <div className="auth-panel">
        <div className="auth-form-wrap">
          <div className="auth-head">
            <h1>
              Sign in<span style={{ color: "var(--accent)" }}>✳</span>
            </h1>
            <p className="auth-sub">
              Use your username or email and your password to return to your shelf.
            </p>
          </div>

          <form onSubmit={submit} className="auth-form" noValidate>
            <label className="field">
              <span className="field-label">Username or email</span>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Username or email"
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
              <button
                type="button"
                className="auth-link"
                style={{ background: "none", border: "none", padding: 0, font: "inherit" }}
                disabled={resetBusy || resetCooling}
                onClick={async () => {
                  if (resetBusy || resetCooling) return;
                  if (!username.trim()) {
                    setError("Type your username or email above first, then tap “Forgot password?”.");
                    return;
                  }
                  setResetBusy(true);
                  await requestPasswordReset(username);
                  setResetBusy(false);
                  // Reset emails share the same hourly quota — don't let
                  // repeated taps burn it.
                  setResetCooldownUntil(Date.now() + 60_000);
                  setNowTick(Date.now());
                  setNotice(
                    "If that account exists, a password-reset link is on its way."
                  );
                }}
              >
                Forgot password?
              </button>
            </div>

            {error && (
              <div className="auth-error" role="alert">
                {error}
              </div>
            )}
            {notice && (
              <div className="auth-error is-ok" role="status">
                {notice}
              </div>
            )}

            <button type="submit" className="auth-submit" disabled={busy}>
              {busy ? "Signing in…" : "Sign in"}
              {!busy && <ArrowRight size={17} />}
            </button>
          </form>

          <p className="auth-foot">
            New to ZORVA?{" "}
            <Link to="/register" className="auth-link">
              Create an account
            </Link>
          </p>
          <p className="auth-fineprint">
            Secured by Supabase Auth · Row-level security on every table
          </p>
        </div>
      </div>
    </div>
  );
}
