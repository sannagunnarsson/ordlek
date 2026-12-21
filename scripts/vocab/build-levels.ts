// Level word lists for sentence grading (shared/difficulty.ts), written to data/levels/<lang>.json as [form, levelIndex]
// pairs. They extend the app's own vocabulary (data/vocab), which only holds the 3000-5000 words it teaches:
//   zh  Complete HSK Vocabulary (HSK 3.0 levels 1-7, MIT)          → every HSK word, including function words (了, 个)
//   ja  JLPT lists by Jonathan Waller (CC BY), N5-N1                → kanji and kana spellings
//   sv  Swedish Kelly list (CC BY-SA), CEFR A1-C2                  → base forms
//   fr, es, it: the app's own frequency-banded vocabulary is the level list (words beyond it are rarer than C2 bands).
// Needs data/raw (see docs/DATASETS.md); the output is committed so grading and validation run without it.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
// @ts-expect-error plain JS helpers without type declarations
import { verbForms, iAdjForms } from './ja-conj.mjs';

const ROOT = join(import.meta.dirname, '..', '..');
const RAW = join(ROOT, 'data', 'raw');
const OUT = join(ROOT, 'data', 'levels');
mkdirSync(OUT, { recursive: true });

function write(lang: string, m: Map<string, number>, source: string) {
  const pairs = [...m].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
  writeFileSync(join(OUT, `${lang}.json`), JSON.stringify({ source, forms: pairs }) + '\n');
  console.log(`levels ${lang}: ${pairs.length} forms`);
}
const put = (m: Map<string, number>, f: string, lv: number) => {
  const k = f.normalize('NFKC').trim().toLowerCase();
  if (k && (m.get(k) ?? 99) > lv) m.set(k, lv);
};

// zh: HSK 3.0 ("new-1" … "new-7"; 7 covers bands 7-9)
{
  const hsk = JSON.parse(readFileSync(join(RAW, 'hsk', 'complete.json'), 'utf8')) as { simplified: string; level: string[] }[];
  const m = new Map<string, number>();
  for (const w of hsk) {
    const lv = Math.min(...w.level.filter((l) => l.startsWith('new-')).map((l) => Number(l.slice(4)) - 1));
    if (Number.isFinite(lv)) put(m, w.simplified, Math.min(lv, 6));
  }
  write('zh', m, 'Complete HSK Vocabulary (drkameleon/complete-hsk-vocabulary, MIT), HSK 3.0 levels');
}

// ja: JLPT N5 (index 0) … N1 (index 4)
{
  const m = new Map<string, number>();
  const csvRow = (line: string) => {
    const out: string[] = [];
    let cur = '', q = false;
    for (const ch of line) {
      if (ch === '"') q = !q;
      else if (ch === ',' && !q) { out.push(cur); cur = ''; }
      else cur += ch;
    }
    out.push(cur);
    return out;
  };
  for (const [n, lv] of [[5, 0], [4, 1], [3, 2], [2, 3], [1, 4]] as const) {
    const lines = readFileSync(join(RAW, 'jlpt', `n${n}.csv`), 'utf8').split('\n').slice(1);
    for (const line of lines) {
      if (!line.trim()) continue;
      const [expr, reading, meaning] = csvRow(line);
      const clean = (x: string) => x.replace(/[（(].*?[)）]/g, '').replace(/[~〜～]/g, '').trim();
      for (const e of expr.split(/[;；、,\s]+/)) put(m, clean(e), lv);
      // kana spellings: sentences often write a word in kana; one-kana readings would match particles, so skip them
      for (const r of (reading ?? '').split(/[;；、,\s]+/).map(clean)) if ([...r].length >= 2) put(m, r, lv);
      // conjugated forms (行きます, 行って) so sentences with inflected verbs and adjectives are read correctly
      const word = clean(expr.split(/[;；、,\s]+/)[0] ?? '');
      const kana = clean((reading ?? '').split(/[;；、,\s]+/)[0] ?? '');
      for (const f of conjugate(word, kana, meaning ?? '')) if ([...f].length >= 2) put(m, f, lv);
    }
  }
  write('ja', m, 'JLPT vocabulary lists by Jonathan Waller (tanos.co.uk, CC BY) via open-anki-jlpt-decks (MIT)');
}

/** Japanese inflected forms. Verb class from the reading: -iru/-eru verbs are ichidan except the common godan ones. */
function conjugate(word: string, kana: string, meaning: string): string[] {
  const out: string[] = [];
  if (/^to /.test(meaning.trim()) && /[うくぐすつぬぶむる]$/.test(word)) {
    const GODAN_RU = new Set(['かえる', 'はいる', 'しる', 'はしる', 'きる', 'いる', 'へる', 'しゃべる', 'まいる', 'にぎる', 'ける', 'ける', 'すべる', 'あせる', 'かぎる', 'ちる']);
    let type = 'godan';
    if (word.endsWith('する') || word.endsWith('来る') || word.endsWith('くる')) type = 'irregular';
    else if (word.endsWith('る') && /[いきぎしじちぢにひびぴみりえけげせぜてでねへべぺめれ]る$/.test(kana) && !GODAN_RU.has(kana)) type = 'ichidan';
    const v = verbForms(word, type, { iku: kana === 'いく' || word === '行く' });
    if (v) out.push(...v.forms);
    // masu-stem: 行き in 行きましょう (the endings ましょう, たい follow it)
    if (type === 'godan') out.push(word.slice(0, -1) + ({ う: 'い', く: 'き', ぐ: 'ぎ', す: 'し', つ: 'ち', ぬ: 'に', ぶ: 'び', む: 'み', る: 'り' } as Record<string, string>)[word.slice(-1)]);
  } else if (word.endsWith('い') && kana.endsWith('い') && !/^to /.test(meaning.trim())) {
    out.push(...iAdjForms(word));
  }
  return out;
}

// sv: Kelly (cefr 1-6)
{
  const xml = readFileSync(join(RAW, 'kelly', 'kelly.xml'), 'utf8');
  const m = new Map<string, number>();
  for (const e of xml.split('<LexicalEntry>').slice(1)) {
    const cefr = Number(/<cefr>(\d)<\/cefr>/.exec(e)?.[1]);
    const gf = /<gf>([^<]+)<\/gf>/.exec(e)?.[1];
    if (gf && cefr >= 1 && cefr <= 6 && !/\s/.test(gf.trim())) put(m, gf, cefr - 1);
  }
  write('sv', m, 'Swedish Kelly list (Språkbanken, CC BY-SA 3.0), CEFR levels');
}
