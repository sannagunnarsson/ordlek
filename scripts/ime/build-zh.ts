// Builds public/ime/zh-pinyin.tsv: the offline dictionary behind the built-in pinyin input.
//   node scripts/ime/build-zh.ts
// Sources (all local, all free):
//   data/raw/cedict/cedict.txt     CC-CEDICT, CC BY-SA 4.0 (MDBG) — words, simplified/traditional, pinyin
//   data/raw/hsk/complete.json     HSK word lists (drkameleon/complete-hsk-vocabulary, MIT) — frequency rank, level
//   data/raw/tatoeba/cmn_sentences Tatoeba, CC BY 2.0 FR — how often a word/character occurs in real sentences
//   data/vocab/zh.json             Ordlek's own Mandarin bank — its words get a small boost
// Output line: simplified \t traditional-if-different \t pinyin with tone numbers \t score (≈100·log10 frequency)
import { readFileSync, writeFileSync } from 'node:fs';
import { SYLLABLES } from '../../shared/ime/pinyin.ts';

const root = new URL('../../', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), 'utf8');

interface Ced { trad: string; simp: string; py: string[]; defs: string }
const SKIP_DEF = /^(old |archaic |Japanese |obscure |ancient )?variant of|^see [^ ]+$|^surname [^ ]+$|^\(archaic\)|^\(old\)|^\(Tw\)|^Taiwan pr\./;

const ced: Ced[] = [];
for (const line of read('data/raw/cedict/cedict.txt').split('\n')) {
  if (!line || line[0] === '#') continue;
  const m = /^(\S+) (\S+) \[([^\]]+)\] \/(.*)\/\s*$/.exec(line);
  if (!m) continue;
  const [, trad, simp, rawPy, defs] = m;
  const py = rawPy.toLowerCase().replace(/u:/g, 'v').split(' ');
  if (py.length !== [...simp].length) continue; // punctuation, letters, erhua
  if (!py.every((p) => /^[a-z]+[1-5]$/.test(p) && SYLLABLES.has(p.slice(0, -1)))) continue;
  if (!/\p{Script=Han}/u.test(simp)) continue;
  const senses = defs.split('/');
  if (senses.every((d) => SKIP_DEF.test(d) || /^CL:/.test(d))) continue;
  ced.push({ trad, simp, py, defs });
}
console.log('cedict usable entries', ced.length);

// Count occurrences of every CEDICT form (simplified and traditional) in Tatoeba's Mandarin sentences.
const forms = new Set<string>();
for (const e of ced) (forms.add(e.simp), forms.add(e.trad));
const count = new Map<string, number>();
for (const line of read('data/raw/tatoeba/cmn_sentences.tsv').split('\n')) {
  const text = line.split('\t')[2];
  if (!text) continue;
  const ch = [...text];
  for (let i = 0; i < ch.length; i++) {
    let s = '';
    for (let len = 1; len <= 6 && i + len <= ch.length; len++) {
      s += ch[i + len - 1];
      if (forms.has(s)) count.set(s, (count.get(s) ?? 0) + 1);
    }
  }
}
const occ = (e: Ced) => (count.get(e.simp) ?? 0) + (e.trad !== e.simp ? count.get(e.trad) ?? 0 : 0);

// HSK: rank by frequency, keyed by simplified + numbered pinyin.
const hsk = new Map<string, number>();
for (const w of JSON.parse(read('data/raw/hsk/complete.json')) as { simplified: string; frequency: number; forms: { transcriptions: { numeric: string } }[] }[])
  for (const f of w.forms) {
    const key = `${w.simplified}|${f.transcriptions.numeric.toLowerCase().replace(/u:/g, 'v').replace(/ü/g, 'v')}`;
    hsk.set(key, Math.min(hsk.get(key) ?? Infinity, w.frequency || 50000));
  }
const vocab = new Set((JSON.parse(read('data/vocab/zh.json')) as { lemma: string }[]).map((v) => v.lemma));

