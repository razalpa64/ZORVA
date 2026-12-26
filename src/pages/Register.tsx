import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, Check } from "lucide-react";
import { useAuth } from "../lib/AuthContext";
import {
  validateEmail,
  validatePassword,
  validateUsername,
} from "../lib/auth";

/**
 * Registration for ordinary users only. Generic auth errors prevent
 * account enumeration — we never reveal whether an email/username exists.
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

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    // Local validation with specific feedback (safe — not enumeration).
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
      // Generic — do not distinguish "taken" from any other failure.
      setError(res.error || "Could not create the account. Try again.");
      return;
    }
    // New users go through onboarding (genre selection) next.
    navigate("/onboarding");
  };

  const pwStrength = passwordStrength(password);

  return (
    <div className="auth-shell">
      <div className="auth-visual">
        <img src="/login-hero.jpg" alt="" className="auth-hero" />
        <div className="auth-visual-grain" />
        <div className="auth-brand">
          <span className="auth-brand-mark">Folio</span>
        </div>
        <blockquote className="auth-quote">
          “Build a shelf that learns what you love to read.”
        </blockquote>
      </div>

      <div className="auth-panel">
        <div className="auth-form-wrap">
          <div className="auth-head">
            <h1 className="display">Create your account</h1>
            <p className="auth-sub">Join Folio to build your personal library.</p>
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
                placeholder="At least 8 characters"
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

            {error && <div className="auth-error">{error}</div>}

            <button type="submit" className="auth-submit" disabled={busy}>
              {busy ? "Creating account…" : "Create account"}
              {!busy && <ArrowRight size={17} />}
            </button>
          </form>

          <p className="auth-foot">
            Already have an account?{" "}
            <Link to="/login" className="auth-link">
              Sign in
            </Link>
          </p>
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

export { Check };
