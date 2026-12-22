import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { Client, InStatement } from '@libsql/client';
import { get } from '../db.ts';
import { LANG_CODES } from '../../shared/languages.ts';
import { glossIssue } from '../../shared/text.ts';

const DATA = join(process.cwd(), 'data');
const read = <T>(p: string): T | null => (existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as T) : null);

interface VocabEntry {
  id: string; lang: string; lemma: string; reading?: string; traditional?: string; pos: string; level: string; levelSource: string;
  freqRank?: number; translations: Record<string, string[]>; grammar?: unknown; forms?: string[]; example?: unknown; examples?: unknown[]; illustration?: string; sources?: string[];
  senses?: Sense[];
}
interface BankEntry { id: string; text: string; translations: Record<string, string[]>; words?: string[]; length?: number; pinyin?: string; ruby?: [string, string | null][] }


/**
 * Import-time cleanup (documented in docs/DATASETS.md):
 *  - Legacy guard: Swedish glosses from the old English pivot (`wiktionary-pivot`, no longer built) are dropped. The current
 *    sense-checked Wiktionary translation tables (`wiktionary-trans`) and JMdict Swedish pass through.
 *  - Noisy secondary English glosses are filtered with the generic rules in shared/text.ts glossIssue (fragments of split
 *    Wiktionary glosses, unbalanced brackets, grammar jargon, "to must") and capped at 5.
 *  - Swedish surface forms are rebuilt from the curated inflection table only (Wiktionary form lists contain archaic/unrelated forms).
 */
export function cleanEntry(v: VocabEntry): VocabEntry {
  const tr = { ...v.translations };
  if (v.sources?.includes('wiktionary-pivot') && !v.sources.includes('jmdict-swe')) delete tr.sv;
  tr.en = (tr.en ?? []).filter((g, i) => i === 0 || (g.length <= 40 && !/[;:]$/.test(g) && !glossIssue(g, v.pos))).slice(0, 5);
  let forms = v.forms ?? [v.lemma];
  if (v.lang === 'sv') {
    const g = (v.grammar ?? {}) as Record<string, unknown>;
    const SKIP = new Set(['enEtt', 'gender', 'verbType', 'comparison']);
    const fromTable = Object.entries(g).filter(([k]) => !SKIP.has(k)).map(([, x]) => x).filter((x): x is string => typeof x === 'string').flatMap((x) => x.split(/[,/]/)).map((x) => x.trim().toLowerCase()).map((x) => x.replace(/^(en|ett) /, '')).filter((x) => /^[\p{L} -]+$/u.test(x) && !['en', 'ett', 'att'].includes(x));
    forms = [...new Set([v.lemma.toLowerCase(), ...fromTable])];
  }
  // The same hygiene for senses split by word class (es/it): notes and fragments go, a sense left with nothing goes too.
  const senses = v.senses?.map((x) => ({ ...x, en: x.en.filter((g) => !glossIssue(g, x.pos)) })).filter((x) => x.en.length);
  return { ...v, translations: tr, forms, ...(v.senses ? { senses: senses?.length ? senses : v.senses } : {}) };
}

async function chunked(c: Client, stmts: InStatement[]) {
  for (let i = 0; i < stmts.length; i += 400) await c.batch(stmts.slice(i, i + 400), 'write');
}

const hasTable = async (c: Client, name: string) =>
  Boolean((await c.execute({ sql: "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", args: [name] })).rows.length);
const columnsOf = async (c: Client, table: string) => new Set((await c.execute(`PRAGMA table_info(${table})`)).rows.map((r) => String(r.name)));

async function seedSources(c: Client) {
  const sources = read<{ id: string; name: string; url?: string; license: string; licenseUrl?: string; attribution?: string; usedFor?: string }[]>(join(DATA, 'vocab', 'sources.json')) ?? [];
  await chunked(c, sources.map((s) => ({
    sql: 'INSERT OR REPLACE INTO vocab_sources (id, name, url, license, license_url, attribution, used_for) VALUES (?, ?, ?, ?, ?, ?, ?)',
    args: [s.id, s.name, s.url ?? null, s.license, s.licenseUrl ?? null, s.attribution ?? null, s.usedFor ?? null],
  })));
}

