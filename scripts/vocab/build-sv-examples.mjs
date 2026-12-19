// Adds one Swedish-translated Tatoeba example to entries whose examples have no Swedish translation.
// Source: the already-built sentence bank (data/sentences/<lang>.json), whose `sv` texts are direct Tatoeba
// translations (swe links, CC BY 2.0 FR). No machine translation, no pivoting through English.
// zh relies on CC-CEDICT segmentation of the bank plus a toned-reading check; fr/ja (form/homograph ambiguity) also require that the
// sentence's English translation contains one of the entry's English glosses.
// Output: data/vocab/overrides/sv-examples.json  { [vocabId]: example }   (applied by server/scripts/seed-lib.ts)
import { readFileSync, writeFileSync } from 'node:fs';
import { buildSentences } from './build-sentences.mjs';

// Iteration 4 (`--tatoeba zh|ja|fr`): the bank holds only ~2,500 sentences per language, so the full Tatoeba candidate set is
// searched too: buildSentences is re-run on a copy of the entries with a high weight on a *direct* Swedish translation (swe
// link of the sentence itself; indirect ones via English are not used here) and without writing anything. The same sense
// checks apply. Existing overrides are kept; entries are only added.
const tIdx = process.argv.indexOf('--tatoeba');
const indirect = process.argv.includes('--indirect');
const tLangs = tIdx > 0 ? process.argv.slice(tIdx + 1).filter((a) => !a.startsWith('--')) : [];
// `--indirect`: second pass for beginner levels only. Tatoeba's indirect translation (the Swedish sentence linked to the English
// translation of the sentence, as tatoeba.org lists it) is accepted when no direct one exists; marked `svIndirect: true`.
const PRIORITY = new Set(['A1', 'A2', 'B1', 'HSK1', 'HSK2', 'HSK3', 'N5', 'N4']);

const out = tLangs.length ? JSON.parse(readFileSync('data/vocab/overrides/sv-examples.json', 'utf8')) : {};
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const glossRe = (g) => {
  const core = g.replace(/\(.*?\)/g, '').replace(/^to /, '').replace(/\b(sb|sth)\b/g, '').trim().toLowerCase();
  if (core.length < 3) return null;
  return new RegExp(`\\b${esc(core)}(s|es|ed|d|ing)?\\b`, 'i');
};
// zh: the sentence's Tatoeba pinyin must contain the headword's toned reading (只 zhǐ ≠ 只 zhī, a classifier).
const flat = (p) => (p ?? '').toLowerCase().normalize('NFC').replace(/[^\p{L}]/gu, '');
const readingOk = (e, s) => !!e.reading && flat(s.pinyin).includes(flat(e.reading));
for (const lang of tLangs.length ? [] : ['zh', 'ja', 'fr']) {
  const vocab = JSON.parse(readFileSync(`data/vocab/${lang}.json`, 'utf8'));
  const bank = JSON.parse(readFileSync(`data/sentences/${lang}.json`, 'utf8'));
  const by = new Map();
  for (const s of bank) if (s.translations.sv?.length && s.translations.en?.length) for (const w of s.words ?? []) (by.get(w) ?? by.set(w, []).get(w)).push(s);
  let n = 0;
  for (const e of vocab) {
    if (!e.examples?.length || e.examples.some((x) => x.translations?.sv)) continue;
    const have = new Set(e.examples.map((x) => x.text));
    const res = lang === 'zh' ? [] : (e.translations.en ?? []).map(glossRe).filter(Boolean);
    const pick = (by.get(e.id) ?? [])
      .filter((s) => !have.has(s.text))
      .filter((s) => (lang === 'zh' ? readingOk(e, s) : s.translations.en.some((t) => res.some((r) => r.test(t)))))
      .sort((a, b) => a.length - b.length || a.id.localeCompare(b.id))[0];
    if (!pick) continue;
    out[e.id] = { text: pick.text, translations: { en: pick.translations.en[0], sv: pick.translations.sv[0] }, ...(pick.pinyin ? { pinyin: pick.pinyin } : {}), ...(pick.ruby ? { ruby: pick.ruby } : {}), source: pick.id };
    n++;
  }
  console.log(lang, 'added', n);
}
for (const lang of tLangs) {
  const vocab = JSON.parse(readFileSync(`data/vocab/${lang}.json`, 'utf8'));
  const copy = JSON.parse(JSON.stringify(vocab));
  await buildSentences({ [lang]: copy }, { svBonus: 50, noWrite: true, svIndirect: indirect });
  const byId = new Map(copy.map((e) => [e.id, e]));
  let n = 0;
  for (const e of vocab) {
    if (!e.example || out[e.id] || (indirect && !PRIORITY.has(e.level)) || (e.examples ?? []).some((x) => x.translations?.sv)) continue;
    const have = new Set((e.examples ?? []).map((x) => x.text));
    const res = lang === 'zh' ? [] : (e.translations.en ?? []).map(glossRe).filter(Boolean);
    const pick = (byId.get(e.id)?.examples ?? []).find((x) => x.translations?.sv && (indirect || !x.svIndirect) && !have.has(x.text) &&
      (lang === 'zh' ? readingOk(e, x) : res.some((r) => r.test(x.translations.en))));
    if (!pick) continue;
    out[e.id] = { text: pick.text, translations: { en: pick.translations.en, sv: pick.translations.sv }, ...(pick.pinyin ? { pinyin: pick.pinyin } : {}), ...(pick.ruby ? { ruby: pick.ruby } : {}), ...(pick.svIndirect ? { svIndirect: true } : {}), source: pick.source };
    n++;
  }
  console.log(lang, 'added from full Tatoeba', indirect ? '(indirect allowed)' : '', n);
}
writeFileSync('data/vocab/overrides/sv-examples.json', JSON.stringify(out, null, 0).replace(/,"(\w+:)/g, ',\n"$1') + '\n');
