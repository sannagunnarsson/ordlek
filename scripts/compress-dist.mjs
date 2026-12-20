// Writes .br and .gz copies of the text files in dist/ so the server sends compressed files without spending CPU per
// request (the free instance has a fraction of a core). The server picks them by Accept-Encoding (precompressed: true).
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, gzipSync, constants } from 'node:zlib';

const dir = fileURLToPath(new URL('../dist/', import.meta.url));
const TEXT = /\.(js|css|html|svg|json|webmanifest|txt|xml)$/;
let n = 0;
let saved = 0;
const walk = (d) => {
  for (const name of readdirSync(d)) {
    const p = join(d, name);
    if (statSync(p).isDirectory()) { walk(p); continue; }
    if (!TEXT.test(name)) continue;
    const buf = readFileSync(p);
    if (buf.length < 1024) continue;
    const br = brotliCompressSync(buf, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } });
    if (br.length >= buf.length * 0.9) continue; // already compressed content: not worth a copy
    writeFileSync(`${p}.br`, br);
    writeFileSync(`${p}.gz`, gzipSync(buf, { level: 9 }));
    n++;
    saved += buf.length - br.length;
  }
};
walk(dir);
console.log(`compress-dist: ${n} files, ${(saved / 1024).toFixed(0)} KiB smaller with brotli`);
