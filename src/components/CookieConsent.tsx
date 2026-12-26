import { useEffect, useState } from "react";
import { Cookie } from "lucide-react";
import { useLocation } from "react-router-dom";
import { readCookie, writeCookie, eraseCookie } from "../lib/data";

const CONSENT_KEY = "zorva:consent";

interface Consent {
  essential: boolean;
  preferences: boolean;
  analytics: boolean;
  decided: boolean;
}

const DEFAULT_CONSENT: Consent = {
  essential: true,
  preferences: false,
  analytics: false,
  decided: false,
};

/**
 * Clear cookie-consent mechanism. Essential cookies are always on;
 * preference and analytics cookies require consent. Users can revisit
 * these choices from their dashboard preferences.
 */
export default function CookieConsent() {
  const { pathname } = useLocation();
  const onAuthRoute =
    pathname.startsWith("/login") ||
    pathname.startsWith("/register") ||
    pathname.startsWith("/onboarding");
  const [consent, setConsent] = useState<Consent | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const stored = readCookie(CONSENT_KEY);
    if (stored) {
      try {
        const c = JSON.parse(stored) as Consent;
        setConsent(c);
        setOpen(false);
        return;
      } catch {
        /* fall through */
      }
    }
    setConsent(DEFAULT_CONSENT);
    setOpen(true);
  }, []);

  const apply = (c: Consent) => {
    writeCookie(CONSENT_KEY, JSON.stringify(c), 365);
    setConsent(c);
    setOpen(false);
    if (c.preferences && c.analytics) {
      writeCookie("zorva:prefs", readCookie("zorva:prefs") || "{}", 90);
    }
  };

  const acceptAll = () =>
    apply({ essential: true, preferences: true, analytics: true, decided: true });
  const saveChoices = () =>
    apply({ ...consent!, decided: true });

  if (!consent) return null;

  if (!open) {
    // Keep the reopen pill off auth forms (it overlapped the submit button);
    // preferences can be revisited from anywhere else in the app.
    if (onAuthRoute) return null;
    return (
      <button className="cookie-reopen" onClick={() => setOpen(true)} aria-label="Cookie preferences">
        <Cookie size={16} />
      </button>
    );
  }

  return (
    <div className="cookie-overlay">
      <div className="cookie-card">
        <div className="cookie-head">
          <span className="cookie-icon"><Cookie size={18} /></span>
          <div>
            <h2 className="cookie-title">Cookie preferences</h2>
            <p className="cookie-sub">
              Essential cookies keep ZORVA working. You choose the rest.
            </p>
          </div>
        </div>

        <div className="cookie-row">
          <div>
            <span className="cookie-row-name">Essential</span>
            <span className="cookie-row-desc">Required for login and the reading session.</span>
          </div>
          <span className="cookie-on">Always on</span>
        </div>

        <label className="cookie-row">
          <div>
            <span className="cookie-row-name">Preferences</span>
            <span className="cookie-row-desc">Remember your reading theme and mode.</span>
          </div>
          <input
            type="checkbox"
            checked={consent.preferences}
            onChange={(e) => setConsent({ ...consent, preferences: e.target.checked })}
          />
        </label>

        <label className="cookie-row">
          <div>
            <span className="cookie-row-name">Analytics</span>
            <span className="cookie-row-desc">Help improve recommendations. Never required.</span>
          </div>
          <input
            type="checkbox"
            checked={consent.analytics}
            onChange={(e) => setConsent({ ...consent, analytics: e.target.checked })}
          />
        </label>

        <div className="cookie-actions">
          <button className="cookie-ghost" onClick={() => eraseCookie(CONSENT_KEY)}>
            Reset
          </button>
          <button className="cookie-primary" onClick={saveChoices}>Save choices</button>
          <button className="cookie-solid" onClick={acceptAll}>Accept all</button>
        </div>
      </div>
    </div>
  );
}