/** Upserts one language's vocabulary + sentence bank (+ the vocab_forms index). Idempotent; ids are stable. */
export async function seedLang(c: Client, lang: string): Promise<number> {
  const vocab = (read<VocabEntry[]>(join(DATA, 'vocab', `${lang}.json`)) ?? []).map(finalEntry);
  for (const v of vocab) if (v.senses) validateSenses(v.id, v.senses);
  await chunked(c, vocab.map((v) => ({
    sql: `INSERT INTO vocabulary (id, lang, lemma, reading, traditional, pos, level, level_source, freq_rank, translations, grammar, forms, example, illustration, sources, senses)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET lemma=excluded.lemma, reading=excluded.reading, traditional=excluded.traditional, pos=excluded.pos, level=excluded.level,
            level_source=excluded.level_source, freq_rank=excluded.freq_rank, translations=excluded.translations, grammar=excluded.grammar, forms=excluded.forms,
            example=excluded.example, illustration=excluded.illustration, sources=excluded.sources, senses=excluded.senses`,
    args: [v.id, v.lang, v.lemma, v.reading ?? null, v.traditional ?? null, v.pos, v.level, v.levelSource, v.freqRank ?? null, JSON.stringify(v.translations),
      JSON.stringify(v.grammar ?? {}), JSON.stringify(v.forms ?? [v.lemma]), v.example ? JSON.stringify({ ...(v.example as object), examples: v.examples ?? [] }) : null, v.illustration ?? null, JSON.stringify(v.sources ?? []),
      v.senses ? JSON.stringify(v.senses) : null],
  })));
  const bank = read<BankEntry[]>(join(DATA, 'sentences', `${lang}.json`)) ?? [];
  await chunked(c, bank.map((s) => ({
    sql: `INSERT INTO sentence_bank (id, lang, text, translations, words, length, retired, extra) VALUES (?, ?, ?, ?, ?, ?, 0, ?)
          ON CONFLICT(id) DO UPDATE SET text=excluded.text, translations=excluded.translations, words=excluded.words, length=excluded.length, retired=0, extra=excluded.extra`,
    args: [s.id, lang, s.text, JSON.stringify(s.translations), JSON.stringify(s.words ?? []), s.length ?? s.text.length,
      s.pinyin || s.ruby ? JSON.stringify({ pinyin: s.pinyin, ruby: s.ruby }) : null],
  })));
  // Retire rows the current bank no longer contains, in one statement after the upsert (a crash midway leaves the old
  // pool active rather than an empty one). Nothing is deleted: answered sentences stay referenced by solo_attempts.
  if (bank.length)
    await c.execute({ sql: 'UPDATE sentence_bank SET retired = 1 WHERE lang = ? AND id NOT IN (SELECT value FROM json_each(?))', args: [lang, JSON.stringify(bank.map((b) => b.id))] });
  await seedForms(c, lang);
  return vocab.length;
}

/**
 * Rebuilds the inflected-form index (vocab_forms, migration 005) for one language from vocabulary.forms: one row per
 * (form, entry), tag 'lemma' for the headword. Reference data only; no-op when the table does not exist yet.
 */
export async function seedForms(c: Client, lang: string) {
  if (!(await hasTable(c, 'vocab_forms'))) return;
  await c.batch([
    { sql: 'DELETE FROM vocab_forms WHERE lang = ?', args: [lang] },
    { sql: `INSERT OR IGNORE INTO vocab_forms (lang, form, vocab_id, tag) SELECT lang, lower(lemma), id, 'lemma' FROM vocabulary WHERE lang = ?`, args: [lang] },
    { sql: `INSERT OR IGNORE INTO vocab_forms (lang, form, vocab_id, tag)
            SELECT v.lang, lower(trim(j.value)), v.id, 'form' FROM vocabulary v, json_each(CASE WHEN json_valid(v.forms) THEN v.forms ELSE '[]' END) j
            WHERE v.lang = ? AND j.type = 'text' AND trim(j.value) <> ''`, args: [lang] },
  ], 'write');
}

