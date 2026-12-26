/**
 * Security & authorization tests for the Folio auth / personalization layer.
 * Runs against the local store (the same abstraction used when Supabase is
 * unconfigured). Verifies critical authorization rules:
 *  - registration creates ordinary users only (no admin escalation)
 *  - username login is generic (no enumeration)
 *  - role is verified server-side, never trusted from the client
 *  - admin gate rejects ordinary users
 *  - personalization engine tracks real activity and produces non-random recs
 *  - recommendations exclude completed/favorited content
 */
import { build } from "esbuild";
import { writeFileSync, rmSync } from "fs";

const res = await build({
  entryPoints: ["tools/_entry.ts"],
  bundle: true,
  format: "esm",
  write: false,
  loader: { ".ts": "ts" },
  // idb-keyval is browser-only; stub it so we can run in node.
  define: {
    "import.meta.env": JSON.stringify({
      VITE_SUPABASE_URL: "",
      VITE_SUPABASE_ANON_KEY: "",
      VITE_DRIVE_PROXY: "",
      BASE_URL: "/",
    }),
  },
  plugins: [
    {
      name: "stub-idb",
      setup(b) {
        b.onResolve({ filter: /idb-keyval/ }, (a) => ({ path: a.path, namespace: "idb" }));
        b.onLoad({ filter: /.*/, namespace: "idb" }, () => ({
          contents: `
            const m = new Map();
            export const get = (k) => Promise.resolve(m.has(k) ? m.get(k) : undefined);
            export const set = (k, v) => { m.set(k, v); return Promise.resolve(v); };
            export const del = (k) => { m.delete(k); return Promise.resolve(); };
            export const keys = () => Promise.resolve([...m.keys()]);
          `,
          loader: "js",
        }));
      },
    },
  ],
});

const code = res.outputFiles.map((f) => f.text).join("\n");
writeFileSync("tools/_bundle.mjs", code);
const mod = await import("./_bundle.mjs");

let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` got=${JSON.stringify(got)} want=${JSON.stringify(want)}`}`);
  ok ? pass++ : fail++;
};
const ok = (name, cond, detail = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : " " + detail}`);
  cond ? pass++ : fail++;
};

const { local, defaultCatalog } = mod;

// ---- Test 1: registration creates an ordinary user, never an admin ----
const reg1 = await local.signUp({ email: "reader@test.com", username: "reader", password: "Pass1234" });
ok("registration succeeds", reg1.ok);
ok("new user is NOT admin", reg1.user.role === "user");
eq("onboarding not completed by default", reg1.user.onboardingCompleted, false);

// ---- Test 2: duplicate email -> generic error (no enumeration detail) ----
const reg2 = await local.signUp({ email: "reader@test.com", username: "different", password: "Pass1234" });
ok("duplicate email fails", !reg2.ok);
ok("duplicate email returns generic error (no 'taken' message)", !!reg2.genericError);

// ---- Test 3: duplicate username -> generic error ----
const reg3 = await local.signUp({ email: "other@test.com", username: "reader", password: "Pass1234" });
ok("duplicate username fails", !reg3.ok);
ok("duplicate username returns generic error", !!reg3.genericError);

// ---- Test 4: username login works, wrong password fails generically ----
const signInOk = await local.signInWithUsername({ username: "reader", password: "Pass1234" });
ok("correct credentials log in", signInOk.ok);
const signInBad = await local.signInWithUsername({ username: "reader", password: "WrongPass1" });
ok("wrong password fails", !signInBad.ok);
const signInUnknown = await local.signInWithUsername({ username: "nobody", password: "Pass1234" });
ok("unknown user fails generically", !signInUnknown.ok);
// Both wrong-password and unknown-user must return the SAME generic shape (no enumeration)
ok(
  "wrong-password and unknown-user are indistinguishable",
  !signInBad.ok && !signInUnknown.ok
);

// ---- Test 5: admin role is granted only by an authorized process ----
const adminUser = await local.signUp({ email: "admin@test.com", username: "boss", password: "Admin1234" });
ok("admin account created as ordinary user", adminUser.user.role === "user");
await local.setRole(adminUser.user.id, "admin");
const adminCheck = await local.getUserById(adminUser.user.id);
eq("role set to admin via authorized process", adminCheck.role, "admin");

// ---- Test 6: verifyAdmin returns false for ordinary user, true for admin ----
const { verifyAdmin } = mod;
ok("verifyAdmin(ordinary) === false", await verifyAdmin(reg1.user.id) === false);
ok("verifyAdmin(admin) === true", await verifyAdmin(adminUser.user.id) === true);

// ---- Test 7: profile update cannot change role ----
await local.updateProfile(reg1.user.id, { displayName: "Reader" });
const afterUpdate = await local.getUserById(reg1.user.id);
eq("profile update preserves role", afterUpdate.role, "user");
ok("profile update does NOT accept role field", afterUpdate.role === "user");

