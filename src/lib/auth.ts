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
  localStorage.setItem(SESSION_KEY, JSON.stringify(user));
}

export function clearSession() {
  localStorage.removeItem(SESSION_KEY);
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
      },
    });
    if (error) return { ok: false, genericError: true };
    // Profile + default role are created by a database trigger (see schema.sql).
    // We treat the account as pending email verification in production.
    return {
      ok: true,
      user: {
        id: authData.user!.id,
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
  if (!username || !password) {
    return { ok: false, genericError: true, error: "Invalid credentials" };
  }

  if (supabase) {
    // Resolve username -> email via the security-definer RPC, then verify
    // the password with Supabase Auth. The email is never exposed to the UI.
    const { data: resolved, error } = await supabase.rpc(
      "resolve_username_auth",
      { p_username: username }
    );
    if (error || !resolved || !resolved.length) {
      // Generic — do not reveal whether the username exists.
      return { ok: false, genericError: true, error: "Invalid credentials" };
    }
    const email = resolved[0].email as string;
    const { data: authData, error: authErr } =
      await supabase.auth.signInWithPassword({ email, password });
    if (authErr || !authData.user) {
      return { ok: false, genericError: true, error: "Invalid credentials" };
    }
    const user = await resolveSupabaseUser(authData.user.id);
    if (!user) return { ok: false, genericError: true };
    await setSession(user);
    return { ok: true, user };
  }

  const res = await local!.signInWithUsername({ username, password });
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
