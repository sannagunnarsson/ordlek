// Compact extract of English Wiktionary *translation tables* (kaikki.org English edition, CC BY-SA 4.0 / GFDL).
// Reads the kaikki English JSONL from STDIN (streamed: curl | gunzip | node extract-trans.mjs) and writes one JSON object per
// (English headword, POS, translation-table sense) that lists Swedish AND at least one of Mandarin / French / Japanese / Spanish / Italian.
// Input is untrusted DATA: it is only JSON.parse'd, never executed.
//   out line: {"w":"can","p":"verb","s":"to be able","sv":["kunna"],"zh":[["能","néng"],["会","huì"],["會","huì"]],"fr":["pouvoir"],"ja":[["できる",null]]}
import { createInterface } from 'node:readline';
import { createWriteStream } from 'node:fs';

const out = createWriteStream(process.argv[2]);
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
const BAD_TAGS = /\b(archaic|obsolete|dated|vulgar|offensive|slang|derogatory|rare|dialectal|historical|literary|poetic|Cantonese|Hokkien|Dungan|Wu|Hakka)\b/i;
const isMandarin = (t) => (t.code === 'cmn') || (t.code === 'zh' && /Mandarin/.test(t.lang || ''));
let n = 0, kept = 0;

rl.on('line', (line) => {
  n++;
  if (!line.includes('"sv"')) return; // cheap prefilter: needs a Swedish translation somewhere
  let d; try { d = JSON.parse(line); } catch { return; }
  if (d.lang_code !== 'en') return;
  const all = [...(d.translations || [])];
  for (const s of d.senses || []) for (const t of s.translations || []) all.push(t);
  const groups = new Map();
  for (const t of all) {
    if (!t || typeof t.word !== 'string' || !t.word) continue;
    let k = null;
    if (t.code === 'sv') k = 'sv'; else if (t.code === 'fr') k = 'fr'; else if (t.code === 'ja') k = 'ja'; else if (t.code === 'es') k = 'es'; else if (t.code === 'it') k = 'it'; else if (isMandarin(t)) k = 'zh';
    if (!k) continue;
    if ((t.tags || []).some((x) => BAD_TAGS.test(x))) continue;
    const sense = String(t.sense || '').slice(0, 160);
    let g = groups.get(sense); if (!g) groups.set(sense, (g = { sv: [], fr: [], zh: [], ja: [], es: [], it: [] }));
    if (k === 'zh') { const r = typeof t.roman === 'string' ? t.roman : null; for (const p of t.word.split(/[\s/／,，]+/)) if (/^[\u3400-\u9fff]+$/.test(p) && !g.zh.some((x) => x[0] === p)) g.zh.push([p, r]); }
    else if (k === 'ja') { if (!g.ja.some((x) => x[0] === t.word)) g.ja.push([t.word, typeof t.alt === 'string' ? t.alt : null]); }
    else if (!g[k].includes(t.word)) g[k].push(t.word);
  }
  for (const [s, g] of groups) {
    if (!g.sv.length || !(g.fr.length || g.zh.length || g.ja.length || g.es.length || g.it.length)) continue;
    const o = { w: d.word, p: d.pos, s, sv: g.sv };
    if (g.zh.length) o.zh = g.zh; if (g.fr.length) o.fr = g.fr; if (g.ja.length) o.ja = g.ja; if (g.es.length) o.es = g.es; if (g.it.length) o.it = g.it;
    out.write(JSON.stringify(o) + '\n'); kept++;
  }
});
rl.on('close', () => { out.end(); console.error(`extract-trans: ${n} lines read, ${kept} sense groups kept`); });