/** Upserts vocabulary + sentence bank from data/ for every language. Safe to re-run (keeps ids stable, so user history survives). */
export async function seed(c: Client) {
  await seedSources(c);
  const counts: Record<string, number> = {};
  for (const lang of LANG_CODES) counts[lang] = await seedLang(c, lang);
  await seedLexicon(c);
  return counts;
}

// ---------------------------------------------------------------------------------------------------------
// Iteration 3 (lexicon): curated senses, extra Swedish-translated examples and memory aids.
// Reference data only; idempotent; never touches user tables.

/** { vocabId: example } — one direct Tatoeba sv translation for entries that had none (scripts/vocab/build-sv-examples.mjs). */
let svExamples: Record<string, Record<string, unknown>> | null = null;
function withSvExample(v: VocabEntry): VocabEntry {
  svExamples ??= read<Record<string, Record<string, unknown>>>(join(DATA, 'vocab', 'overrides', 'sv-examples.json')) ?? {};
  const extra = svExamples[v.id];
  if (!extra || !v.example) return v;
  const list = (v.examples ?? []) as { text?: string }[];
  if (list.some((e) => e.text === extra.text)) return v;
  // appended, so sense example indexes (into the original list) stay valid
  return { ...v, examples: [...list, extra] };
}

/** `examples`: indexes into the entry's own examples, and/or short examples written out on the sense. */
export interface SenseExample { text: string; reading?: string; translation?: Record<string, string> }
export interface Sense { pos: string; en: string[]; sv?: string[]; examples?: (number | SenseExample)[]; note?: { en?: string; sv?: string } }
/** `keepExamples`: indexes of the generated examples that really show this word (a homograph's examples are left out). */
interface Override { senses?: Sense[]; keepExamples?: number[]; pos?: string; reading?: string; translations?: Record<string, string[]> }
const overrides: Record<string, Record<string, Override>> = {};
const overridesFor = (lang: string) => (overrides[lang] ??= read<Record<string, Override>>(join(DATA, 'vocab', 'overrides', `${lang}.json`)) ?? {});
/**
 * Curated corrections (data/vocab/overrides/<lang>.json): word class, reading, glosses and senses. When only the glosses
 * are corrected and the entry has generated senses, the corrected glosses become the first sense (the app shows
 * senses[0] as the headline meaning), followed by the generated senses of other word classes.
 */
export function withOverride(v: VocabEntry): VocabEntry {
  const o = overridesFor(v.lang)[v.id];
  if (!o) return v;
  const pos = o.pos ?? v.pos;
  let senses = o.senses ?? v.senses;
  if (!o.senses && o.translations && v.senses) {
    const same = v.senses.find((x) => x.pos === pos);
    const first: Sense = { pos, en: o.translations.en, ...(o.translations.sv ? { sv: o.translations.sv } : {}), ...(same?.examples ? { examples: same.examples } : {}) };
    const known = new Set(o.translations.en.map((g) => g.toLowerCase()));
    senses = [first, ...v.senses.filter((x) => x.pos !== pos && x.en.some((g) => !known.has(g.toLowerCase())))];
  }
  const kept = o.keepExamples ? (v.examples ?? []).filter((_, i) => o.keepExamples!.includes(i)) as { text: string; translations?: Record<string, string>; source?: string }[] : null;
  const examples = kept?.length ? { examples: kept, example: { ...kept[0], translation: kept[0].translations?.en ?? null } } : {};
  return { ...v, pos, ...examples, ...(o.reading ? { reading: o.reading } : {}), ...(o.translations ? { translations: o.translations } : {}), ...(senses ? { senses } : {}) };
}
/** Puts one translation first, in the displayed list and in the first sense (which is the headline meaning). */
export function withPrimary<T extends { pos: string; translations: Record<string, string[]>; senses?: Sense[] }>(v: T, tl: 'en' | 'sv', value: string): T {
  const first = (list: string[] | undefined) => [value, ...(list ?? []).filter((x) => x.toLowerCase() !== value.toLowerCase())];
  const senses = v.senses?.map((s, i) => (i === 0 ? { ...s, [tl]: first(s[tl]) } : s));
  return { ...v, translations: { ...v.translations, [tl]: first(v.translations[tl]) }, ...(senses ? { senses } : {}) };
}
/** One entry exactly as the database should hold it (before an administrator's corrections, which live in the database). */
export const finalEntry = (v: VocabEntry): VocabEntry => withOverride(withSvExample(cleanEntry(v)));
export interface MemoryAidEntry {
  id: string; vocabId: string; kind: 'visual' | 'components' | 'association' | 'grammar' | 'compare' | 'etymology';
  verified?: boolean; sv: string; en: string; parts?: { part: string; sv: string; en: string }[];
  example?: { text: string; reading?: string; sv?: string; en?: string }; source?: string;
}
const AID_KINDS = new Set(['visual', 'components', 'association', 'grammar', 'compare', 'etymology']);

