// Spanish and Italian (iteration 4). Same structure as build-fr.mjs, with these sources:
//  - FrequencyWords (hermitdave, OpenSubtitles 2018 word counts; content CC BY-SA 4.0): word-form frequency.
//  - Wiktionary via kaikki.org (CC BY-SA 4.0 / GFDL): lemmas, POS, English glosses, gender, plurals, adjective forms,
//    full verb conjugation tables, regional labels. Compact extract made by extract-lang.mjs.
// Lemma frequency = sum of the counts of the lemma's own forms. A form shared by several lemmas (vino: wine / venir) is
// split in proportion to each lemma's evidence from forms nobody else claims; an invariable function word or adverb keeps
// its own headword (como, entre, bajo). Levels are cut by rank and are ESTIMATES (levelSource 'estimated').
import { RAW, OUT, forEachLine, writeJson, goodWiktGloss, uniqLimit, isOffensiveGloss, hasBadTag, readText, cleanGlossList } from './lib.mjs';
import { join } from 'node:path';
import { glossRegex } from './build-sentences.mjs';

export const ROMANCE_BANDS = [['A1', 600], ['A2', 1300], ['B1', 2300], ['B2', 3500], ['C1', 4300], ['C2', 5000]];
const MAX_FUNCTION_WORDS = 30;
const KPOS = { contraction: 'preposition', particle: 'particle', noun: 'noun', verb: 'verb', adj: 'adjective', adv: 'adverb', prep: 'preposition', conj: 'conjunction', pron: 'pronoun', det: 'determiner', article: 'determiner', num: 'numeral', intj: 'interjection' };
const FUNCTIONAL = new Set(['pronoun', 'preposition', 'conjunction', 'determiner', 'numeral']);
const NOT_A_SENSE = /\b(script letter|Greek letter|Hebrew letter|Cyrillic letter|name of the letter|musical note|solfège|solmization)\b|\((note|musical note)\)|\bnote and scale\b/i;
const FUNCTION_LIKE = new Set(['preposition', 'conjunction', 'pronoun', 'determiner', 'adverb', 'particle']);
const MODAL = /^(can|could|may|might|must|shall|should|will|would)\b/i;
const BAD_SENSE_TAGS = ['vulgar', 'offensive', 'slur', 'derogatory', 'ethnic-slur'];
const REGION = /^(Latin-America|Spain|Mexico|Argentina|Rioplatense|Uruguay|Paraguay|Chile|Peru|Bolivia|Ecuador|Colombia|Venezuela|Cuba|Caribbean|Puerto-Rico|Dominican-Republic|Central-America|Costa-Rica|Guatemala|Honduras|Nicaragua|Panama|El-Salvador|Andes|US|Philippines|Equatorial-Guinea|Canary-Islands|Northern-Italy|Southern-Italy|Central-Italy|Tuscany|Rome|Roman|Sicily|Naples|Milan|Venice|Lombardy|Piedmont|Switzerland|Swiss)$/;

// ------------------------------------------------------------------ orthography
/** Italian Wiktionary forms carry pedagogical stress marks (vàdo, andàre). Standard spelling only marks a final stressed
 *  vowel (andò, città) and a short list of monosyllables. */
const IT_MONO = new Set(['è', 'dà', 'dì', 'là', 'lì', 'né', 'sé', 'sì', 'tè', 'ché', 'più', 'può', 'già', 'giù', 'ciò', 'piè', 'scià']);
export function itStd(w) {
  const strip = (c) => c.normalize('NFD').replace(/[\u0300\u0301]/g, '').normalize('NFC');
  const chars = [...w.normalize('NFC')];
  let out = chars.map((c, i) => (i === chars.length - 1 ? c : strip(c))).join('');
  const groups = (out.replace(/^(gi|ci|qu|gu)(?=[aeiouàèéìíòóùú])/, 'x').match(/[aeiouàèéìíòóùú]+/g) || []).length;
  if (/[àèéìíòóùú]$/.test(out) && groups < 2 && !IT_MONO.has(out)) out = strip(out);
  return out;
}
const std = (lang, w) => (lang === 'it' ? itStd(w) : w.normalize('NFC'));
const single = (f) => f && !/[\s()]/.test(f);

