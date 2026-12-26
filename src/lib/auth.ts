import { supabase, local, isSupabaseConfigured } from "./store";

export interface AuthUser {
  id: string;
  username: string;
  email: string;
  displayName?: string;
  role: "user" | "admin";
  onboardingCompleted: boolean;
  personalizationEnabled: boolean;
  accountStatus: "active" | "suspended";
}

const SESSION_KEY = "folio:session";

export interface AuthResult {
  ok: boolean;
  user?: AuthUser;
  genericError?: boolean;
  error?: string;
  /** Supabase email confirmation is pending — no session exists yet. */
  pendingVerification?: boolean;
}

/* ------------------------------------------------------------------ */
/* Session (browser-level only — never the source of authorization).    */
/* The authoritative role comes from the server/DB on each check.      */
/* ------------------------------------------------------------------ */

export async function getSession(): Promise<AuthUser | null> {
  if (supabase) {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return null;
    return await resolveSupabaseUser(user.id);
  }
  const raw = localStorage.getItem(SESSION_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as AuthUser;
  } catch {
    return null;
  }
}

export async function setSession(user: AuthUser) {
  if (supabase) return; // Supabase Auth persists the session securely itself.
  localStorage.setItem(SESSION_KEY, JSON.stringify(user));
}

export function clearSession() {
  localStorage.removeItem(SESSION_KEY);
}


/** Map raw Supabase Auth errors to safe, actionable messages.
 *  Enumeration-sensitive cases stay generic; operational cases (email
 *  rate limits, password policy, missing schema, network) are specific
 *  so a misconfigured deployment is diagnosable from the UI. */
function friendlyAuthError(
  error: { message?: string; code?: string; status?: number } | null,
  context: "signup" | "login"
): string {
  if (import.meta.env.DEV) console.error("[zorva auth]", error);
  const msg = (error?.message || "").toLowerCase();
  const code = (error?.code || "").toLowerCase();

  if (
    msg.includes("schema cache") ||
    msg.includes("could not find the function") ||
    code === "pgrst202" ||
    code === "42883"
  ) {
    return "Database setup is incomplete: run sql/zorva-setup.sql in the Supabase SQL Editor, then try again.";
  }
  if (msg.includes("rate limit") && msg.includes("email")) {
    return "Too many confirmation emails were just sent. Wait about an hour, or (for quick setup) turn off “Confirm email” under Supabase → Authentication → Providers → Email.";
  }
  if (msg.includes("confirmation email") || msg.includes("sending confirmation") || msg.includes("error sending")) {
    return "Your account may have been created but the confirmation email failed to send. In Supabase → Authentication → Providers → Email, either configure SMTP or turn off “Confirm email” during setup, then try again.";
  }
  if (msg.includes("not confirmed")) {
    return "Your email isn't confirmed yet. Open the confirmation link in your inbox, then sign in.";
  }
  if (msg.includes("password")) {
    // Password-policy rejections (length, leaked-password check, etc.)
    // are safe to echo: they describe the attempted password itself.
    return error?.message || "That password was rejected. Choose a longer one with a number and a symbol.";
  }
  if (msg.includes("already") && (msg.includes("registered") || msg.includes("exists"))) {
    return context === "signup"
      ? "Could not create the account. If you already have one, sign in instead."
      : "Invalid username or password.";
  }
  if (msg.includes("captcha")) {
    return "Bot check failed. Refresh the page and try again.";
  }
  if (msg.includes("invalid email") || msg.includes("email address") && msg.includes("invalid")) {
    return "That email address doesn't look valid.";
  }
  if (msg.includes("fetch") || msg.includes("network")) {
    return "Couldn't reach the server. Check your connection and that VITE_SUPABASE_URL is correct, then try again.";
  }
  return context === "signup"
    ? "Could not create the account. Try again in a moment."
    : "Invalid username or password.";
}

/* ------------------------------------------------------------------ */
/* Registration. Email-verified in production; the local store simulates */
/* a verified account so the flow is testable end-to-end.              */
/* ------------------------------------------------------------------ */