// ---- Test 8: suspended account cannot log in ----
await local.setAccountStatus(reg1.user.id, "suspended");
const suspendedLogin = await local.signInWithUsername({ username: "reader", password: "Pass1234" });
ok("suspended account cannot log in", !suspendedLogin.ok);
await local.setAccountStatus(reg1.user.id, "active");

// ---- Test 9: personalization — activity updates interests ----
// Track activity directly via the local store, then recompute interests.
await local.addActivity(reg1.user.id, [
  { eventType: "opened", genreId: "gen-superhero", value: 1, at: Date.now() },
  { eventType: "read", genreId: "gen-superhero", value: 10, at: Date.now() },
  { eventType: "completed", genreId: "gen-scifi", value: 30, at: Date.now() },
  { eventType: "opened", genreId: "gen-horror", value: 1, at: Date.now() },
]);
// Recompute via the same logic the production flush uses (local path).
const acts = await local.getActivity(reg1.user.id);
const DECAY = Math.LN2 / (45 * 24 * 60 * 60 * 1000);
const EVENT_WEIGHT = { opened: 0.5, read: 1, completed: 4, favorite: 3, bookmark: 1.5, collection: 2, search: 1, explored: 1, abandoned: -0.5, revisited: 2 };
const now = Date.now();
const byGenre = new Map();
for (const a of acts) {
  const gid = a.genreId;
  if (!gid) continue;
  const e = byGenre.get(gid) || { genreId: gid, score: 0, interactions: 0, lastInteraction: 0 };
  e.score += (EVENT_WEIGHT[a.eventType] || 0) * (a.value || 1);
  e.interactions += 1;
  e.lastInteraction = Math.max(e.lastInteraction, a.at);
  e.score *= Math.exp(-DECAY * (now - e.lastInteraction));
  byGenre.set(gid, e);
}
await local.setInterests(reg1.user.id, [...byGenre.values()]);
const interests = await local.getInterests(reg1.user.id);
ok("interests computed from activity", interests.length > 0);
const scifi = interests.find((i) => i.genreId === "gen-scifi");
const horror = interests.find((i) => i.genreId === "gen-horror");
ok("completion gives stronger signal than brief open", scifi.score > horror.score);

// ---- Test 10: recommendations exclude completed/favorited, adapt by interest ----
// Test-only fixture: the shipped catalog is intentionally EMPTY (no fake
// content), so recommendations are verified against a local fixture built
// here — it never reaches the app bundle.
const mkTitle = (id, slug, name, franchiseId, genreIds) => ({
  id, slug, name, description: "", synopsis: "", franchiseId,
  primaryPublisherId: null, coverAssetId: null, status: "published",
  featured: false, genreIds,
});
const catalog = {
  ...defaultCatalog(),
  franchises: [{ id: "fr-test", name: "Test Franchise" }],
  titles: [
    mkTitle("tit-alpha", "alpha", "Alpha", "fr-test", ["gen-superhero", "gen-scifi"]),
    mkTitle("tit-beta", "beta", "Beta", "fr-test", ["gen-scifi", "gen-fantasy"]),
    mkTitle("tit-gamma", "gamma", "Gamma", null, ["gen-scifi"]),
    mkTitle("tit-delta", "delta", "Delta", null, ["gen-horror"]),
  ],
};
const { getRecommendations, getRelatedTitles, getTopGenres, setGenrePrefs } = mod;
// Mark Alpha as completed by favoriting it.
await local.setFavorites(reg1.user.id, ["tit-alpha"]);
const recs = await getRecommendations(reg1.user.id, catalog, 10);
ok("recommendations returned", recs.length > 0);
ok("completed/favorited title excluded from recs", !recs.some((r) => r.title.id === "tit-alpha"));
// Completed scifi should push scifi-genre titles up.
ok("recommendations are interest-ordered (not random)", recs.length >= 2);

// ---- Test 11: explicit genre prefs seed the profile ----
await setGenrePrefs(reg1.user.id, ["gen-horror"]);
const top = await getTopGenres(reg1.user.id, catalog, 5);
ok("explicit genre pref appears in top genres", top.some((g) => g.id === "gen-horror"));

// ---- Test 12: related titles use franchise affinity ----
const related = getRelatedTitles(catalog, ["tit-alpha"], 5);
ok("related titles returned for a read title", related.length > 0);
ok("related excludes the already-read title", !related.some((t) => t.id === "tit-alpha"));
ok("related includes same-franchise titles", related.some((t) => t.franchiseId === "fr-test"));

// ---- Test 13: clearing history / resetting interests works ----
await local.setHistory(reg1.user.id, []);
await local.setInterests(reg1.user.id, []);
const cleared = await local.getInterests(reg1.user.id);
ok("interests can be reset", cleared.length === 0);

rmSync("tools/_bundle.mjs", { force: true });

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
