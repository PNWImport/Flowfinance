#!/usr/bin/env node
// Packages the deployable v3/ folder as dist-release/flowfinance-v3-<version>.zip plus a SHA-256 file.
// Deterministic: entries are sorted and timestamps fixed, so the same tree always yields the same bytes.
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
// Use the minified production build when available; fall back to source tree.
const prodDir = join(repo, 'v3-prod');
const srcDir = join(repo, 'v3');
let root;
try {
  await readdir(prodDir);
  root = prodDir;
} catch {
  root = srcDir;
}
const out = join(repo, 'dist-release');
const version = /<footer>FlowFinance Local · ([^ <]+) · /.exec(
  await readFile(join(root, 'index.html'), 'utf8')
)?.[1];
if (!version) throw new Error('No version in v3/index.html');

async function walk(dir) {
  const files = [];
  for (const d of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, d.name);
    if (d.isDirectory()) files.push(...(await walk(p)));
    else files.push(relative(root, p).split('\\').join('/'));
  }
  return files.sort();
}

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

// Minimal ZIP writer (deflate, UTF-8 names, fixed 1980-01-01 timestamp).
const local = [],
  central = [];
let offset = 0;
const prefix = `flowfinance-v3-${version}/`;
for (const f of await walk(root)) {
  const data = await readFile(join(root, f));
  const comp = deflateRawSync(data, { level: 9 });
  const name = Buffer.from(prefix + f, 'utf8');
  const crc = crc32(data);
  const h = Buffer.alloc(30);
  h.writeUInt32LE(0x04034b50, 0);
  h.writeUInt16LE(20, 4);
  h.writeUInt16LE(0x0800, 6);
  h.writeUInt16LE(8, 8);
  h.writeUInt16LE(0, 10);
  h.writeUInt16LE(0x21, 12);
  h.writeUInt32LE(crc, 14);
  h.writeUInt32LE(comp.length, 18);
  h.writeUInt32LE(data.length, 22);
  h.writeUInt16LE(name.length, 26);
  local.push(h, name, comp);
  const c = Buffer.alloc(46);
  c.writeUInt32LE(0x02014b50, 0);
  c.writeUInt16LE(20, 4);
  c.writeUInt16LE(20, 6);
  c.writeUInt16LE(0x0800, 8);
  c.writeUInt16LE(8, 10);
  c.writeUInt16LE(0, 12);
  c.writeUInt16LE(0x21, 14);
  c.writeUInt32LE(crc, 16);
  c.writeUInt32LE(comp.length, 20);
  c.writeUInt32LE(data.length, 24);
  c.writeUInt16LE(name.length, 28);
  c.writeUInt32LE(offset, 42);
  central.push(c, name);
  offset += h.length + name.length + comp.length;
}
const cd = Buffer.concat(central);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(central.length / 2, 8);
end.writeUInt16LE(central.length / 2, 10);
end.writeUInt32LE(cd.length, 12);
end.writeUInt32LE(offset, 16);
const zip = Buffer.concat([...local, cd, end]);

await mkdir(out, { recursive: true });
const file = `flowfinance-v3-${version}.zip`;
await writeFile(join(out, file), zip);
const sum = createHash('sha256').update(zip).digest('hex');
await writeFile(join(out, file + '.sha256'), `${sum}  ${file}\n`);
console.log(`${join('dist-release', file)}  ${zip.length} bytes  sha256 ${sum}`);