// Which reading of a polyphonic character is common: weight each (char, reading) by the words that use it.
const readingWeight = new Map<string, number>();
for (const e of ced) {
  const ch = [...e.simp];
  if (ch.length < 2) continue;
  const w = 1 + occ(e) + (hsk.has(`${e.simp}|${e.py.join(' ')}`) ? 20 : 0);
  ch.forEach((c, i) => readingWeight.set(`${c}|${e.py[i]}`, (readingWeight.get(`${c}|${e.py[i]}`) ?? 0) + w));
}
// HSK gives one frequency per character, not per reading. For frequent polyphonic characters whose standalone
// use is dominated by one reading, that reading gets the character's HSK weight (的 de ≫ dì, 说 shuō ≫ shuì).
// Characters where several readings are common on their own (地 dì/de, 长 cháng/zhǎng, 行 xíng/háng) are left out.
const PRIMARY: Record<string, string> = {
  的: 'de5', 了: 'le5', 说: 'shuo1', 会: 'hui4', 着: 'zhe5', 得: 'de5', 还: 'hai2', 都: 'dou1', 要: 'yao4', 为: 'wei4',
  和: 'he2', 只: 'zhi3', 什: 'shen2', 么: 'me5', 没: 'mei2', 便: 'bian4', 觉: 'jue2', 种: 'zhong3', 少: 'shao3',
  好: 'hao3', 大: 'da4', 中: 'zhong1', 看: 'kan4', 发: 'fa1', 重: 'zhong4', 当: 'dang1', 相: 'xiang1', 乐: 'le4',
  差: 'cha4', 应: 'ying1', 正: 'zheng4', 将: 'jiang1', 把: 'ba3', 给: 'gei3', 过: 'guo4', 那: 'na4', 哪: 'na3',
  呢: 'ne5', 吗: 'ma5', 啊: 'a5', 吧: 'ba5', 们: 'men5', 个: 'ge4', 这: 'zhe4', 一: 'yi1', 不: 'bu4', 能: 'neng2',
  分: 'fen1', 难: 'nan2', 朝: 'chao2', 似: 'si4', 漂: 'piao4', 亮: 'liang4', 解: 'jie3', 弹: 'tan2',
};
for (const [k, rank] of hsk) {
  const [w, py] = k.split('|');
  if ([...w].length !== 1 || py.includes(' ') || !PRIMARY[w]) continue;
  if (PRIMARY[w] === py) readingWeight.set(k, (readingWeight.get(k) ?? 0) + 2e5 / rank);
}
const charTotal = new Map<string, number>();
for (const e of ced) if ([...e.simp].length === 1) {
  const k = `${e.simp}|${e.py[0]}`;
  if (!readingWeight.has(k)) readingWeight.set(k, 1);
}
for (const [k, w] of readingWeight) {
  const c = k.split('|')[0];
  charTotal.set(c, (charTotal.get(c) ?? 0) + w);
}

const lg = (x: number) => Math.log10(1 + x) * 100;
const out = new Map<string, { simp: string; trad: string; py: string; score: number }>();
for (const e of ced) {
  const py = e.py.join(' ');
  const single = [...e.simp].length === 1;
  const rank = hsk.get(`${e.simp}|${py}`);
  let n = occ(e);
  // Share of this reading among the character's readings (1 for words): 会 huì ≫ 会 kuài.
  const share = single ? (readingWeight.get(`${e.simp}|${e.py[0]}`) ?? 1) / (charTotal.get(e.simp) ?? 1) : 1;
  n *= share;
  let score = lg(n);
  if (rank) score = Math.max(score, 100 * Math.log10(1e6 / rank) - 100 + 100 * Math.log10(Math.max(share, 0.01))) + 40;
  if (vocab.has(e.simp) && rank) score += 20;
  // Keep: every HSK word, every bank word, characters seen in real text, and multi-character words seen 3+ times.
  const keep = rank || (single ? n >= 0.5 : n >= 3) || (vocab.has(e.simp) && !single);
  if (!keep) continue;
  if (/^surname /.test(e.defs) && !rank) score -= 80; // a family-name reading shouldn't outrank the ordinary one
  const key = `${e.simp}|${py}`;
  const prev = out.get(key);
  if (prev && prev.score >= score) continue;
  out.set(key, { simp: e.simp, trad: e.trad === e.simp ? '' : e.trad, py, score: Math.max(1, Math.round(score)) });
}
// Make sure every syllable has at least one character to pick.
const covered = new Set([...out.values()].filter((v) => !v.py.includes(' ')).map((v) => v.py.slice(0, -1)));
const missing = [...SYLLABLES].filter((s) => !covered.has(s));
for (const s of missing) {
  const e = ced.filter((x) => x.py.length === 1 && x.py[0].slice(0, -1) === s).sort((a, b) => occ(b) - occ(a))[0];
  if (e) out.set(`${e.simp}|${e.py[0]}`, { simp: e.simp, trad: e.trad === e.simp ? '' : e.trad, py: e.py[0], score: 1 });
}

const rows = [...out.values()].sort((a, b) => b.score - a.score || a.py.localeCompare(b.py));
const header = [
  '# Ordlek pinyin input dictionary. Generated by scripts/ime/build-zh.ts — do not edit by hand.',
  '# Words and pinyin: CC-CEDICT (MDBG), CC BY-SA 4.0, https://www.mdbg.net/chinese/dictionary?page=cc-cedict',
  '# Frequencies: HSK lists (complete-hsk-vocabulary, MIT) and Tatoeba sentence counts (CC BY 2.0 FR).',
  '# This file is shared under CC BY-SA 4.0. Columns: simplified, traditional (if different), pinyin, score.',
];
const body = rows.map((r) => `${r.simp}\t${r.trad}\t${r.py}\t${r.score}`).join('\n');
writeFileSync(new URL('public/ime/zh-pinyin.tsv', root), `${header.join('\n')}\n${body}\n`);
console.log('rows', rows.length, 'bytes', Buffer.byteLength(body), 'syllables without a char', missing.length);
