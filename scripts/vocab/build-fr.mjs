// French: Lexique 3.83 (CC BY-SA 4.0: frequency, forms) + Wiktionary via kaikki.org (CC BY-SA 4.0: English glosses, gender, conjugation)
import { RAW, OUT, readTsv, forEachLine, writeJson, cleanGloss, goodWiktGloss, uniqLimit, isOffensiveGloss, hasBadTag, LEVELS } from './lib.mjs';
import { join } from 'node:path';

// Estimated CEFR bands by cumulative frequency rank among kept entries (see docs/DATASETS.md)
export const FR_BANDS = [['A1', 500], ['A2', 1000], ['B1', 1600], ['B2', 2200], ['C1', 2700], ['C2', 3000]];
const MAX_FUNCTION_WORDS = 30;
const CG = { NOM: 'noun', VER: 'verb', AUX: 'verb', ADJ: 'adjective', ADV: 'adverb', PRE: 'preposition', CON: 'conjunction', 'ADJ:num': 'numeral', ONO: 'interjection' };
const KPOS = { noun: ['noun'], verb: ['verb'], adjective: ['adj'], adverb: ['adv'], preposition: ['prep'], conjunction: ['conj'], numeral: ['num', 'adj'], interjection: ['intj'], pronoun: ['pron'], determiner: ['det', 'adj', 'article'] };
const FUNCTIONAL = new Set(['pronoun', 'preposition', 'conjunction', 'determiner', 'numeral']);
const H_ASPIRE = new Set('haricot hasard haut hauteur honte hérisson héros hibou hockey homard hurler huit hanche handicap harcèlement hâte havre hall hamac hache haine haïr halte hangar harceler harpe hautain heurter hiérarchie hisser hollandais honteux hurlement housse houx hutte huer hâbler hamster hanter hardi harem hareng harnais hasarder héron hétéroclite hocher hurlant'.split(' '));
const VOWEL = /^[aeiouyàâäéèêëîïôöùûüœæh]/i;
const ETRE_VERBS = new Set('aller arriver partir venir devenir revenir entrer sortir rester tomber naître mourir monter descendre retourner rentrer décéder parvenir apparaître'.split(' '));

const lexPos = (cg) => CG[cg] || (cg.startsWith('PRO') ? 'pronoun' : cg.startsWith('ADJ:') || cg.startsWith('ART') ? 'determiner' : null);

function article(lemma, gender) {
  if (gender === 'm/f') return 'le/la';
  const mute = VOWEL.test(lemma) && !(H_ASPIRE.has(lemma.toLowerCase()));
  if (mute) return "l'";
  return gender === 'f' ? 'la' : 'le';
}
const elide = (pr, w) => (pr === 'je' && VOWEL.test(w) && !H_ASPIRE.has(w) ? "j'" + w : pr + ' ' + w);

function conjugation(forms, lemma) {
  const has = (f, ...t) => t.every((x) => f.tags?.includes(x));
  const noMulti = (f) => !f.tags?.includes('multiword-construction') && f.form && !/\s/.test(f.form);
  const P = [['first-person', 'singular', 'je'], ['second-person', 'singular', 'tu'], ['third-person', 'singular', 'il'], ['first-person', 'plural', 'nous'], ['second-person', 'plural', 'vous'], ['third-person', 'plural', 'ils']];
  const tense = (...tags) => P.map(([a, b, pr]) => {
    const f = forms.find((f) => noMulti(f) && has(f, 'indicative', ...tags, a, b));
    return f ? elide(pr, f.form) : null;
  });
  const fmt = (arr) => (arr.every(Boolean) ? arr.join(', ') : null);
  const out = {};
  const pres = fmt(tense('present')); if (pres) out['présent'] = pres;
  const pp = forms.find((f) => noMulti(f) && has(f, 'participle', 'past') && !f.tags.some((t) => ['feminine', 'plural'].includes(t)));
  if (pp) {
    out['participe passé'] = pp.form;
    const et = ETRE_VERBS.has(lemma);
    const aux = et ? ['suis', 'es', 'est', 'sommes', 'êtes', 'sont'] : ['ai', 'as', 'a', 'avons', 'avez', 'ont'];
    out['passé composé'] = P.map(([, , pr], i) => (i === 0 && !et ? `j'ai ${pp.form}` : `${pr} ${aux[i]} ${pp.form}${et && i >= 3 ? 's' : ''}`)).join(', ');
  }
  const imp = fmt(tense('imperfect')); if (imp) out['imparfait'] = imp;
  const fut = fmt(tense('future')); if (fut) out['futur'] = fut;
  return out;
}