/** Shape check shared by the seeder and the tests. Throws on the first bad record. */
export function validateSenses(id: string, senses: Sense[]) {
  if (!Array.isArray(senses) || senses.length === 0) throw new Error(`${id}: senses must be a non-empty array`);
  for (const s of senses) {
    if (typeof s.pos !== 'string' || !Array.isArray(s.en) || s.en.length === 0) throw new Error(`${id}: sense needs pos and en[]`);
    if (s.sv && (!Array.isArray(s.sv) || s.sv.some((x) => typeof x !== 'string'))) throw new Error(`${id}: sv must be string[]`);
    if (s.examples && s.examples.some((i) => (typeof i === 'object' ? !i?.text?.trim() : !Number.isInteger(i) || i < 0 || i > 2))) throw new Error(`${id}: example index out of range`);
  }
}
export function validateAid(a: MemoryAidEntry) {
  if (!a.id || !a.vocabId || !AID_KINDS.has(a.kind) || !a.sv?.trim() || !a.en?.trim()) throw new Error(`memory aid ${a.id}: id, vocabId, kind, sv and en are required`);
  if (a.verified && (a.kind !== 'etymology' || !a.source)) throw new Error(`memory aid ${a.id}: only cited etymology may be verified`);
}

export async function seedLexicon(c: Client) {
  // The current meanings, to write only rows that differ (every row written is billed on a metered remote database).
  const stored = new Map((await c.execute('SELECT id, pos, reading, translations, senses FROM vocabulary')).rows.map((r) => [String(r.id), r]));
  const ids = new Set(stored.keys());
  // An administrator's choice of main translation outranks the shipped data, also after an import.
  const primary = new Map((await hasTable(c, 'vocab_corrections') ? (await c.execute("SELECT vocab_id, translation_lang, value FROM vocab_corrections WHERE kind = 'primary'")).rows : [])
    .map((r) => [`${r.vocab_id} ${r.translation_lang}`, String(r.value)]));
  const stmts: InStatement[] = [];
  let meanings = 0, aids = 0, examples = 0;
  const pruneLangs: [string, string[]][] = [];
  for (const lang of LANG_CODES) {
    for (const raw of read<VocabEntry[]>(join(DATA, 'vocab', `${lang}.json`)) ?? []) {
      const row = stored.get(raw.id);
      if (!row) continue; // a language or word this database has not been seeded with (npm run db:seed adds it)
      let v = finalEntry(raw);
      for (const tl of ['en', 'sv'] as const) { const p = primary.get(`${v.id} ${tl}`); if (p) v = withPrimary(v, tl, p); }
      if (v.senses) validateSenses(v.id, v.senses);
      const want = [v.pos, v.reading ?? null, JSON.stringify(v.translations), v.senses ? JSON.stringify(v.senses) : null] as const;
      if (row.pos !== want[0] || row.reading !== want[1] || row.translations !== want[2] || row.senses !== want[3]) {
        stmts.push({ sql: 'UPDATE vocabulary SET pos = ?, reading = ?, translations = ?, senses = ? WHERE id = ?', args: [...want, v.id] });
        meanings++;
      }
      if (withSvExample(raw) !== raw || overridesFor(lang)[raw.id]?.keepExamples) {
        // Extra Swedish example or a corrected example list: exactly what a full seed would write.
        const example = JSON.stringify({ ...(v.example as object), examples: v.examples ?? [] });
        stmts.push({ sql: 'UPDATE vocabulary SET example = ? WHERE id = ? AND example IS NOT ?', args: [example, v.id, example] });
        examples++;
      }
    }
    // Only data/memory/<lang>.json is read (per language code); data/memory/relations.json is a different format and is skipped.
    const memoryFile = read<MemoryAidEntry[]>(join(DATA, 'memory', `${lang}.json`));
    const memory = memoryFile ?? [];
    if (memoryFile) pruneLangs.push([lang, memory.map((a) => a.id)]);
    for (const [i, a] of memory.entries()) {
      validateAid(a);
      if (!ids.has(a.vocabId)) continue;
      stmts.push({
        sql: `INSERT INTO memory_aids (id, vocab_id, lang, kind, verified, content, source, sort) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET vocab_id=excluded.vocab_id, lang=excluded.lang, kind=excluded.kind, verified=excluded.verified,
                content=excluded.content, source=excluded.source, sort=excluded.sort`,
        args: [a.id, a.vocabId, lang, a.kind, a.verified ? 1 : 0, JSON.stringify({ sv: a.sv, en: a.en, parts: a.parts, example: a.example }), a.source ?? null, i],
      });
      aids++;
    }
  }
  // Prune seeded aids whose ids were removed from the JSON files. Seeded rows only: a row created by a user (a user/owner
  // column, if a later migration adds one) is never touched, nor are saved_memory_aids / word_notes.
  const cols = await columnsOf(c, 'memory_aids');
  const ownerCol = ['user_id', 'created_by', 'owner_id'].find((k) => cols.has(k));
  for (const [lang, keep] of pruneLangs)
    stmts.push({
      sql: `DELETE FROM memory_aids WHERE lang = ? AND id LIKE ? AND id NOT IN (SELECT value FROM json_each(?))${ownerCol ? ` AND ${ownerCol} IS NULL` : ''}`,
      args: [lang, `${lang}-%`, JSON.stringify(keep)],
    });
  await chunked(c, stmts);
  return { meanings, aids, examples };
}

