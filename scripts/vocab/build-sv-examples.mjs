// Adds one Swedish-translated Tatoeba example to entries whose examples have no Swedish translation.
// Source: the already-built sentence bank (data/sentences/<lang>.json), whose `sv` texts are direct Tatoeba
// translations (swe links, CC BY 2.0 FR). No machine translation, no pivoting through English.
// zh relies on CC-CEDICT segmentation of the bank plus a toned-reading check; fr/ja (form/homograph ambiguity) also require that the
// sentence's English translation contains one of the entry's English glosses.
// Output: data/vocab/overrides/sv-examples.json  { [vocabId]: example }   (applied by server/scripts/seed-lib.ts)
import { readFileSync, writeFileSync } from 'node:fs';

const out = {};
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const glossRe = (g) => {
  const core = g.replace(/\(.*?\)/g, '').replace(/^to /, '').replace(/\b(sb|sth)\b/g, '').trim().toLowerCase();
  if (core.length < 3) return null;
  return new RegExp(`\\b${esc(core)}(s|es|ed|d|ing)?\\b`, 'i');
};
// zh: the sentence's Tatoeba pinyin must contain the headword's toned reading (只 zhǐ ≠ 只 zhī, a classifier).
const flat = (p) => (p ?? '').toLowerCase().normalize('NFC').replace(/[^\p{L}]/gu, '');
const readingOk = (e, s) => !!e.reading && flat(s.pinyin).includes(flat(e.reading));
for (const lang of ['zh', 'ja', 'fr']) {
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
writeFileSync('data/vocab/overrides/sv-examples.json', JSON.stringify(out, null, 0).replace(/,"(\w+:)/g, ',\n"$1') + '\n');