// ------------------------------------------------------------------ articles
/** Spanish: stressed initial a-/ha- feminine nouns take el/un in the singular (el agua, el hambre). */
export function esStressedA(lemma, ipa) {
  if (!/^h?[aá]/i.test(lemma)) return false;
  if (/^h?á/i.test(lemma)) return true;
  if (ipa) { const m = /\/\s*(.*?)\s*\//.exec(ipa); if (m) return /^ˈ/.test(m[1].replace(/^[\[\/]/, '')); }
  return false;
}
export function esArticle(lemma, gender, ipa) {
  if (gender === 'm') return { def: 'el', indef: 'un', defPlural: 'los' };
  if (gender === 'f') return esStressedA(lemma, ipa) ? { def: 'el', indef: 'un', defPlural: 'las' } : { def: 'la', indef: 'una', defPlural: 'las' };
  if (gender === 'mf') return { def: 'el/la', indef: 'un/una', defPlural: 'los/las' };
  return null;
}
export function itArticle(lemma, gender) {
  const w = lemma.toLowerCase();
  const vowel = /^[aeiouàèéìòù]/.test(w) || /^h[aeiou]/.test(w);
  const special = /^(s[^aeiouàèéìòù]|z|gn|ps|pn|x|y|i[aeiou])/.test(w);
  const m = vowel ? { def: "l'", indef: 'un', defPlural: 'gli' } : special ? { def: 'lo', indef: 'uno', defPlural: 'gli' } : { def: 'il', indef: 'un', defPlural: 'i' };
  const f = vowel ? { def: "l'", indef: "un'", defPlural: 'le' } : { def: 'la', indef: 'una', defPlural: 'le' };
  if (gender === 'm') return m;
  if (gender === 'f') return f;
  if (gender === 'mf') return { def: m.def === f.def ? m.def : `${m.def}/${f.def}`, indef: `${m.indef}/${f.indef}`, defPlural: `${m.defPlural}/${f.defPlural}` };
  return null;
}

function genderOf(d) {
  const ht = d.head.find((h) => /-noun$/.test(h.name));
  const a = ht?.args?.['1'] || ht?.args?.g || '';
  if (/^(m|m-p)$/.test(a)) return 'm';
  if (/^(f|f-p)$/.test(a)) return 'f';
  if (/^(mf|mfbysense|m-f|mfequiv|gneut)$/.test(a) || /^m[,/ ]f$/.test(a)) return 'mf';
  const exp = ht?.expansion || '';
  if (/\bm or f\b|\bm, f\b|\bmf\b|by sense/.test(exp)) return 'mf';
  const t = new Set(d.senses.flatMap((s) => s.tags || []));
  if (t.has('masculine') && t.has('feminine')) return 'mf';
  if (t.has('feminine')) return 'f';
  if (t.has('masculine')) return 'm';
  if (/ m\b/.test(exp)) return 'm';
  if (/ f\b/.test(exp)) return 'f';
  return null;
}

// ------------------------------------------------------------------ verbs
const PERSONS = [['first-person', 'singular'], ['second-person', 'singular'], ['third-person', 'singular'], ['first-person', 'plural'], ['second-person', 'plural'], ['third-person', 'plural']];
const EXCLUDE_VERB_TAGS = new Set(['vos-form', 'archaic', 'formal', 'combined-form', 'imperative', 'subjunctive', 'conditional', 'negative', 'obsolete', 'dated', 'literary', 'poetic', 'rare', 'nonstandard', 'dialectal', 'colloquial', 'regional', 'Tuscany', 'alternative']);
function tense(lang, forms, ...want) {
  const out = PERSONS.map(([p, n]) => {
    const f = forms.find((x) => single(x.form) && want.every((t) => x.tags.includes(t)) && x.tags.includes(p) && x.tags.includes(n) && !x.tags.some((t) => EXCLUDE_VERB_TAGS.has(t)) && (lang !== 'it' || want.includes('historic') || !x.tags.includes('historic')));
    return f ? std(lang, f.form) : null;
  });
  return out.every(Boolean) ? out : null;
}
const unacc = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC');
/** Spelling-only changes are not irregularities (busqué, llegué, empecé, cojo, leyó; cerchi, mangerò, studi). */
function ortho(lang, s) {
  let x = unacc(s.toLowerCase());
  if (lang === 'es') x = x.replace(/qu(?=[ei])/g, 'c').replace(/gu(?=[ei])/g, 'g').replace(/c(?=[ei])/g, 'z').replace(/j(?=[oa])/g, 'g').replace(/z(?=[oa])/g, 'z').replace(/([aeo])y([oe])/g, '$1i$2').replace(/gü/g, 'gu');
  if (lang === 'it') x = x.replace(/ch(?=[ei])/g, 'c').replace(/gh(?=[ei])/g, 'g').replace(/([cg])i(?=[eo])/g, '$1').replace(/ii/g, 'i').replace(/([cg])i(?=a)/g, '$1');
  return x;
}
function regularParadigm(lang, inf) {
  const R = (stem, ends) => ends.map((e) => stem + e);
  if (lang === 'es') {
    const m = /^(.*)(ar|er|ir)(se)?$/.exec(inf); if (!m) return null;
    const [, st, cl] = m; const base = st + cl;
    const pres = { ar: ['o', 'as', 'a', 'amos', 'áis', 'an'], er: ['o', 'es', 'e', 'emos', 'éis', 'en'], ir: ['o', 'es', 'e', 'imos', 'ís', 'en'] }[cl];
    const pret = cl === 'ar' ? ['é', 'aste', 'ó', 'amos', 'asteis', 'aron'] : ['í', 'iste', 'ió', 'imos', 'isteis', 'ieron'];
    const impf = cl === 'ar' ? ['aba', 'abas', 'aba', 'ábamos', 'abais', 'aban'] : ['ía', 'ías', 'ía', 'íamos', 'íais', 'ían'];
    return { present: [R(st, pres)], preterite: [R(st, pret)], imperfect: [R(st, impf)], future: [R(base, ['é', 'ás', 'á', 'emos', 'éis', 'án'])], participle: [[st + (cl === 'ar' ? 'ado' : 'ido')]] };
  }
  const m = /^(.*)(are|ere|ire)$/.exec(inf.replace(/rsi$/, 're')); if (!m) return null;
  const [, st, cl] = m;
  const pres = { are: [['o', 'i', 'a', 'iamo', 'ate', 'ano']], ere: [['o', 'i', 'e', 'iamo', 'ete', 'ono']], ire: [['o', 'i', 'e', 'iamo', 'ite', 'ono'], ['isco', 'isci', 'isce', 'iamo', 'ite', 'iscono']] }[cl];
  const v = cl[0];
  const fut = (cl === 'ire' ? 'ir' : 'er');
  return {
    present: pres.map((e) => R(st, e)),
    imperfect: [R(st, ['vo', 'vi', 'va', 'vamo', 'vate', 'vano'].map((e) => v + e))],
    future: [R(st + fut, ['ò', 'ai', 'à', 'emo', 'ete', 'anno'])],
    participle: [[st + { are: 'ato', ere: 'uto', ire: 'ito' }[cl]]],
  };
}
/** true when any of the checked tenses/participle differs from the regular pattern (beyond spelling-only changes). */
export function isIrregular(lang, inf, t) {
  const reg = regularParadigm(lang, inf);
  if (!reg) return undefined;
  let checked = 0;
  for (const [k, alts] of Object.entries(reg)) {
    const real = k === 'participle' ? (t.participle ? [t.participle] : null) : t.tenses[k];
    if (!real) continue;
    checked++;
    const ok = alts.some((alt) => alt.length === real.length && alt.every((f, i) => ortho(lang, f) === ortho(lang, real[i])));
    if (!ok) return true;
  }
  return checked ? false : undefined;
}

function verbGrammar(lang, lemma, d) {
  const forms = d.forms;
  const tenses = {};
  const present = tense(lang, forms, 'indicative', 'present'); if (present) tenses.present = present;
  let participle = forms.find((f) => single(f.form) && f.tags.includes('participle') && f.tags.includes('past') && !f.tags.some((t) => ['feminine', 'plural', 'archaic'].includes(t)))?.form;
  if (participle) participle = std(lang, participle);
  const gerund = forms.find((f) => single(f.form) && f.tags.includes('gerund'))?.form;
  let auxiliary;
  if (lang === 'es') {
    const pret = tense(lang, forms, 'indicative', 'preterite'); if (pret) tenses.preterite = pret;
  } else {
    const auxForms = forms.filter((f) => f.tags.includes('auxiliary')).map((f) => itStd(f.form));
    const exp = d.head.find((h) => h.name === 'it-verb')?.expansion || '';
    const fromExp = /auxiliary ([^)]+)\)?$/.exec(exp)?.[1] || '';
    const set = new Set([...auxForms, ...['avere', 'essere'].filter((a) => itStd(fromExp).includes(a))].filter((a) => a === 'avere' || a === 'essere'));
    if (/rsi$/.test(lemma)) { set.clear(); set.add('essere'); }
    auxiliary = set.has('avere') && set.has('essere') ? 'avere/essere' : set.has('essere') ? 'essere' : set.has('avere') ? 'avere' : undefined;
    if (participle && auxiliary) {
      const ess = auxiliary === 'essere';
      const aux = ess ? ['sono', 'sei', 'è', 'siamo', 'siete', 'sono'] : ['ho', 'hai', 'ha', 'abbiamo', 'avete', 'hanno'];
      const pl = participle.replace(/o$/, 'i');
      tenses.perfect = aux.map((a, i) => `${a} ${ess && i >= 3 ? pl : participle}`);
    }
  }
  const imperfect = tense(lang, forms, 'indicative', 'imperfect'); if (imperfect) tenses.imperfect = imperfect;
  const future = tense(lang, forms, 'indicative', 'future'); if (future) tenses.future = future;
  const reflexiveLemma = lang === 'es' ? /(ar|er|ir)se$/.test(lemma) : /rsi$/.test(lemma);
  const reflexive = reflexiveLemma || (d.real[0]?.tags || []).includes('reflexive');
  const verb = { reflexive };
  if (auxiliary) verb.auxiliary = auxiliary;
  const irr = isIrregular(lang, lemma, { tenses, participle });
  if (irr !== undefined) verb.irregular = irr;
  if (Object.keys(tenses).length) verb.tenses = tenses;
  if (participle) verb.participle = participle;
  if (gerund) verb.gerund = std(lang, gerund);
  return verb;
}