export async function register({
  username,
  email,
  password,
}: {
  username: string;
  email: string;
  password: string;
}): Promise<AuthResult> {
  const usernameErr = validateUsername(username);
  if (usernameErr) return { ok: false, error: usernameErr };
  const emailErr = validateEmail(email);
  if (emailErr) return { ok: false, error: emailErr };
  const pwErr = validatePassword(password);
  if (pwErr) return { ok: false, error: pwErr };

  if (supabase) {
    // Supabase: create the auth identity, then the profile + role in the DB.
    const { data: authData, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { username, display_name: username },
        emailRedirectTo: `${window.location.origin}/login`,
      },
    });
    if (error || !authData.user)
      return { ok: false, genericError: true, error: friendlyAuthError(error, "signup") };
    // Profile + default role are created by a database trigger on
    // auth.users insert (see sql/zorva-setup.sql), using the username we
    // pass through auth metadata.
    if (!authData.session) {
      // Email confirmation is enabled: Supabase has NOT created a session.
      // The user must confirm their email before signing in — be honest
      // about it instead of pretending they are logged in.
      return { ok: true, pendingVerification: true };
    }
    const realUser = await resolveSupabaseUser(authData.user.id);
    return {
      ok: true,
      user: realUser ?? {
        id: authData.user.id,
        username,
        email,
        role: "user",
        onboardingCompleted: false,
        personalizationEnabled: true,
        accountStatus: "active",
      },
    };
  }

  const res = await local!.signUp({ username, email, password });
  if (!res.ok) return { ok: false, genericError: true };
  const u = res.user!;
  const user: AuthUser = {
    id: u.id,
    username: u.username,
    email: u.email,
    role: u.role,
    onboardingCompleted: u.onboardingCompleted,
    personalizationEnabled: u.personalizationEnabled,
    accountStatus: u.accountStatus,
  };
  await setSession(user);
  return { ok: true, user };
}

/* ------------------------------------------------------------------ */
/* Username-based login. Generic errors prevent enumeration.           */
/* ------------------------------------------------------------------ */

export async function signInWithUsername({
  username,
  password,
}: {
  username: string;
  password: string;
}): Promise<AuthResult> {
  // The login field accepts a username OR an email address. Typing the
  // email into a username-only lookup never matches a username row, so
  // users who (naturally) type their email always saw "Invalid
  // credentials" even with the correct password.
  const identifier = username.trim().toLowerCase();
  if (!identifier || !password) {
    return { ok: false, genericError: true, error: "Invalid credentials" };
  }

  if (supabase) {
    let email: string | null = null;
    if (identifier.includes("@")) {
      // Email pasted/typed directly — sign in with it as-is.
      email = identifier;
    } else {
      // Resolve username -> email via the security-definer RPC, then verify
      // the password with Supabase Auth. The email is never exposed to the UI.
      const { data: resolved, error } = await supabase.rpc(
        "resolve_username_auth",
        { p_username: identifier }
      );
      if (error) {
        // Missing function/schema = setup problem, safe & vital to surface.
        const em = friendlyAuthError(error, "login");
        if (em !== "Invalid username or password.")
          return { ok: false, genericError: true, error: em };
        return { ok: false, genericError: true, error: "Invalid credentials" };
      }
      if (!resolved || !resolved.length) {
        // Generic — do not reveal whether the username exists.
        return { ok: false, genericError: true, error: "Invalid credentials" };
      }
      email = resolved[0].email as string;
    }
    const { data: authData, error: authErr } =
      await supabase.auth.signInWithPassword({ email, password });
    if (authErr || !authData.user) {
      const em = friendlyAuthError(authErr, "login");
      return {
        ok: false,
        genericError: true,
        error: em === "Invalid username or password." ? "Invalid credentials" : em,
      };
    }
    const user = await resolveSupabaseUser(authData.user.id);
    if (!user) return { ok: false, genericError: true };
    await setSession(user);
    return { ok: true, user };
  }

  const res = await local!.signInWithUsername({ username: identifier, password });
  if (!res.ok) return { ok: false, genericError: true, error: "Invalid credentials" };
  const u = res.user!;
  const user: AuthUser = {
    id: u.id,
    username: u.username,
    email: u.email,
    displayName: u.displayName,
    role: u.role,
    onboardingCompleted: u.onboardingCompleted,
    personalizationEnabled: u.personalizationEnabled,
    accountStatus: u.accountStatus,
  };
  await setSession(user);
  return { ok: true, user };
}

