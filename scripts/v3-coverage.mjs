// Merge V8 coverage written by the browser suites (FF_COVERAGE=<dir>) into a per-file report.
// Usage: node scripts/v3-coverage.mjs <dir> [file.js] — with a file, also lists its unrun functions and lines.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const [dir, focus] = process.argv.slice(2);
if (!dir) throw new Error('usage: node scripts/v3-coverage.mjs <coverage-dir> [file.js]');

/** file -> { source, hit: Uint8Array (1 = ran in some scenario) } */
const files = new Map();
for (const f of readdirSync(dir).filter((n) => n.endsWith('.json'))) {
  for (const e of JSON.parse(readFileSync(join(dir, f), 'utf8'))) {
    const name = e.url.split('/').pop();
    let rec = files.get(name);
    // Playwright sends a script's source only once per page; later snapshots of it carry ranges only.
    if (!rec && e.source === undefined) continue;
    if (!rec) files.set(name, (rec = { source: e.source, hit: new Uint8Array(e.source.length) }));
    // Ranges nest outer to inner; an inner range overrides its parent, so apply in order.
    const count = new Uint32Array(rec.source.length);
    for (const fn of e.functions)
      for (const r of fn.ranges) count.fill(r.count, r.startOffset, r.endOffset);
    for (let i = 0; i < count.length; i++) if (count[i]) rec.hit[i] = 1;
  }
}

function lines({ source, hit }) {
  const out = [];
  let off = 0;
  source.split('\n').forEach((text, i) => {
    const code = text.trim();
    if (code && !/^(\/\/|\*|\/\*|[}\])];,]*$)/.test(code)) {
      let ran = false;
      for (let j = off; j < off + text.length; j++)
        if (hit[j] && text[j - off].trim()) {
          ran = true;
          break;
        }
      out.push({ n: i + 1, code, ran });
    }
    off += text.length + 1;
  });
  return out;
}

const rows = [...files].map(([name, rec]) => {
  const l = lines(rec);
  const ran = l.filter((x) => x.ran).length;
  return { name, ran, total: l.length, pct: (100 * ran) / l.length };
});
rows.sort((a, b) => a.pct - b.pct);
for (const r of rows)
  console.log(
    `${r.pct.toFixed(1).padStart(5)}%  ${String(r.ran).padStart(5)}/${String(r.total).padEnd(5)} ${r.name}`
  );

if (focus && files.has(focus)) {
  const l = lines(files.get(focus));
  console.log(`\nUnrun code in ${focus} (runs of consecutive lines):`);
  let start = null;
  l.forEach((x, i) => {
    if (!x.ran && start === null) start = x;
    const next = l[i + 1];
    if (start && (x.ran || !next || next.ran)) {
      const end = x.ran ? l[i - 1] : x;
      console.log(`  ${start.n}-${end.n}: ${start.code.slice(0, 90)}`);
      start = null;
    }
  });
}
