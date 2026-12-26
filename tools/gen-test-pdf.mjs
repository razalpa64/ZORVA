// Generates a real multi-page PDF (no deps) so the Folio reader can be
// tested end-to-end with actual page artwork. Each page gets a distinct
// warm color block and a page label.
import { writeFileSync, mkdirSync } from "fs";

const PAGE_W = 1000;
const PAGE_H = 1500;
const PAGES = 8;

const palette = [
  [192, 138, 62],
  [28, 26, 23],
  [120, 148, 110],
  [168, 96, 80],
  [74, 96, 130],
  [150, 110, 150],
  [200, 170, 90],
  [90, 70, 50],
];

function esc(s) {
  return s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

let body = "%PDF-1.4\n";
const offsets = [];

// 1: catalog
offsets[1] = body.length;
body += "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n";

// 2: pages tree
offsets[2] = body.length;
body += `2 0 obj\n<< /Type /Pages /Count ${PAGES} /Kids [${Array.from(
  { length: PAGES },
  (_, i) => `${i + 3} 0 R`
).join(" ")}] >>\nendobj\n`;

for (let i = 0; i < PAGES; i++) {
  const pageId = i + 3;
  const csId = pageId + 100;
  const fId = pageId + 200;

  // page object
  offsets[pageId] = body.length;
  body += `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Contents ${csId} 0 R /Resources << /Font << /F1 ${fId} 0 R >> >> >>\nendobj\n`;

  // content stream
  offsets[csId] = body.length;
  const [r, g, b] = palette[i % palette.length];
  const c = `${r / 255} ${g / 255} ${b / 255}`;
  const label = esc(`PAGE ${i + 1}`);
  const stream = `q\n${c} rg\n0 0 ${PAGE_W} ${PAGE_H} re f\n${c} RG\n60 60 ${PAGE_W - 120} ${PAGE_H - 120} re S\n1 w\n1 1 1 rg\nBT /F1 90 Tf\n${PAGE_W / 2} ${PAGE_H / 2} Td\n(${label}) Tj\nET\nQ`;
  body += `${csId} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`;

  // font
  offsets[fId] = body.length;
  body += `${fId} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n`;
}

// xref
const xrefStart = body.length;
const maxId = PAGES * 3 + 2;
body += `xref\n0 ${maxId + 1}\n`;
body += "0000000000 65535 f \n";
for (let id = 1; id <= maxId; id++) {
  body += offsets[id] !== undefined
    ? `${String(offsets[id]).padStart(10, "0")} 00000 n \n`
    : "0000000000 65535 f \n";
}
body += `trailer\n<< /Size ${maxId + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

mkdirSync("tools", { recursive: true });
writeFileSync("tools/sample-comic.pdf", body);
console.log("Wrote tools/sample-comic.pdf with", PAGES, "pages");
