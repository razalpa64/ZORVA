import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * ZORVA — Supabase browser client (Vite SPA edition).
 *
 * This app is a Vite + React single-page app, NOT Next.js, so the correct
 * secure integration is `@supabase/supabase-js` directly:
 *
 * • The PUBLISHABLE key (sb_publishable_…) is public by design. It ships in
 *   the browser bundle and identifies the project + anon role. Real security
 *   comes from Row Level Security policies in Postgres (see
 *   `sql/zorva-setup.sql`) — never from hiding this key.
 * • The SECRET (service-role) key and the database password must NEVER be
 *   present in frontend code, env files committed to git, or this client.
 *   They are used only server-side (Edge Functions / a backend) or in the
 *   Supabase SQL editor.
 * • Sessions persist in localStorage and auto-refresh via Supabase Auth.
 *   Authorization (roles) is always re-verified against the database.
 */

const url =
  (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || undefined;

// Accept the new publishable key name, falling back to the legacy anon key name.
const publishableKey =
  (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim() ||
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ||
  undefined;

export const isSupabaseConfigured = Boolean(url && publishableKey);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(url!, publishableKey!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        storageKey: "zorva-auth",
      },
    })
  : null;
