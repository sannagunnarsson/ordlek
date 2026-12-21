// Shared helpers for the vocabulary pipeline. All raw data is treated as untrusted DATA.
import { createReadStream, readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { glossIssue } from '../../shared/text.ts';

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
/** JSON read with retries: on the iCloud-synced build machine a read occasionally returns stale/partial content. */
export function readJson(p) {
  let last;
  for (let i = 0; i < 4; i++) {
    try { return JSON.parse(readText(p)); } catch (e) { last = e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500 * (i + 1)); }
  }
  throw new Error(`cannot parse ${p}: ${String(last).slice(0, 120)}`);
}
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
  es: ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'],
  it: ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'],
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

/** Removes bracketed notes, innermost first, so a nested note ("not (used with ne (or alone))") leaves nothing behind. */
export function stripNotes(raw) {
  let s = String(raw), prev;
  do { prev = s; s = s.replace(/\([^()]*\)|\[[^[\]]*\]/g, ' '); } while (s !== prev);
  return s;
}
// Function words that are complete translations on their own. The jargon filter below looks for words such as "when",
// "which" and "some" because they usually start a grammar note, but quand = "when", que = "which", des = "some". Without
// this list the core meaning of common words was dropped and only a marginal one ("whenever") or a fragment survived.
export const FUNCTION_GLOSS = new Set(`when which some certain that who whom whose what where why how if whether not no yes of to in on at by for from with
  and or but as than because so the a an this these those it its he him his she her they them their we us our you your i me my
  than then there here such used`.split(/\s+/));

/** Strict filter for glosses from Wiktionary-style data: short, noun-like/verb-like translations, no grammar notes. */
export function goodWiktGloss(raw) {
  const text = stripNotes(raw);
  if (/[()[\]]/.test(text)) return []; // unbalanced: the source text is broken
  // A clause such as "not; used with ne, don't, doesn't, etc" is a translation followed by a usage note. Each semicolon
  // part is judged as a whole first; a part that is a note is dropped entirely, never cut into pieces at its commas.
  const parts = text.split(/;\s*/).filter((c) => !/\b(used|indicat\w*|introduces?|expresse?s?|emphasi[sz]es?|denot\w*|followed by|mostly with|functions? (as|similarly))\b[^,]*,/i.test(c))
    .flatMap((c) => c.split(/,\s*/)).filter((x) => !/^\s*-/.test(x)).map((x) => {
      const bare = x.trim().toLowerCase();
      return FUNCTION_GLOSS.has(bare) && bare !== 'used' ? bare : cleanGloss(x.replace(/^(a|an|the) /i, ''));
    }).filter(Boolean);
  return parts.filter((c) => FUNCTION_GLOSS.has(c) || (c.split(/\s+/).length <= 5 && !glossIssue(c) && !/(pronoun|noun|verb|adjective|adverb|interrogative|relative|subject)\b/i.test(c) && !/(introduces|variously|forms? a|reflexive verbs|following|\bused\b|impersonal|auxiliary|denote|indicat|\bform of\b|\bof the\b|\bwhen\b|\bwhich\b|\bsome\b|\bcertain\b)/i.test(c) && !/^[A-Z]{2,}/.test(c) && !isOffensiveGloss(c)));
}

// ---------- generic gloss hygiene (iteration 4) ----------
// Wiktionary glosses are split on commas/semicolons, which leaves fragments such as "to or date", "to passive voice",
// "to of a file" or "house family)". These rules are generic (no per-word special cases).
/**
 * Why a single English gloss is unusable, or '' if it is fine (context-free rules live in shared/text.ts glossIssue).
 * @param englishVerbs optional Map from englishVerbCounts.
 */