/**
 * Fingerprint of everything seedLexicon() reads (overrides, memory aids, vocabulary files) and of this file's code.
 * Startup skips seedLexicon() when it matches the stored value: on a metered remote database (Turso) an unchanged
 * restart then costs one read instead of reading every vocabulary id and rewriting thousands of unchanged rows.
 */
export function lexiconHash(): string {
  const h = createHash('sha256');
  const files = [
    ...['vocab', join('vocab', 'overrides'), 'memory'].flatMap((d) => (existsSync(join(DATA, d)) ? readdirSync(join(DATA, d)).filter((f) => f.endsWith('.json')).sort().map((f) => join(DATA, d, f)) : [])),
    new URL(import.meta.url).pathname,
  ];
  for (const f of files) h.update(f.slice(f.lastIndexOf('data'))).update(readFileSync(f));
  return h.digest('hex');
}
async function lexiconUpToDate(c: Client, hash: string) {
  try { return (await get<{ value: string }>(c, "SELECT value FROM app_meta WHERE key = 'lexicon_hash'"))?.value === hash; } catch { return false; }
}
async function markLexicon(c: Client, hash: string) {
  await c.execute({ sql: "INSERT INTO app_meta (key, value, updated_at) VALUES ('lexicon_hash', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at", args: [hash, new Date().toISOString()] });
}

export async function seedIfEmpty(c: Client) {
  // existence check, not COUNT(*): a count reads every row, which a metered remote database bills
  const any = await get(c, 'SELECT 1 AS x FROM vocabulary LIMIT 1');
  const hash = lexiconHash();
  if (!any) {
    const counts = await seed(c);
    console.log('seeded vocabulary', counts);
  } else {
    // New languages (es/it in iteration 4) and the vocab_forms index are loaded by `npm run db:seed`, never at startup.
    if (await lexiconUpToDate(c, hash)) return;
    await seedLexicon(c);
  }
  await markLexicon(c, hash);
}