/* ------------------------------------------------------------------ */
/* Password reset — resolves username server-side and emails a reset    */
/* link. Always reports the same generic outcome (no enumeration).      */
/* ------------------------------------------------------------------ */

export async function requestPasswordReset(username: string): Promise<void> {
  const u = username.trim();
  if (!u || !supabase) return;
  try {
    let email: string | null = null;
    if (u.includes("@")) {
      email = u.toLowerCase();
    } else {
      const { data } = await supabase.rpc("resolve_username_auth", {
        p_username: u,
      });
      email = (data?.[0]?.email as string | undefined) || null;
    }
    if (email) {
      await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/login`,
      });
    }
  } catch {
    /* generic outcome either way */
  }
}

/* ------------------------------------------------------------------ */
/* Logout — invalidate session + server session.                        */
/* ------------------------------------------------------------------ */

export async function logout(): Promise<void> {
  if (supabase) await supabase.auth.signOut();
  clearSession();
}

/* ------------------------------------------------------------------ */
/* Role verification — always server-side. The frontend never decides.  */
/* ------------------------------------------------------------------ */

export async function verifyAdmin(userId: string): Promise<boolean> {
  if (supabase) {
    const { data, error } = await supabase.rpc("is_admin");
    if (error) return false;
    return data === true;
  }
  const u = await local!.getUserById(userId);
  return u?.role === "admin";
}

export async function refreshUser(userId: string): Promise<AuthUser | null> {
  if (supabase) return resolveSupabaseUser(userId);
  const u = await local!.getUserById(userId);
  if (!u) return null;
  return {
    id: u.id,
    username: u.username,
    email: u.email,
    displayName: u.displayName,
    role: u.role,
    onboardingCompleted: u.onboardingCompleted,
    personalizationEnabled: u.personalizationEnabled,
    accountStatus: u.accountStatus,
  };
}

async function resolveSupabaseUser(id: string): Promise<AuthUser | null> {
  const { data } = await supabase!
    .from("profiles")
    .select("id, username, display_name, avatar_url, onboarding_completed, personalization_enabled, account_status")
    .eq("id", id)
    .maybeSingle();
  if (!data) return null;
  const p = data as Record<string, unknown>;
  const { data: roles } = await supabase!
    .from("user_roles")
    .select("role")
    .eq("user_id", id);
  const role =
    (roles?.find((r) => r.role === "admin") ? "admin" : "user") as
      | "user"
      | "admin";
  return {
    id,
    username: p.username as string,
    email: "", // never fetched into the client object
    displayName: p.display_name as string | undefined,
    role,
    onboardingCompleted: p.onboarding_completed as boolean,
    personalizationEnabled: p.personalization_enabled as boolean,
    accountStatus: p.account_status as "active" | "suspended",
  };
}

/* ------------------------------------------------------------------ */
/* Onboarding completion — persisted server-side in Supabase mode so the  */
/* flag survives across devices (RLS allows updating your own profile).  */
/* ------------------------------------------------------------------ */

export async function completeOnboarding(userId: string): Promise<void> {
  if (supabase) {
    await supabase
      .from("profiles")
      .update({ onboarding_completed: true })
      .eq("id", userId);
    return;
  }
  await local!.updateProfile(userId, { onboardingCompleted: true });
}

/* ------------------------------------------------------------------ */
/* Validation helpers                                                  */
/* ------------------------------------------------------------------ */

export function validateUsername(u: string): string | null {
  if (!u || u.length < 3) return "Username must be at least 3 characters.";
  if (!/^[a-zA-Z0-9_.-]+$/.test(u))
    return "Username may only contain letters, numbers, dot, dash, and underscore.";
  if (u.length > 32) return "Username must be at most 32 characters.";
  return null;
}

export function validateEmail(e: string): string | null {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return "Enter a valid email address.";
  return null;
}

export function validatePassword(p: string): string | null {
  if (p.length < 8) return "Password must be at least 8 characters.";
  if (!/[a-zA-Z]/.test(p)) return "Password must include letters.";
  if (!/[0-9]/.test(p)) return "Password must include numbers.";
  return null;
}

export { isSupabaseConfigured };