export async function buildFr() {
  const rows = readTsv(join(RAW, 'lexique', 'Lexique383.tsv')).slice(1);
  const lem = new Map(); // key lemma|pos
  for (const r of rows) {
    const [ortho, , lemme, cg, genre, nombre, fLemF, fLemL] = r;
    const pos = lexPos(cg);
    if (!pos || lemme.length < 2 || !/^[a-zàâäçéèêëîïôöùûüÿœæ'-]+$/.test(lemme) || cg === 'ONO' || cg.startsWith('ART')) continue;
    const key = lemme + '|' + pos;
    let e = lem.get(key);
    if (!e) lem.set(key, (e = { lemma: lemme, pos, cgs: new Set(), score: 0, freqFilms: 0, forms: new Set(), rows: [] }));
    e.cgs.add(cg);
    e.score = Math.max(e.score, (parseFloat(fLemF) + parseFloat(fLemL)) / 2 || 0);
    e.freqFilms = Math.max(e.freqFilms, parseFloat(fLemF) || 0);
    e.forms.add(ortho.toLowerCase());
    e.rows.push({ ortho, genre, nombre });
  }
  const cand = [...lem.values()].sort((a, b) => b.score - a.score).slice(0, 14000);
  const want = new Set(cand.map((c) => c.lemma));
  // --- Wiktionary glosses
  const wk = new Map(); // word|kpos -> { glosses, gender, forms, skip }
  await forEachLine(join(RAW, 'kaikki', 'French.jsonl'), (line) => {
    const m = /"word": "([^"]+)"/.exec(line);
    // word key is near the end of line; fall back to parse
    let d;
    try { d = JSON.parse(line); } catch { return; }
    if (!want.has(d.word)) return;
    const senses = d.senses || [];
    if (!senses.length || senses.every((s) => s.form_of || s.alt_of)) return;
    const real = senses.filter((s) => !s.form_of && !s.alt_of);
    const key = d.word + '|' + d.pos;
    let e = wk.get(key);
    if (!e) wk.set(key, (e = { glosses: [], gender: null, forms: [], skip: false, tags: [] }));
    if (real[0] && (real[0].tags || []).some((t) => ['vulgar', 'offensive', 'slur', 'derogatory', 'ethnic-slur'].includes(t))) e.skip = true;
    for (const s of real) {
      if (hasBadTag(s.tags) || hasBadTag(s.raw_tags?.map((t) => t.toLowerCase()))) continue;
      const g = s.glosses?.[s.glosses.length - 1];
      if (!g) continue;
      e.glosses.push(...goodWiktGloss(g));
    }
    const ht = d.head_templates?.find((h) => h.name === 'fr-noun');
    if (!e.gender && ht) {
      const a = ht.args?.['1'] || ht.args?.g;
      if (a === 'm' || a === 'f') e.gender = a;
      else if (a === 'mf' || a === 'm-f' || /^m(\s|-)?f$/.test(a || '')) e.gender = 'm/f';
      else if (/\bm or f|\bmf\b|m, f/.test(ht.expansion || '')) e.gender = 'm/f';
      else if (/ m\b/.test(ht.expansion || '')) e.gender = 'm';
      else if (/ f\b/.test(ht.expansion || '')) e.gender = 'f';
    }
    if (!e.gender && d.pos === 'noun') { const t = senses[0]?.tags || []; if (t.includes('masculine') && t.includes('feminine')) e.gender = 'm/f'; else if (t.includes('feminine')) e.gender = 'f'; else if (t.includes('masculine')) e.gender = 'm'; }
    if (d.forms) e.forms.push(...d.forms);
  });

  // --- assemble
  const kept = [];
  let funcCount = 0;
  for (const c of cand) {
    let e = null;
    for (const kp of KPOS[c.pos] || []) { const x = wk.get(c.lemma + '|' + kp); if (x && !x.skip && x.glosses.length) { e = x; break; } }
    if (!e) continue;
    if (FUNCTIONAL.has(c.pos)) { if (c.lemma.length <= 2 || funcCount >= MAX_FUNCTION_WORDS) continue; funcCount++; }
    kept.push({ c, e });
    if (kept.length >= FR_BANDS.at(-1)[1]) break;
  }
  const out = [];
  const ids = new Set();
  kept.forEach(({ c, e }, i) => {
    const rank = i + 1;
    const level = FR_BANDS.find(([, max]) => rank <= max)[0];
    const lemma = c.lemma;
    const grammar = {};
    if (c.pos === 'noun') {
      let g = e.gender;
      if (!g) { const gs = new Set(c.rows.filter((r) => r.genre).map((r) => r.genre)); g = gs.size > 1 ? 'm/f' : gs.has('f') ? 'f' : gs.has('m') ? 'm' : null; }
      if (g) { grammar.gender = g; grammar.article = article(lemma, g); }
      const pl = e.forms.find((f) => f.tags?.includes('plural') && f.form && !/\s/.test(f.form))?.form
        || c.rows.find((r) => r.nombre === 'p')?.ortho;
      if (pl && pl !== lemma) grammar.plural = pl;
    } else if (c.pos === 'adjective') {
      const get = (...t) => e.forms.find((f) => t.every((x) => f.tags?.includes(x)) && f.form && !/\s/.test(f.form))?.form;
      const fem = get('feminine') ; const mpl = get('masculine', 'plural'); const fpl = get('feminine', 'plural');
      if (fem && fem !== lemma) grammar.feminine = fem;
      if (mpl) grammar.plural = mpl;
      if (fpl) grammar.femininePlural = fpl;
    } else if (c.pos === 'verb') {
      const cj = conjugation(e.forms, lemma);
      if (Object.keys(cj).length) grammar.conjugation = cj;
      grammar.auxiliary = ETRE_VERBS.has(lemma) ? 'être' : 'avoir';
    }
    // extra surface forms from Wiktionary tables (single words only)
    const forms = [...new Set([lemma, ...c.forms])];
    let id = `fr:${lemma}:${c.pos}`;
    for (let k = 2; ids.has(id); k++) id = `fr:${lemma}:${c.pos}:${k}`;
    ids.add(id);
    out.push({
      id, lang: 'fr', lemma, pos: c.pos, level, levelSource: 'estimated', freqRank: rank,
      translations: { en: uniqLimit(e.glosses, 6) },
      grammar, forms, sources: ['lexique', 'wiktionary'],
    });
  });
  return out;
}
if (process.argv[1]?.endsWith('build-fr.mjs')) {
  const o = await buildFr();
  writeJson(join(OUT, 'fr.json'), o);
  console.log('fr', o.length);
}