function adjGrammar(lang, lemma, d) {
  const ok = (f) => single(f.form) && !/[’']$/.test(f.form) && !f.tags.some((t) => ['superlative', 'comparative', 'apocopic', 'alternative', 'archaic', 'diminutive', 'augmentative', 'adverb'].includes(t));
  const forms = d.forms.filter(ok);
  const exp = d.head.find((h) => /-adj$/.test(h.name))?.expansion || '';
  const invG = /\bm or f\b|\bm and f\b|invariable/.test(exp) || (d.senses[0]?.tags || []).includes('feminine') && (d.senses[0]?.tags || []).includes('masculine');
  const get = (inc, exc = []) => forms.find((f) => inc.every((t) => f.tags.includes(t)) && !exc.some((t) => f.tags.includes(t)))?.form;
  const fs = invG ? lemma : get(['feminine', 'singular']) || get(['feminine'], ['plural']);
  const mp = get(['masculine', 'plural']) || get(['plural'], ['feminine']) || get(['plural']);
  const fp = get(['feminine', 'plural']) || (invG ? get(['plural']) : undefined);
  if (fs && mp && fp) return { ms: lemma, fs: std(lang, fs), mp: std(lang, mp), fp: std(lang, fp) };
  if (/invariable/.test(exp)) return { ms: lemma, fs: lemma, mp: lemma, fp: lemma };
  return null;
}

// ------------------------------------------------------------------ main
function loadFreq(lang) {
  const m = new Map();
  for (const l of readText(join(RAW, 'freq', `${lang}_50k.txt`)).split('\n')) { const [w, c] = l.split(' '); if (w && c) m.set(w.normalize('NFC'), +c); }
  return m;
}
function englishVerbSet() {
  const s = new Set();
  for (const l of readText(join(RAW, 'kaikki', 'en-trans.jsonl')).split('\n')) { const m = /^\{"w":"([a-z]+)","p":"verb"/.exec(l); if (m) s.add(m[1]); }
  return s;
}

function rawGlosses(ds) {
  const out = [];
  for (const d of ds) for (const sn of d.real) out.push(...((goodWiktGloss(sn.glosses[sn.glosses.length - 1].split(/\.\s+(?=\S)/).pop()) || [])));
  return out;
}
function uniqueGlossRegexes(ds) { return [...new Set(rawGlosses(ds))].map(glossRegex).filter(Boolean); }
/** f -> smoothed share of Tatoeba sentences (with the token f) whose English translation contains a gloss of headword f. */
export async function tatoebaShares(lang, contested) {
  const code = lang === 'es' ? 'spa' : 'ita';
  const T = (x) => join(RAW, 'tatoeba', x);
  const hits = new Map(); // f -> [sentence ids]
  await forEachLine(T(`${code}_sentences.tsv`), (l) => {
    const p = l.split('\t'); if (p.length < 3) return;
    for (const m of p[2].toLowerCase().matchAll(/\p{L}+/gu)) {
      const t = std(lang, m[0]);
      if (!contested.has(t)) continue;
      let a = hits.get(t); if (!a) hits.set(t, (a = []));
      if (a.length < 60 && a.at(-1) !== p[0]) a.push(Buffer.from(p[0]).toString());
    }
  });
  const dbg = (x) => process.env.VOCAB_DEBUG && console.error(x, Math.round(process.memoryUsage().heapUsed / 1e6) + 'MB');
  dbg('scan ' + hits.size);
  const need = new Set([...hits.values()].flat());
  const toEng = new Map();
  await forEachLine(T(`${code}-eng_links.tsv`), (l) => { const [a, b] = l.split('\t'); if (need.has(a)) { let x = toEng.get(a); if (!x) toEng.set(a, (x = [])); x.push(Buffer.from(b).toString()); } });
  dbg('links ' + toEng.size);
  const engNeed = new Set([...toEng.values()].flat());
  const eng = new Map();
  await forEachLine(T('eng_sentences.tsv'), (l) => { const a = l.indexOf('\t'); const id = l.slice(0, a); if (engNeed.has(id)) eng.set(id, Buffer.from(l.slice(l.indexOf('\t', a + 1) + 1)).toString()); });
  dbg('eng ' + eng.size);
  const out = new Map();
  for (const [f, ids] of hits) {
    const res = contested.get(f);
    let n = 0, h = 0;
    for (const id of ids) {
      const tr = (toEng.get(id) || []).map((x) => eng.get(x)).filter(Boolean);
      if (!tr.length) continue;
      n++;
      if (tr.some((t) => res.some((r) => r.test(t)))) h++;
    }
    if (n >= 5) out.set(f, (h + 0.5) / (n + 1));
  }
  return out;
}

export async function buildRomance(lang, englishVerbs) {
  const name = lang === 'es' ? 'Spanish' : 'Italian';
  const freq = loadFreq(lang);
  const enVerbs = englishVerbs ?? englishVerbSet();
  // --- read lemma entries (skip pure form-of / alt-of entries, keep them as evidence that a word is a form)
  const byWord = new Map();
  const mem = (x) => process.env.VOCAB_DEBUG && console.error(x, Math.round(process.memoryUsage().heapUsed / 1e6) + 'MB');
  const tagCache = new Map();
  const formOfWords = new Set(); // words that are also pure inflections/contractions of something (sulla = su + la)
  await forEachLine(join(RAW, 'kaikki', `${name}.lemmas.jsonl`), (line) => {
    let d; try { d = JSON.parse(line); } catch { return; }
    const pos = KPOS[d.pos];
    if (!pos || !/^[\p{Ll}]+$/u.test(d.word) || d.word.length < 2 || (pos === 'noun' && d.word.length <= 2)) return; // 2-letter nouns: letters / solfège notes
    const real = d.senses.filter((s) => !s.form_of && !s.alt_of && s.glosses?.length && !NOT_A_SENSE.test(s.glosses.join(' ')) && !/^(plural|feminine|masculine|apocopic|superlative|diminutive|augmentative|alternative|obsolete|archaic|eye dialect|misspelling)\b.*\bof\b/i.test(s.glosses[0]));
    if (!real.length) { if (d.senses.some((x) => x.form_of || x.alt_of || /\bof\b/.test(x.glosses?.[0] || ''))) formOfWords.add(std(lang, d.word)); return; }
    d.word = std(lang, d.word);
    // memory: share identical tag arrays (verb tables repeat the same ~100 tag sets 50k times)
    d.forms = d.forms.map((f) => { const k = f.tags.join(','); let t = tagCache.get(k); if (!t) tagCache.set(k, (t = f.tags)); return { form: f.form, tags: t }; });
    let a = byWord.get(d.word); if (!a) byWord.set(d.word, (a = []));
    a.push({ ...d, pos, real });
  });
  mem('loaded');
  // --- reflexive pages (levantarse / alzarsi) whose base verb is also a lemma are folded into the base verb
  for (const w of [...byWord.keys()]) {
    const base = lang === 'es' ? (/(ar|er|ir)se$/.test(w) ? w.slice(0, -2) : null) : (/rsi$/.test(w) ? w.slice(0, -2) + 'e' : null);
    if (base && byWord.get(base)?.some((d) => d.pos === 'verb')) byWord.delete(w);
  }
  // --- form ownership
  const formsOf = new Map(); // word -> Set(forms)
  for (const [w, ds] of byWord) {
    const s = new Set([w]);
    for (const d of ds) for (const f of d.forms) if (single(f.form) && !f.tags.some((t) => ['auxiliary', 'canonical', 'Tuscany', 'archaic', 'obsolete', 'misspelling', 'pronunciation-spelling', 'error-unrecognized-form', 'combined-form'].includes(t))) s.add(std(lang, f.form).toLowerCase());
    formsOf.set(w, s);
  }
  const claim = new Map(); // form -> [words]
  for (const [w, s] of formsOf) for (const f of s) { let a = claim.get(f); if (!a) claim.set(f, (a = [])); a.push(w); }
  const evidence = new Map();
  for (const [w, s] of formsOf) {
    const own = [...s].filter((f) => claim.get(f).length === 1 && freq.has(f));
    evidence.set(w, own.length ? own.reduce((n, f) => n + freq.get(f), 0) / own.length : 0);
  }
  // primary word class: an infinitive is a verb; otherwise the class with the most senses (page order breaks ties;
  // interjection pages only win when nothing else exists)
  const primaryPos = (w) => {
    const ds = byWord.get(w);
    if (/(ar|er|ir|are|ere|ire|rre)$/.test(w) && ds.some((d) => d.pos === 'verb')) return 'verb';
    let best = ds[0], bs = -1;
    for (const d of ds) { const sc = d.real.length - (d.pos === 'interjection' ? 1.5 : 0) + (FUNCTION_LIKE.has(d.pos) ? (d.pos === 'adverb' ? 0.5 : 2) : 0); if (sc > bs) { bs = sc; best = d; } }
    return best.pos;
  };
  // Shared forms. A form claimed by several lemmas (vino: noun "wine" / venir "came") is split by evidence from Tatoeba:
  // the share of the headword spelled like the form (vino) = the fraction of Tatoeba sentences containing the token whose
  // English translation contains one of that headword's glosses (smoothed). Other claimants split the rest in proportion to
  // their unshared-form evidence. Without enough sentences (< 5) the headword keeps what the others' typical counts leave.
  mem('claims');
  const contested = new Map();
  for (const [f, owners] of claim) if (owners.includes(f) && (owners.length > 1 || formOfWords.has(f)) && freq.get(f)) contested.set(f, uniqueGlossRegexes(byWord.get(f)));
  mem('contested ' + contested.size);
  const tat = await tatoebaShares(lang, contested);
  mem('tatoeba');
  const score = new Map(), ownShare = new Map();
  const add = (w, x) => score.set(w, (score.get(w) || 0) + x);
  for (const [f, owners] of claim) {
    const c = freq.get(f); if (!c) continue;
    if (owners.length === 1) {
      const sh = owners[0] === f && formOfWords.has(f) ? tat.get(f) ?? 1 : 1;
      add(owners[0], c * sh); if (owners[0] === f) ownShare.set(f, sh); continue;
    }
    const head = owners.find((o) => o === f);
    if (head) {
      const others = owners.filter((o) => o !== head);
      let share = tat.get(f);
      if (share === undefined) {
        const demand = others.reduce((n, o) => n + evidence.get(o), 0);
        share = demand > c ? 0 : (c - demand) / c;
      }
      add(head, c * share);
      const tot = others.reduce((n, o) => n + evidence.get(o) + 1, 0);
      // a claimant never takes more than twice its typical form count (coser does not inherit cosa's frequency)
      for (const o of others) add(o, Math.min((c * (1 - share) * (evidence.get(o) + 1)) / tot, 2 * evidence.get(o)));
      ownShare.set(head, share);
    } else {
      const tot = owners.reduce((n, o) => n + evidence.get(o) + 1, 0);
      for (const o of owners) add(o, (c * (evidence.get(o) + 1)) / tot);
    }
  }
  const verbForm = new Set();
  for (const [w, ds] of byWord) if (ds.some((d) => d.pos === 'verb')) for (const f of formsOf.get(w)) if (f !== w) verbForm.add(f);
  // --- candidates in frequency order
  const cand = [...byWord.keys()].filter((w) => score.get(w) > 0).sort((a, b) => score.get(b) - score.get(a) || a.localeCompare(b));
  const out = [];
  let funcCount = 0;
  for (const w of cand) {
    if (out.length >= ROMANCE_BANDS.at(-1)[1]) break;
    const ds = byWord.get(w);
    const pos = primaryPos(w);
    const main = ds.find((d) => d.pos === pos);
    // a verb form with its own phrase page (vamos "let's go", puede "maybe", sé "yes") is not a separate entry
    if (!['noun', 'adjective', 'verb'].includes(pos) && verbForm.has(w) && (pos === 'interjection' || (ownShare.get(w) ?? 1) < 0.5)) continue;
    if ((main.real[0]?.tags || []).some((t) => BAD_SENSE_TAGS.includes(t))) continue;
    // glosses per POS (senses split by word class)
    const sensesByPos = new Map();
    const regional = new Set();
    let mainRegion = null;
    for (const d of ds) {
      const gl = [];
      for (const s of d.real) {
        const tags = [...(s.tags || []), ...(s.raw_tags || []).map((t) => t.replace(/ /g, '-'))];
        if (hasBadTag(tags.map((t) => t.toLowerCase())) && !tags.some((t) => REGION.test(t))) continue;
        if (tags.some((t) => BAD_SENSE_TAGS.includes(t))) continue;
        const g = s.glosses[s.glosses.length - 1].split(/\.\s+(?=\S)/).pop();
        const parts = (goodWiktGloss(g) || []).filter((x) => !isOffensiveGloss(x));
        gl.push(...parts);
        const reg = tags.filter((t) => REGION.test(t));
        if (d === main && s === d.real[0] && reg.length) mainRegion = reg.join(', ');
        for (const syn of s.synonyms || []) {
          const st = [...(syn.tags || []), ...(syn.raw_tags || []).map((t) => t.replace(/ /g, '-'))];
          if (syn.word && /^[\p{Ll}]+$/u.test(syn.word) && st.some((t) => REGION.test(t))) regional.add(`${std(lang, syn.word)}|${st.filter((t) => REGION.test(t)).join(', ')}`);
        }
      }
      let list = uniqLimit(cleanGlossList(gl, d.pos, enVerbs), 6);
      if (d.pos === 'verb') list = [...new Set(list.map((g) => (/^to /i.test(g) ? 'to ' + g.slice(3) : MODAL.test(g) ? g : 'to ' + g)))];
      if (list.length) sensesByPos.set(d.pos, [...new Set([...(sensesByPos.get(d.pos) || []), ...list])].slice(0, 6));
    }
    const en = sensesByPos.get(pos);
    if (!en?.length) continue;
    if (FUNCTIONAL.has(pos)) { if (w.length <= 2 || funcCount >= MAX_FUNCTION_WORDS) continue; funcCount++; }
    const grammar = {};
    if (pos === 'noun') {
      const g = genderOf(main);
      if (g) { grammar.gender = g; const a = lang === 'es' ? esArticle(w, g, main.ipa) : itArticle(w, g); if (a) grammar.article = a; }
      const pl = main.forms.find((f) => single(f.form) && f.tags.includes('plural') && !f.tags.some((t) => ['archaic', 'alternative', 'rare', 'diminutive'].includes(t)))?.form;
      if (pl) grammar.plural = std(lang, pl);
    } else if (pos === 'adjective') {
      const a = adjGrammar(lang, w, main); if (a) grammar.adj = a;
    } else if (pos === 'verb') {
      grammar.verb = verbGrammar(lang, w, main);
    }
    const forms = [...new Set([w, ...[...formsOf.get(w)].filter((f) => f !== w)])];
    const rank = out.length + 1;
    const level = ROMANCE_BANDS.find(([, max]) => rank <= max)[0];
    const e = {
      id: `${lang}:${w}:${pos}`, lang, lemma: w, pos, level, levelSource: 'estimated', freqRank: rank,
      translations: { en }, grammar, forms, sources: ['freqwords', 'wiktionary'],
    };
    if (sensesByPos.size > 1) e.senses = [...sensesByPos].map(([p, gl]) => ({ pos: p, en: gl.slice(0, 4) }));
    if (mainRegion) e.region = mainRegion;
    const alts = [...regional].map((x) => { const [word, region] = x.split('|'); return { word, region }; }).filter((x) => x.word !== w).slice(0, 4);
    if (alts.length) e.regional = alts;
    out.push(e);
  }
  return out;
}

if (process.argv[1]?.endsWith('build-romance.mjs')) {
  for (const l of process.argv.slice(2).length ? process.argv.slice(2) : ['es', 'it']) {
    const o = await buildRomance(l);
    writeJson(join(OUT, `${l}.json`), o);
    console.log(l, o.length);
  }
}
