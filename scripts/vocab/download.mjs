// Downloads raw datasets into data/raw/<source>/. Treated as untrusted DATA: nothing is executed.
import { execFileSync } from 'node:child_process';
import { mkdirSync, existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const RAW = join(ROOT, 'data', 'raw');
const force = process.argv.includes('--force');

function curl(url, out) {
  mkdirSync(dirname(out), { recursive: true });
  if (existsSync(out) && !force) { console.log('have', out); return; }
  console.log('GET ', url);
  execFileSync('curl', ['-sSL', '-f', '--retry', '3', '-A', 'vocab-pipeline/1.0', '-o', out, url], { stdio: 'inherit' });
}
const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'inherit' });

// --- Mandarin: HSK 3.0 lists (MIT repo; definitions from CC-CEDICT)
curl('https://raw.githubusercontent.com/drkameleon/complete-hsk-vocabulary/main/complete.json', join(RAW, 'hsk', 'complete.json'));

// --- Japanese: JMdict via jmdict-simplified (latest release): English + Swedish glosses
const rel = JSON.parse(execFileSync('curl', ['-sSL', '-f', 'https://api.github.com/repos/scriptin/jmdict-simplified/releases/latest']).toString());
for (const key of ['eng', 'swe']) {
  const a = rel.assets.find((x) => x.name.startsWith(`jmdict-${key}-`) && x.name.endsWith('.json.tgz'));
  const dir = join(RAW, 'jmdict');
  const tgz = join(dir, `jmdict-${key}.json.tgz`);
  if (!existsSync(join(dir, `jmdict-${key}.json`))) {
    curl(a.browser_download_url, tgz);
    run('tar', ['-xzf', tgz, '-C', dir]);
    const f = readdirSync(dir).find((n) => n.startsWith(`jmdict-${key}-`) && n.endsWith('.json'));
    if (f) run('mv', [join(dir, f), join(dir, `jmdict-${key}.json`)]);
  }
}
writeFileSync(join(RAW, 'jmdict', 'release.txt'), rel.tag_name + '\n');
for (const n of [1, 2, 3, 4, 5]) {
  curl(`https://raw.githubusercontent.com/jamsinclair/open-anki-jlpt-decks/main/src/n${n}.csv`, join(RAW, 'jlpt', `n${n}.csv`));
}

// --- French: Lexique 3.83 + Wiktionary (kaikki.org) glosses
if (!existsSync(join(RAW, 'lexique', 'Lexique383.tsv'))) {
  curl('http://www.lexique.org/databases/Lexique383/Lexique383.zip', join(RAW, 'lexique', 'Lexique383.zip'));
  run('unzip', ['-o', '-j', join(RAW, 'lexique', 'Lexique383.zip'), 'Lexique383/Lexique383.tsv', 'Lexique383/CC.BY.SA.txt', '-d', join(RAW, 'lexique')]);
}
curl('https://kaikki.org/dictionary/French/kaikki.org-dictionary-French.jsonl', join(RAW, 'kaikki', 'French.jsonl'));
curl('https://kaikki.org/dictionary/Swedish/kaikki.org-dictionary-Swedish.jsonl', join(RAW, 'kaikki', 'Swedish.jsonl'));

// --- Swedish: Kelly list
curl('https://svn.spraakbanken.gu.se/sb-arkiv/pub/lexikon/kelly/kelly.xml', join(RAW, 'kelly', 'kelly.xml'));

// --- Tatoeba per-language exports
const T = 'https://downloads.tatoeba.org/exports/per_language';
const tat = join(RAW, 'tatoeba');
const files = [];
for (const l of ['fra', 'swe', 'cmn', 'jpn', 'eng']) files.push(`${l}/${l}_sentences.tsv.bz2`);
for (const [a, b] of [['fra', 'eng'], ['fra', 'swe'], ['swe', 'eng'], ['cmn', 'eng'], ['cmn', 'swe'], ['jpn', 'eng'], ['jpn', 'swe']]) files.push(`${a}/${a}-${b}_links.tsv.bz2`);
for (const f of files) {
  const base = f.split('/')[1];
  const bz = join(tat, base);
  if (!existsSync(bz.replace(/\.bz2$/, ''))) { curl(`${T}/${f}`, bz); run('bzip2', ['-dk', bz]); }
}
// --- CC-CEDICT full dictionary (official MDBG export, CC BY-SA 4.0): zh segmentation + per-word pinyin fallback
if (!existsSync(join(RAW, 'cedict', 'cedict.txt'))) {
  curl('https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz', join(RAW, 'cedict', 'cedict.txt.gz'));
  run('gunzip', ['-kf', join(RAW, 'cedict', 'cedict.txt.gz')]);
}

