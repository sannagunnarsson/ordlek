// Shared helpers for the vocabulary pipeline. All raw data is treated as untrusted DATA.
import { createReadStream, readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const RAW = join(ROOT, 'data', 'raw');
export const OUT = join(ROOT, 'data', 'vocab');
export const SENT_OUT = join(ROOT, 'data', 'sentences');

/**
 * Read a whole text file and verify that every byte arrived. On the build machine the project lives in an iCloud-synced
 * folder whose files can be evicted ("dataless"); reading one then sometimes returns a short buffer or times out. Retry, then fail
 * loudly instead of silently building from partial data.
 */
export function readText(p) {
  let last;
  for (let i = 0; i < 6; i++) {
    try {
      const size = statSync(p).size;
      const buf = readFileSync(p);
      if (buf.length === size) return buf.toString('utf8');
      last = new Error(`short read ${p}: ${buf.length}/${size} bytes`);
    } catch (e) { last = e; }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000 * (i + 1));
  }
  throw last;
}
export const readJson = (p) => JSON.parse(readText(p));
export function writeJson(p, v, pretty = false) {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(v, null, pretty ? 1 : 0));
}
export async function forEachLine(path, fn) {
  const size = statSync(path).size;
  const stream = createReadStream(path);
  let bytes = 0;
  stream.on('data', (c) => { bytes += c.length; });
  const rl = createInterface({ input: stream, crlfDelay: Infinity });
  for await (const line of rl) if (line) fn(line);
  if (bytes !== size) throw new Error(`short read ${path}: ${bytes}/${size} bytes (iCloud eviction?) - re-run the build`);
}
export function readTsv(path) {
  return readText(path).split('\n').filter(Boolean).map((l) => l.split('\t'));
}

export const LEVELS = {
  fr: ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'],
  sv: ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'],
  zh: ['HSK1', 'HSK2', 'HSK3', 'HSK4', 'HSK5', 'HSK6', 'HSK7'],
  ja: ['N5', 'N4', 'N3', 'N2', 'N1'],
};

// Terms that should never become a "word of the day" (offensive / slur / vulgar), matched on English glosses.
const OFFENSIVE_GLOSS = /\b(fuck|shit|cunt|bitch|whore|slut|nigg|faggot|dick|cock\b|pussy|bastard|retard|asshole|piss|slur|racial slur|vulgar)/i;
export const isOffensiveGloss = (g) => OFFENSIVE_GLOSS.test(g);
const BAD_TAGS = new Set(['vulgar', 'offensive', 'slur', 'derogatory', 'pejorative', 'ethnic-slur', 'obsolete', 'archaic', 'rare', 'dated', 'nonstandard', 'slang', 'colloquial-vulgar', 'dialectal', 'regional', 'misspelling', 'abbreviation', 'initialism', 'acronym', 'proscribed', 'euphemistic', 'historical', 'literary', 'poetic']);
export const hasBadTag = (tags = []) => tags.some((t) => BAD_TAGS.has(t));

/** Clean a dictionary gloss: strip parenthetical noise, trim, lowercase-first keep. Returns '' if unusable. */
export function cleanGloss(g) {
  let s = String(g)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\bCL:[^;,]*/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;:.\-–]+|[\s,;:.\-–]+$/g, '')
    .trim();
  if (!s) return '';
  if (/^(see|variant of|abbr|also written|also pr|used in|old variant|erhua|surname|short for|ellipsis|classifier for|lit\.|i\.e|e\.g|onom|prefix|suffix|used after|used before|archaic|japanese variant)/i.test(s)) return '';
  if (s.length > 48) return '';
  return s;
}
export function uniqLimit(arr, max = 6) {
  const seen = new Set();
  const out = [];
  for (const a of arr) {
    const k = a.toLowerCase();
    if (!a || seen.has(k)) continue;
    seen.add(k);
    out.push(a);
    if (out.length >= max) break;
  }
  return out;
}
export const norm = (s) => s.normalize('NFC');

/** Strict filter for glosses from Wiktionary-style data: short, noun-like/verb-like translations, no grammar notes. */
export function goodWiktGloss(raw) {
  const open = (raw.match(/\(/g) || []).length, close = (raw.match(/\)/g) || []).length;
  if (open !== close) return '';
  const parts = raw.replace(/\([^)]*\)/g, ' ').split(/[;,]\s*/).filter((x) => !/^\s*-/.test(x)).map((x) => cleanGloss(x.replace(/^(a|an|the) /i, ''))).filter(Boolean);
  return parts.filter((c) => c.length > 0 && c.split(/\s+/).length <= 5 && !/(pronoun|noun|verb|adjective|adverb|interrogative|relative|subject)\b/i.test(c) && !/(introduces|variously|forms? a|reflexive verbs|following|\bused\b|impersonal|auxiliary|denote|indicat|\bform of\b|\bof the\b|\bwhen\b|\bwhich\b|\bsome\b|\bcertain\b)/i.test(c) && !/^[A-Z]{2,}/.test(c) && !isOffensiveGloss(c));
}
