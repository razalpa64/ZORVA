import { build } from "esbuild";
import { rmSync } from "fs";
rmSync("tools/_curltest", { recursive: true, force: true });
await build({
  entryPoints: ["src/lib/curl.ts", "src/lib/spread.ts"],
  bundle: true,
  format: "esm",
  outdir: "tools/_curltest",
  entryNames: "[name]",
  outExtension: { ".js": ".mjs" },
  loader: { ".ts": "ts" },
});
const curl = await import("./_curltest/curl.mjs");
const spread = await import("./_curltest/spread.mjs");
const {
  computeCurl,
  transformPoint,
  signedDist,
  clampDragPoint,
  creaseSegment,
  textureFrac,
  mirrorAcrossSpine,
} = curl;
const { turnPages, getSpread } = spread;

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}`, cond ? "" : extra);
  cond ? pass++ : fail++;
};
const near = (name, got, want, eps = 0.6) =>
  ok(name, Math.abs(got - want) <= eps, `got=${got} want~${want}`);
const B = -1;

/* ---------------- RTL spread pairing (regression + fix) ---------------- */
let sp = getSpread(1, 8, "rtl");
ok("RTL k=1 pairing L=2 R=1", sp.L === 2 && sp.R === 1, JSON.stringify(sp));

let t = turnPages(1, 8, "rtl", true);
ok(
  "RTL forward lifts LEFT sheet front=2 back=3",
  t.side === "left" && t.front === 2 && t.back === 3 && t.destK === 2 &&
    t.underLeft === 4 && t.underRight === 1,
  JSON.stringify(t)
);
t = turnPages(1, 8, "rtl", false);
ok(
  "RTL backward to cover lifts LEFT sheet front=2 back=0",
  t.side === "left" && t.front === 2 && t.back === 0 && t.destK === 0 &&
    t.underLeft === B && t.underRight === 1,
  JSON.stringify(t)
);
t = turnPages(2, 8, "rtl", false);
ok(
  "RTL backward k2 lifts RIGHT sheet front=3 back=2",
  t.side === "right" && t.front === 3 && t.back === 2 && t.destK === 1 &&
    t.underLeft === 4 && t.underRight === 1,
  JSON.stringify(t)
);
t = turnPages(0, 8, "rtl", true);
ok(
  "RTL cover forward front=0 back=2",
  t.side === "right" && t.front === 0 && t.back === 2 && t.destK === 1 &&
    t.underLeft === B && t.underRight === 1,
  JSON.stringify(t)
);
t = turnPages(0, 8, "ltr", true);
ok(
  "LTR cover forward front=0 back=1 (unchanged)",
  t.side === "right" && t.front === 0 && t.back === 1 && t.underRight === 2,
  JSON.stringify(t)
);
t = turnPages(1, 8, "ltr", false);
ok(
  "LTR backward to cover front=1 back=0 (unchanged)",
  t.side === "left" && t.front === 1 && t.back === 0 && t.destK === 0,
  JSON.stringify(t)
);

/* ------------------------------ curl geometry ------------------------------ */
const rectR = { x: 300, y: 50, w: 300, h: 400, spineX: 300, side: "right" };
const O = { x: 600, y: 450 }; // bottom-right corner
const target = mirrorAcrossSpine(rectR, O);
near("mirror target x", target.x, 0);
near("mirror target y", target.y, 450);

let g = computeCurl(rectR, O, O);
ok("inactive at rest", !g.active && g.frac === 0 && g.comp === 1, JSON.stringify(g));

g = computeCurl(rectR, O, target);
near("frac=1 at landing", g.frac, 1, 0.01);
near("comp=1 at landing", g.comp, 1, 0.01);
near("lift=0 at landing", g.lift, 0, 0.01);
let pt = transformPoint(g, O);
near("corner lands on target.x", pt.x, target.x);
near("corner lands on target.y", pt.y, target.y);
pt = transformPoint(g, { x: 450, y: 250 });
near("mid-page reflects across spine x", pt.x, 150);
near("mid-page reflects y unchanged", pt.y, 250);
pt = transformPoint(g, { x: 300, y: 50 });
near("spine point unmoved x", pt.x, 300);
near("spine point unmoved y", pt.y, 50);

const midP = { x: 300, y: 450 };
g = computeCurl(rectR, O, midP);
near("frac=0.5 mid-turn", g.frac, 0.5, 0.01);
near("comp minimal mid-turn", g.comp, 0.12, 0.01);
near("lift=1 mid-turn", g.lift, 1, 0.01);
pt = transformPoint(g, O);
ok(
  "corner compressed toward crease mid-turn (standing sheet)",
  pt.x > 340 && pt.x < 452,
  `x=${pt.x}`
);
ok("corner side signedDist<0", signedDist(g, O) < 0);
ok("spine side signedDist>0", signedDist(g, { x: 300, y: 250 }) > 0);
for (const y of [50, 150, 250, 350, 450]) {
  const q = transformPoint(g, { x: 300, y });
  near(`spine edge fixed y=${y}`, q.x, 300);
  near(`spine edge fixed y=${y} (y)`, q.y, y);
}

for (const tt of [0.25, 0.5, 0.75]) {
  const P = { x: O.x + (target.x - O.x) * tt, y: O.y };
  const gg = computeCurl(rectR, O, P);
  near(`frac tracks straight drag t=${tt}`, gg.frac, tt, 0.02);
}

const seg = creaseSegment(g, rectR);
ok("crease segment exists mid-turn", !!seg);
if (seg) {
  for (const p of seg) {
    ok(
      "crease endpoint inside page rect",
      p.x >= 299 && p.x <= 601 && p.y >= 49 && p.y <= 451,
      JSON.stringify(p)
    );
  }
}

// Drag-point conservation: crease must never cross the spine.
const wild = [
  { x: 5000, y: -3000 },
  { x: -900, y: 450 },
  { x: -5000, y: 9999 },
  { x: 600, y: -800 },
];
for (const P of wild) {
  const c = clampDragPoint(rectR, O, P);
  const dTop = Math.hypot(c.x - 300, c.y - 50);
  const dBot = Math.hypot(c.x - 300, c.y - 450);
  const rTop = Math.hypot(O.x - 300, O.y - 50);
  const rBot = Math.hypot(O.x - 300, O.y - 450);
  ok(
    `clamp conserves spine distances P=${P.x},${P.y}`,
    dTop <= rTop * 1.02 && dBot <= rBot * 1.02,
    `dTop=${dTop.toFixed(1)}/${rTop.toFixed(1)} dBot=${dBot.toFixed(1)}/${rBot.toFixed(1)}`
  );
  ok(
    `clamp keeps drag within book span P=${P.x},${P.y}`,
    c.x >= -1.01 && c.x <= 601,
    `x=${c.x}`
  );
  const gg = computeCurl(rectR, O, P);
  const q = transformPoint(gg, { x: 300, y: 250 });
  near(`spine unmoved under wild drag ${P.x},${P.y}`, q.x, 300);
}

// Texture orientation invariants (the no-mirrored-artwork guarantee).
const rectL = { x: 0, y: 50, w: 300, h: 400, spineX: 300, side: "left" };
near("R front spine->0", textureFrac(rectR, { x: 300, y: 100 }, "front"), 0, 0.001);
near("R front outer->1", textureFrac(rectR, { x: 600, y: 100 }, "front"), 1, 0.001);
near("R back spine->1", textureFrac(rectR, { x: 300, y: 100 }, "back"), 1, 0.001);
near("R back outer->0", textureFrac(rectR, { x: 600, y: 100 }, "back"), 0, 0.001);
near("L front spine->1", textureFrac(rectL, { x: 300, y: 100 }, "front"), 1, 0.001);
near("L front outer->0", textureFrac(rectL, { x: 0, y: 100 }, "front"), 0, 0.001);
near("L back spine->0", textureFrac(rectL, { x: 300, y: 100 }, "back"), 0, 0.001);
near("L back outer->1", textureFrac(rectL, { x: 0, y: 100 }, "back"), 1, 0.001);

// No NaNs across a sweep of drag positions.
let nanFree = true;
for (let x = -200; x <= 700; x += 37) {
  for (let y = -100; y <= 600; y += 53) {
    const gg = computeCurl(rectR, O, { x, y });
    const q = transformPoint(gg, { x: 450, y: 250 });
    if (!Number.isFinite(q.x) || !Number.isFinite(q.y) || !Number.isFinite(gg.comp)) {
      nanFree = false;
    }
  }
}
ok("no NaN across drag sweep", nanFree);

// transformGrid must agree with the scalar transformPoint/signedDist.
{
  const COLS = 8, ROWS = 10;
  const pos = new Float32Array((COLS + 1) * (ROWS + 1) * 2);
  const sd = new Float32Array((COLS + 1) * (ROWS + 1));
  const gg = computeCurl(rectR, O, { x: 380, y: 300 });
  curl.transformGrid(gg, rectR, COLS, ROWS, pos, sd);
  let maxErr = 0;
  for (let j = 0; j <= ROWS; j++) {
    for (let i = 0; i <= COLS; i++) {
      const v = { x: rectR.x + (rectR.w * i) / COLS, y: rectR.y + (rectR.h * j) / ROWS };
      const q = transformPoint(gg, v);
      const idx = (j * (COLS + 1) + i) * 2;
      maxErr = Math.max(maxErr, Math.abs(pos[idx] - q.x), Math.abs(pos[idx + 1] - q.y));
      maxErr = Math.max(maxErr, Math.abs(sd[j * (COLS + 1) + i] - signedDist(gg, v)));
    }
  }
  ok("transformGrid agrees with transformPoint", maxErr < 0.01, `maxErr=${maxErr}`);
}

// flapAffine must reproduce transformPoint exactly on the flap side,
// and fix every crease point in place.
{
  const F = curl.flapAffine(computeCurl(rectR, O, { x: 380, y: 300 }));
  let maxErr = 0;
  let creaseErr = 0;
  for (let x = 310; x <= 600; x += 29) {
    for (let y = 60; y <= 440; y += 37) {
      const v = { x, y };
      if (signedDist(computeCurl(rectR, O, { x: 380, y: 300 }), v) < 0) {
        const q = curl.applyAffine(F, v);
        const r = transformPoint(computeCurl(rectR, O, { x: 380, y: 300 }), v);
        maxErr = Math.max(maxErr, Math.abs(q.x - r.x), Math.abs(q.y - r.y));
      }
    }
  }
  const gg2 = computeCurl(rectR, O, { x: 380, y: 300 });
  const seg2 = creaseSegment(gg2, rectR);
  if (seg2) {
    for (const p of seg2) {
      const q = curl.applyAffine(curl.flapAffine(gg2), p);
      creaseErr = Math.max(creaseErr, Math.abs(q.x - p.x), Math.abs(q.y - p.y));
    }
  }
  ok("flapAffine == transformPoint on flap", maxErr < 0.01, `maxErr=${maxErr}`);
  ok("flapAffine fixes crease points", creaseErr < 0.01, `creaseErr=${creaseErr}`);
  // comp=1 => pure reflection: corner maps exactly to drag point.
  const gFull = computeCurl(rectR, O, { x: 200, y: 450 });
  const F1 = curl.flapAffine({ ...gFull, comp: 1 });
  const q1 = curl.applyAffine(F1, O);
  near("comp=1 corner reflects to drag (x)", q1.x, 200);
  near("comp=1 corner reflects to drag (y)", q1.y, 450);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