// --- Tatoeba transcriptions (pinyin for cmn, furigana for jpn; CC BY 2.0 FR like all Tatoeba exports)
if (!existsSync(join(RAW, 'transcriptions', 'transcriptions.csv'))) {
  curl('https://downloads.tatoeba.org/exports/transcriptions.tar.bz2', join(RAW, 'transcriptions', 'transcriptions.tar.bz2'));
  run('tar', ['-xjf', join(RAW, 'transcriptions', 'transcriptions.tar.bz2'), '-C', join(RAW, 'transcriptions'), 'transcriptions.csv']);
}

// --- English Wiktionary translation tables (kaikki.org English edition, ~530 MB gz). Streamed and reduced on the fly to a
// compact extract (~8 MB); the full file is never stored. Parsed as data only (JSON.parse in extract-trans.mjs).
// v2 (iteration 4) also keeps Spanish and Italian columns; the marker file forces one re-extract of older extracts.
const transOut = join(RAW, 'kaikki', 'en-trans.jsonl');
const transMarker = join(RAW, 'kaikki', 'en-trans.v2');
if (!existsSync(transOut) || !existsSync(transMarker) || force) {
  console.log('GET  kaikki English (streamed -> en-trans.jsonl)');
  const here = dirname(fileURLToPath(import.meta.url));
  execFileSync('bash', ['-o', 'pipefail', '-c', 'curl -sSL -f --retry 3 -A vocab-pipeline/1.0 "$0" | gunzip | node "$1" "$2"',
    'https://kaikki.org/dictionary/English/kaikki.org-dictionary-English.jsonl.gz', join(here, 'extract-trans.mjs'), transOut], { stdio: 'inherit' });
  writeFileSync(transMarker, new Date().toISOString() + '\n');
}

// --- Spanish + Italian (iteration 4)
// Frequency: FrequencyWords (hermitdave), OpenSubtitles 2018 word counts; content CC BY-SA 4.0 (README), code MIT.
for (const l of ['es', 'it']) curl(`https://raw.githubusercontent.com/hermitdave/FrequencyWords/master/content/2018/${l}/${l}_50k.txt`, join(RAW, 'freq', `${l}_50k.txt`));
// Wiktionary (kaikki.org per-language extract, ~80-100 MB gz, ~1 GB raw): streamed and reduced to headwords in the frequency list.
const here2 = dirname(fileURLToPath(import.meta.url));
for (const [l, name] of [['es', 'Spanish'], ['it', 'Italian']]) {
  const outFile = join(RAW, 'kaikki', `${name}.lemmas.jsonl`);
  if (existsSync(outFile) && !force) { console.log('have', outFile); continue; }
  console.log(`GET  kaikki ${name} (streamed -> ${name}.lemmas.jsonl)`);
  execFileSync('bash', ['-o', 'pipefail', '-c', 'curl -sSL -f --retry 3 -A vocab-pipeline/1.0 "$0" | gunzip | node "$1" "$2" "$3" "$4"',
    `https://kaikki.org/dictionary/${name}/kaikki.org-dictionary-${name}.jsonl.gz`, join(here2, 'extract-lang.mjs'), l, join(RAW, 'freq', `${l}_50k.txt`), outFile], { stdio: 'inherit' });
}
// Tatoeba Spanish/Italian sentences + links (and English->Swedish links for Tatoeba's indirect translations)
const tat2 = [];
for (const l of ['spa', 'ita']) { tat2.push(`${l}/${l}_sentences.tsv.bz2`, `${l}/${l}-eng_links.tsv.bz2`, `${l}/${l}-swe_links.tsv.bz2`); }
tat2.push('eng/eng-swe_links.tsv.bz2');
for (const f of tat2) {
  const base = f.split('/')[1];
  const bz = join(tat, base);
  if (!existsSync(bz.replace(/\.bz2$/, ''))) { curl(`${T}/${f}`, bz); run('bzip2', ['-d', bz]); }
}
console.log('download done');