export function glossProblem(g, pos, englishVerbs, suspect = false) {
  const issue = glossIssue(g, pos);
  if (issue) return issue;
  const s = String(g).trim();
  const first = s.replace(/^to\s+/i, '').split(/\s+/)[0].toLowerCase();
  // a verb gloss "to X" where X is only ever an English noun and occurs once ("to day", from a split "(day or date)").
  // Only applied when a sibling gloss is already broken (see cleanGlossList), so real but rare verbs ("to spawn") stay.
  if (suspect && pos === 'verb' && englishVerbs?.nounOnly && /^to\s+\S+$/i.test(s) && englishVerbs.nounOnly.has(first) && (englishVerbs.get(first) ?? 0) <= 1) return 'not-a-verb';
  return '';
}
// colloquial/slang/figurative senses are kept: they are often what a learner meets (lur = phone, grym = awesome)
const MARKED = new Set(['vulgar', 'derogatory', 'humorous', 'rare', 'archaic', 'obsolete', 'dated', 'dialectal']);
const normG = (g) => cleanGloss(String(g).replace(/\([^)]*\)/g, ' ').replace(/^(a|an|the|to) /i, '')).toLowerCase().trim();
/**
 * Glosses of these lemmas that came from the raw Wiktionary entry in a way that makes them wrong as translations:
 *  - inner items of an enumeration that continues a description of 3+ words ("a set of clothes owned by a person, family, or
 *    institution" → "family"); lists of single-word synonyms ("culmination, highlight, or climax") are kept;
 *  - senses marked vulgar/derogatory/rare/archaic/obsolete/dated/dialectal, when the word also has an unmarked sense
 *    and the gloss does not occur in one.
 * Streams `data/raw/kaikki/<Language>.jsonl`. Returns Map lemma → Set of normalised glosses (compare with normG).
 */
export async function rawGlossNoise(file, lemmas) {
  const noise = new Map(), plain = new Map(), hasPlain = new Set();
  const add = (m, w, g) => { const k = normG(g); if (k) (m.get(w) ?? m.set(w, new Set()).get(w)).add(k); };
  await forEachLine(file, (line) => {
    const w = /"word": "([^"]+)"/.exec(line)?.[1];
    if (!w || !lemmas.has(w)) return;
    const d = JSON.parse(line);
    for (const s of d.senses ?? []) {
      if (s.form_of || s.alt_of) continue;
      const marked = (s.tags ?? []).some((t) => MARKED.has(t));
      for (const raw of s.glosses?.slice(-1) ?? []) {
        for (const chunk of raw.replace(/\([^)]*\)/g, ' ').split(';')) {
          const parts = chunk.split(',').map((x) => x.trim()).filter(Boolean);
          const enumeration = parts.length > 1 && parts[0].split(/\s+/).length >= 3 && parts.slice(1).some((x) => /^(or|and) /i.test(x));
          if (enumeration) for (const x of parts.slice(1)) add(noise, w, x.replace(/^(or|and) /i, ''));
          for (const x of enumeration ? parts.slice(0, 1) : parts) add(marked ? noise : plain, w, x);
        }
        if (!marked) hasPlain.add(w);
      }
    }
  });
  for (const [w, set] of noise) {
    for (const g of set) if (plain.get(w)?.has(g) && hasPlain.has(w)) set.delete(g);
    if (!hasPlain.has(w)) noise.delete(w);
  }
  return noise;
}
export const glossKey = normG;

/** Filters a gloss list; the first gloss is kept if everything would be removed. */
export function cleanGlossList(glosses, pos, englishVerbs) {
  const suspect = glosses.some((g) => glossProblem(g, pos, englishVerbs));
  const out = glosses.filter((g) => !glossProblem(g, pos, englishVerbs, suspect));
  return out.length ? out : glosses.slice(0, 1);
}

/**
 * English verbs with evidence counts (and .nounOnly: English nouns never seen as verbs): heads of "to X" verb glosses across the Wiktionary-based vocabularies (each entry counts
 * once) plus verb headwords of English Wiktionary translation tables (count 2). "to day" (from être) occurs once and is dropped;
 * "to earn" occurs in gagner/ganar/guadagnare/tjäna and is kept.
 */
export function englishVerbCounts(entryLists, transFile = join(RAW, 'kaikki', 'en-trans.jsonl')) {
  const m = new Map();
  for (const list of entryLists) for (const e of list) {
    if (e.pos !== 'verb') continue;
    const heads = new Set((e.translations?.en || []).map((g) => /^to\s+(\S+)/i.exec(g)?.[1]?.toLowerCase()).filter(Boolean));
    for (const h of heads) m.set(h, (m.get(h) || 0) + 1);
  }
  const nouns = new Set();
  try {
    for (const l of readText(transFile).split('\n')) {
      const x = /^\{"w":"([a-z]+)","p":"(verb|noun)"/.exec(l);
      if (x?.[2] === 'verb') m.set(x[1], (m.get(x[1]) || 0) + 2); else if (x) nouns.add(x[1]);
    }
  } catch { /* optional */ }
  m.nounOnly = new Set([...nouns].filter((n) => !m.has(n) || m.get(n) <= 1));
  return m;
}
