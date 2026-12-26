import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, MailCheck } from "lucide-react";
import { useAuth } from "../lib/AuthContext";
import {
  validateEmail,
  validatePassword,
  validateUsername,
} from "../lib/auth";
import AuthVisual from "../components/AuthVisual";

/**
 * Registration for ordinary readers. Generic auth errors prevent account
 * enumeration — we never reveal whether an email/username already exists.
 */
export default function Register() {
  const { signUp } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(false);
  // After a Supabase email rate-limit error, every retry sends another
  // confirmation email and burns the project's tiny hourly quota.
  // Cool the button down for 60s so impatient clicking can't make it worse.
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const cooling = now < cooldownUntil;

  useEffect(() => {
    if (!cooling) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [cooling]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || Date.now() < cooldownUntil) return; // no double-sends
    setError(null);

    const uErr = validateUsername(username.trim());
    if (uErr) return setError(uErr);
    const eErr = validateEmail(email.trim());
    if (eErr) return setError(eErr);
    const pErr = validatePassword(password);
    if (pErr) return setError(pErr);
    if (password !== confirm) return setError("Passwords do not match.");

    setBusy(true);
    const res = await signUp(username.trim(), email.trim(), password);
    setBusy(false);
    if (!res.ok) {
      const msg = res.error || "Could not create the account. Try again.";
      if (msg.includes("Too many confirmation emails")) {
        setCooldownUntil(Date.now() + 60_000);
        setNow(Date.now());
      }
      setError(msg);
      return;
    }
    if (res.pendingVerification) {
      // Supabase email confirmation is on: no session exists yet.
      setPending(true);
      return;
    }
    navigate("/onboarding");
  };

  const pwStrength = passwordStrength(password);

  return (
    <div className="auth-shell">
      <AuthVisual
        title={
          <>
            Join
            <br />
            Zorva<span className="serif-it">.</span>
          </>
        }
        quote={
          <>
            “Build a shelf that{" "}
            <span className="serif-it">learns what you love</span> to read.”
          </>
        }
        sticker="Your first shelf is free"
      />

      <div className="auth-panel">
        <div className="auth-form-wrap">
          {pending ? (
            <>
              <div className="auth-head">
                <span className="sticker st-sky" style={{ transform: "rotate(-2deg)", marginBottom: 18 }}>
                  <MailCheck size={13} /> Almost there
                </span>
                <h1>
                  Check your inbox<span style={{ color: "var(--accent)" }}>✳</span>
                </h1>
                <p className="auth-sub">
                  We sent a confirmation link to <strong>{email}</strong>. Click it
                  to activate your account, then sign in with your username and
                  password.
                </p>
              </div>
              <Link to="/login" className="btn-pill" style={{ width: "100%" }}>
                Go to sign in <ArrowRight size={16} />
              </Link>
            </>
          ) : (
            <>
              <div className="auth-head">
                <h1>
                  Create account<span style={{ color: "var(--accent)" }}>.</span>
                </h1>
                <p className="auth-sub">
                  Join ZORVA to build your personal library and sync your
                  reading across devices.
                </p>
              </div>

              <form onSubmit={submit} className="auth-form" noValidate>
                <label className="field">
                  <span className="field-label">Username</span>
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Choose a username"
                    autoComplete="username"
                    required
                  />
                </label>

                <label className="field">
                  <span className="field-label">Email</span>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    autoComplete="email"
                    required
                  />
                </label>

                <label className="field">
                  <span className="field-label">Password</span>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 8 characters, with a number"
                    autoComplete="new-password"
                    required
                  />
                  {password && (
                    <div className="pw-strength">
                      <div className="pw-bar">
                        <div
                          className={`pw-bar-fill s${pwStrength.level}`}
                          style={{ width: `${pwStrength.pct}%` }}
                        />
                      </div>
                      <span className="pw-label">{pwStrength.label}</span>
                    </div>
                  )}
                </label>

                <label className="field">
                  <span className="field-label">Confirm password</span>
                  <input
                    type="password"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    placeholder="Re-enter your password"
                    autoComplete="new-password"
                    required
                  />
                </label>

                {error && (
                  <div className="auth-error" role="alert">
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  className="auth-submit"
                  disabled={busy || cooling}
                >
                  {busy
                    ? "Creating account…"
                    : cooling
                      ? `Email limit — wait ${Math.max(1, Math.ceil((cooldownUntil - now) / 1000))}s`
                      : "Create account"}
                  {!busy && !cooling && <ArrowRight size={17} />}
                </button>
              </form>

              <p className="auth-foot">
                Already have an account?{" "}
                <Link to="/login" className="auth-link">
                  Sign in
                </Link>
              </p>
              <p className="auth-fineprint">
                Passwords are hashed by Supabase Auth · Never stored in the app database
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function passwordStrength(p: string): {
  level: 0 | 1 | 2 | 3;
  pct: number;
  label: string;
} {
  let score = 0;
  if (p.length >= 8) score++;
  if (/[A-Z]/.test(p) && /[a-z]/.test(p)) score++;
  if (/[0-9]/.test(p)) score++;
  if (/[^a-zA-Z0-9]/.test(p) || p.length >= 12) score++;
  const level = Math.min(3, score) as 0 | 1 | 2 | 3;
  const labels = ["", "Weak", "Fair", "Strong"];
  return { level, pct: (score / 4) * 100, label: labels[level] };
}
