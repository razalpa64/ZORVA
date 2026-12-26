import { build } from "esbuild";
import { writeFileSync } from "fs";
const res = await build({
  entryPoints: ["src/lib/spread.ts"],
  bundle: true,
  format: "esm",
  write: false,
  loader: { ".ts": "ts" },
});
const code = res.outputFiles[0].text;
writeFileSync("tools/_spread.mjs", code);
const { getSpread, totalSpreads, turnPages } = await import("./_spread.mjs");

let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`, ok ? "" : `got=${JSON.stringify(got)} want=${JSON.stringify(want)}`);
  ok ? pass++ : fail++;
};

const B = -1;
// LTR, 8 pages -> 5 spreads (cover + 4 pairs, last page alone)
eq("LTR totalSpreads(8)", totalSpreads(8), 5);
eq("LTR k=0 cover", getSpread(0, 8, "ltr"), { L: B, R: 0, cover: true });
eq("LTR k=1", getSpread(1, 8, "ltr"), { L: 1, R: 2, cover: false });
eq("LTR k=2", getSpread(2, 8, "ltr"), { L: 3, R: 4, cover: false });
eq("LTR k=4 last alone", getSpread(4, 8, "ltr"), { L: 7, R: B, cover: false });

// forward turn from cover k=0
let t = turnPages(0, 8, "ltr", true);
eq("LTR fwd cover turn side", t.side, "right");
eq("LTR fwd cover turn front", t.front, 0);
eq("LTR fwd cover turn back", t.back, 1);
eq("LTR fwd cover turn underRight", t.underRight, 2);
eq("LTR fwd cover turn destK", t.destK, 1);

// RTL: lower page on the right
eq("RTL k=1 swap", getSpread(1, 8, "rtl"), { L: 2, R: 1, cover: false });
eq("RTL k=2 swap", getSpread(2, 8, "rtl"), { L: 4, R: 3, cover: false });
eq("RTL cover stays right", getSpread(0, 8, "rtl"), { L: B, R: 0, cover: true });
// RTL backward from k=1 turns left page (page 2) back to cover (page 0)
let t2 = turnPages(1, 8, "rtl", false);
eq("RTL back turn side", t2.side, "left");
eq("RTL back turn front", t2.front, 2);
eq("RTL back turn back", t2.back, 0);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
