// Pure helpers for the vocabulary audit (scripts/vocab/audit.mjs). No I/O.
import { glossIssue } from '../../shared/text.ts';

const INITIALS = ['b','p','m','f','d','t','n','l','g','k','h','j','q','x','zh','ch','sh','r','z','c','s','y','w',''];
const FINALS = ['a','o','e','ai','ei','ao','ou','an','en','ang','eng','ong','er','i','ia','ie','iao','iu','ian','in','iang','ing','iong','u','ua','uo','uai','ui','uan','un','uang','ueng','ü','üe','üan','ün','ê','m','n','ng','io','ng','hm'];
const TONES = { 'ā':'a1','á':'a2','ǎ':'a3','à':'a4','ē':'e1','é':'e2','ě':'e3','è':'e4','ī':'i1','í':'i2','ǐ':'i3','ì':'i4','ō':'o1','ó':'o2','ǒ':'o3','ò':'o4','ū':'u1','ú':'u2','ǔ':'u3','ù':'u4','ǖ':'ü1','ǘ':'ü2','ǚ':'ü3','ǜ':'ü4','ḿ':'m2','ń':'n2','ň':'n3','ǹ':'n4','ế':'ê2','ề':'ê4' };

/** Strip tone marks from one syllable; returns {base, tones:number of marks}. */
function untone(s) {
  let tones = 0;
  const base = [...s.normalize('NFC')].map((c) => { if (TONES[c]) { tones++; return TONES[c][0]; } return c; }).join('');
  return { base, tones };
}
/** Is a single pinyin syllable (tone-marked, neutral, optional trailing r / apostrophe) valid? */
export function isPinyinSyllable(syl) {
  let { base, tones } = untone(syl.toLowerCase().replace(/^'/, ''));
  if (tones > 1) return false;
  base = base.replace(/v/g, 'ü');
  if (/^(r|er)$/.test(base)) return true;
  if (base.length > 2 && base.endsWith('r') && isPinyinSyllable(base.slice(0, -1))) return true; // erhua
  const b = base.replace(/^(j|q|x|y)u/, '$1ü').replace(/^(j|q|x)ü(?=$|an|n|e)/, '$1ü');
  for (const ini of INITIALS) {
    if (!b.startsWith(ini)) continue;
    const fin = b.slice(ini.length);
    if (!fin) continue;
    if (FINALS.includes(fin) || (ini === 'y' || ini === 'w') && FINALS.includes(fin)) return true;
  }
  return /^(ng|hm|hng|n|m|ê)$/.test(base) ? true : false;
}
/** Is a pinyin reading (space/hyphen/apostrophe separated, punctuation allowed) valid? */
export function isValidPinyin(reading) {
  const parts = String(reading ?? '').replace(/u:/g, 'ü').split(/[\s'’\-·,，.。…/]+/).filter(Boolean);
  if (!parts.length) return false;
  return parts.every((p) => {
    // allow pieces glued together without spaces (e.g. "píngguǒ"): greedy split
    return canSplit(p.toLowerCase());
  });
}
function canSplit(w, memo = new Map()) {
  if (!w) return true;
  if (memo.has(w)) return memo.get(w);
  let ok = false;
  for (let i = Math.min(w.length, 7); i >= 1 && !ok; i--) if (isPinyinSyllable(w.slice(0, i)) && canSplit(w.slice(i), memo)) ok = true;
  memo.set(w, ok);
  return ok;
}
/** Japanese reading must be hiragana/katakana (plus prolonged mark, middle dot, space, punctuation). */
export function isKana(reading) {
  return /^[\p{Script=Hiragana}\p{Script=Katakana}ー・\s〜～、。!！?？\-]+$/u.test(String(reading ?? '')) && String(reading).length > 0;
}

const SV_JARGON = /\b(nominativ|genitiv|ackusativ|dativ|plural av|singular av|particip|presens|preteritum|supinum|imperativ)\b/i;
/** Extra English gloss hygiene beyond glossIssue (kept deliberately conservative). */
export function glossProblem(g, pos) {
  const base = glossIssue(g, pos);
  if (base) return base;
  const s = String(g);
  if (/\b(nominative|accusative|genitive|dative) (case|form)\b/i.test(s)) return 'jargon';
  if (/^[^(]*\)\s*$/.test(s) || /^\s*\(/.test(s) && !/\)/.test(s)) return 'unbalanced';
  if (/^\s*[a-z]+(\s[a-z]+){0,3}\s+(or|and)\s+[a-z]+\s+(spoken to|addressed)\)/i.test(s)) return 'fragment';
  if (/\b(spoken to|referring to|speaking to)\)/i.test(s) && !s.includes('(')) return 'fragment';
  return '';
}
/** Swedish gloss hygiene (grammar jargon). */
export function svGlossProblem(g) {
  const s = String(g ?? '').trim();
  if (!s) return 'empty';
  const o = (s.match(/\(/g) || []).length, c = (s.match(/\)/g) || []).length;
  if (o !== c) return 'unbalanced';
  if (SV_JARGON.test(s)) return 'jargon';
  return '';
}

/** Does this noun entry carry gender/article info for its language? */
export function nounHasGender(lang, grammar) {
  const g = grammar || {};
  if (lang === 'sv') return !!(g.enEtt || g.article || g.gender);
  if (lang === 'fr' || lang === 'es' || lang === 'it') return !!(g.gender && g.article);
  return true;
}

/** Sense problems: example indexes out of range, pos conflict with the entry. */
export function senseIssues(entry) {
  const out = [];
  const n = (entry.examples || []).length;
  (entry.senses || []).forEach((s, i) => {
    for (const x of s.examples || []) if (!Number.isInteger(x) || x < 0 || x >= n) { out.push(`sense${i}:example-index-${x}`); break; }
    if (s.pos && entry.pos && s.pos !== entry.pos && !(entry.senses || []).some(() => false)) {
      // different pos is legitimate for merged lemmas; flag only when the entry id's pos is absent from every sense
      if (!(entry.senses || []).some((t) => t.pos === entry.pos)) out.push(`sense${i}:pos-${s.pos}-vs-entry-${entry.pos}`);
    }
  });
  return [...new Set(out)];
}
