// Packs dist/ into release/momentum-web-v<version>.zip, ready to upload to itch.io, Newgrounds, Game Jolt etc.
// Pure Node (no dependencies): index.html ends up at the root of the zip and every entry uses forward slashes.
import { readdirSync, readFileSync, statSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { deflateRawSync, crc32 } from 'node:zlib';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const dist = join(root, 'dist');
if (!existsSync(join(dist, 'index.html'))) throw new Error('dist/index.html not found - run "npm run build" first');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

const files = [];
(function walk(dir) {
  for (const n of readdirSync(dir).sort()) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p); else files.push({ name: relative(dist, p).split(sep).join('/'), data: readFileSync(p) });
  }
})(dist);
if (existsSync(join(root, 'LICENSE'))) files.push({ name: 'LICENSE.txt', data: readFileSync(join(root, 'LICENSE')) });
files.sort((a, b) => (a.name === 'index.html' ? -1 : b.name === 'index.html' ? 1 : a.name.localeCompare(b.name)));

const DOS_TIME = (0 << 11) | (0 << 5) | 0, DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1; // fixed stamp: reproducible zips
const locals = [], centrals = [];
let offset = 0;
for (const f of files) {
  const name = Buffer.from(f.name, 'utf8');
  const comp = deflateRawSync(f.data, { level: 9 });
  const useDeflate = comp.length < f.data.length;
  const body = useDeflate ? comp : f.data, method = useDeflate ? 8 : 0, crc = crc32(f.data) >>> 0;
  const lh = Buffer.alloc(30);
  lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(method, 8);
  lh.writeUInt16LE(DOS_TIME, 10); lh.writeUInt16LE(DOS_DATE, 12); lh.writeUInt32LE(crc, 14);
  lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(f.data.length, 22); lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
  locals.push(lh, name, body);
  const ch = Buffer.alloc(46);
  ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(method, 10);
  ch.writeUInt16LE(DOS_TIME, 12); ch.writeUInt16LE(DOS_DATE, 14); ch.writeUInt32LE(crc, 16);
  ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(f.data.length, 24); ch.writeUInt16LE(name.length, 28);
  ch.writeUInt32LE(offset, 42);
  centrals.push(ch, name);
  offset += lh.length + name.length + body.length;
}
const cd = Buffer.concat(centrals);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);

mkdirSync(join(root, 'release'), { recursive: true });
const out = join(root, 'release', `momentum-web-v${pkg.version}.zip`);
writeFileSync(out, Buffer.concat([...locals, cd, end]));
const kb = (statSync(out).size / 1024).toFixed(0);
console.log(`wrote ${relative(root, out)}  (${files.length} files, ${kb} KB)`);
for (const f of files) console.log('  ' + f.name);
