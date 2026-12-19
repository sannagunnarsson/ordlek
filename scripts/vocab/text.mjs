// Pure text helpers for the vocabulary pipeline (no I/O): content filter, tokenisation, dictionary segmentation,
// pinyin conversion and furigana parsing. Kept dependency-free so unit tests can import them directly.

// ---------- content filter (sentence text and every translation) ----------
// Example sentences are shown to beginners: no violence, death, crime, sex, drugs, politics or profanity.
const W = (words) => new RegExp(`(^|[^\\p{L}])(${words.join('|')})(?=$|[^\\p{L}])`, 'iu');
const EN_BAD = W([
  'kill(s|ed|er|ers|ing)?', 'murder(s|ed|er|ers|ing)?', 'suicid(e|es|al)', 'di(e|es|ed)', 'dying', 'dead', 'death(s)?', 'corpse(s)?',
  'war(s)?', 'warfare', 'gun(s)?', 'shoot(s|ing)?', 'shot', 'bomb(s|ed|ing)?', 'weapon(s)?', 'rifle(s)?', 'pistol(s)?', 'blood(y)?', 'bleed(ing)?',
  'crime(s)?', 'criminal(s)?', 'prison(s|er|ers)?', 'jail(ed)?', 'arrest(s|ed)?', 'steal(s|ing)?', 'stole(n)?', 'thie(f|ves)', 'rob(s|bed|ber|bery)?',
  'revenge', 'aveng(e|ed)', 'violen(t|ce)', 'attack(s|ed)?', 'torture(d)?', 'abuse(d)?', 'slave(s|ry)?', 'terror(ist|ists|ism)?', 'hostage(s)?', 'execut(ed|ion)',
  'sex(y|ual|ually)?', 'naked', 'nude', 'porn(o|ography)?', 'rape(d)?', 'prostitut(e|es|ion)', 'erotic', 'condom(s)?', 'orgasm', 'virgin',
  'drug(s)?', 'cocaine', 'heroin', 'marijuana', 'cannabis', 'overdose', 'drunk(en)?',
  'politic(s|al|ian|ians)?', 'election(s)?', 'government(s)?', 'president(s)?', 'communis(t|m)', 'democra(cy|tic)', 'dictator', 'nazi(s)?', 'hitler', 'army', 'soldier(s)?', 'military',
  'fuck\\w*', 'shit\\w*', 'damn(ed)?', 'hell', 'bitch\\w*', 'bastard(s)?', 'ass(hole)?', 'cunt', 'whore', 'slut', 'dick', 'cock', 'pussy', 'piss(ed)?', 'idiot(s)?', 'stupid', 'moron', 'retard(ed)?',
  'cancer', 'funeral', 'grave', 'coffin', 'hang(ed) (him|her)self',
]);
const FR_BAD = W([
  'tu(er|é|ée|és|ées|e|es|ent|ait)', 'meurtr(e|es|ier)', 'assassin\\w*', 'suicide', 'mort(e|s|es)?', 'mour(ir|ra|rait|ut)', 'meur(s|t|ent)', 'guerre(s)?', 'fusil(s)?', 'pistolet(s)?',
  'arme(s)?', 'bombe(s)?', 'sang', 'crime(s)?', 'criminel\\w*', 'prison\\w*', 'drogue\\w*', 'sexe', 'sexuel\\w*', 'politique\\w*', 'gouvernement\\w*', 'élection(s)?',
  'président\\w*', 'merde', 'putain', 'connard\\w*', 'salaud\\w*', 'con(ne|nes|s)?', 'viol(é|ée|er)?', 'vengeance', 'cadavre(s)?', 'cocaïne', 'ivre', 'nazi\\w*', 'terroris\\w*', 'enfer', 'soldat(s)?', 'armée',
]);
const SV_BAD = W([
  'döda(de|r|t)?', 'dödad', 'mord(et|en)?', 'mörd\\w*', 'självmord\\w*', 'död(a|en|et)?', 'dö', 'dör', 'dog', 'krig(et)?', 'vapen', 'pistol\\w*', 'gevär', 'bomb(en|er)?', 'blod',
  'brott(et|sling\\w*)?', 'fängelse\\w*', 'drog(er|erna)?', 'knark\\w*', 'sex', 'naken', 'nakna', 'politik\\w*', 'regering\\w*', 'president\\w*', 'jävl\\w*', 'jävel', 'fan', 'helvete\\w*',
  'skit\\w*', 'fitta', 'kuk', 'hora', 'våldtä\\w*', 'hämnd\\w*', 'tjuv(ar|en)?', 'stjäl\\w*', 'stal', 'skjut\\w*', 'sköt', 'berusad', 'soldat\\w*', 'armé(n)?', 'idiot\\w*', 'dum i huvudet',
]);
const ZH_BAD = /杀|死|凶手|报复|复仇|枪|炸|战争|打仗|血|尸|犯罪|罪犯|罪|监狱|坐牢|毒品|吸毒|贩毒|性交|做爱|色情|强奸|妓|自杀|谋杀|政治|政府|共产|党|选举|总统|军队|士兵|武器|恐怖|屎|操你|他妈|妈的|婊|傻逼|鸡巴|偷|抢|绑架|暴力|打架|葬|癌|笨蛋|白痴|混蛋|地狱/;
const JA_BAD = /殺|死|戦争|銃|爆弾|爆発|血|犯罪|犯人|刑務所|麻薬|薬物|自殺|政治|政府|選挙|大統領|軍|武器|テロ|セックス|強姦|レイプ|売春|泥棒|盗|暴力|遺体|葬|クソ|ちくしょう|畜生|バカ|馬鹿|復讐|犯|罪|撃|癌|地獄/;
const ES_BAD = W([
  'mat(ar|ó|a|an|é|aron|ado|ada)', 'asesin\\w*', 'suicidio', 'muert(e|o|a|os|as)', 'morir', 'muer(e|o|en)', 'muri(ó|eron)', 'guerra(s)?', 'pistola(s)?', 'arma(s)?', 'bomba(s)?',
  'sangre', 'crimen(es)?', 'criminal(es)?', 'cárcel', 'prisión', 'droga(s)?', 'sexo', 'sexual\\w*', 'polític\\w*', 'gobierno(s)?', 'elecci(ón|ones)', 'presidente(s)?',
  'mierda', 'puta\\w*', 'joder', 'coño', 'cabr(ón|ones)', 'gilipollas', 'viol(ar|ó|ación)', 'venganza', 'cadáver(es)?', 'cocaína', 'borrach\\w*', 'nazi\\w*', 'terroris\\w*', 'infierno', 'soldado(s)?', 'ejército', 'idiota(s)?', 'estúpid\\w*',
]);
const IT_BAD = W([
  'uccid\\w*', 'ucci(so|sa|si|se)', 'ammazz\\w*', 'assassin\\w*', 'suicidio', 'mort(e|o|a|i)', 'morire', 'muor\\w*', 'morì', 'guerra', 'guerre', 'pistol(a|e)', 'arm(a|i)', 'bomb(a|e)',
  'sangue', 'crimin\\w*', 'prigione', 'carcere', 'drog(a|he)', 'sesso', 'sessual\\w*', 'politic\\w*', 'governo', 'elezion(e|i)', 'president(e|i)',
  'merda', 'cazz\\w*', 'stronz\\w*', 'vaffanculo', 'puttan\\w*', 'stupr\\w*', 'vendetta', 'cadavere', 'cocaina', 'ubriac\\w*', 'nazist\\w*', 'terroris\\w*', 'inferno', 'soldat(o|i)', 'esercito', 'idiot(a|i)', 'stupid\\w*',
]);
const LANG_BAD = { en: EN_BAD, fr: FR_BAD, sv: SV_BAD, zh: ZH_BAD, ja: JA_BAD, es: ES_BAD, it: IT_BAD };
/** true when the text should never be shown as a learner example (lang = language of THIS string). */
export function isBlocked(text, lang) {
  const re = LANG_BAD[lang];
  return !!(re && re.test(String(text)));
}

// ---------- tokenisation ----------
const PUNCT = /^[\s\p{P}\p{S}\d０-９]+$/u;
export const isPunct = (t) => PUNCT.test(t);
/** fr/sv word tokens with their original casing and offsets. Elided forms (l', j', qu') become their own token. */
export function wordTokens(text) {
  const out = [];
  for (const m of String(text).matchAll(/[\p{L}]+(?:-[\p{L}]+)*/gu)) out.push({ t: m[0], i: m.index });
  return out;
}

/**
 * Dictionary segmentation for zh/ja: forward and backward maximum matching over `dict` (Set of words);
 * picks the result with fewer tokens, then fewer single-character tokens, then backward (usually better for Chinese).
 * Characters not covered by the dictionary become single-character tokens; runs of punctuation/latin/digits stay together.
 */
export function segment(text, dict, maxLen = 8) {
  const s = [...String(text)];
  const isWordChar = (c) => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々〆ヶ]/u.test(c);
  // split into runs: CJK runs are segmented, other runs (latin, digits, punctuation) kept as single tokens
  const runs = []; let cur = [], curCjk = null;
  for (const c of s) {
    const cj = isWordChar(c);
    if (curCjk === null || cj === curCjk) cur.push(c); else { runs.push({ cjk: curCjk, ch: cur }); cur = [c]; }
    curCjk = cj;
  }
  if (cur.length) runs.push({ cjk: curCjk, ch: cur });
  const out = [];
  for (const r of runs) {
    if (!r.cjk) {
      // keep each punctuation mark separate, latin/digit words together
      for (const m of r.ch.join('').matchAll(/[\p{L}\p{N}]+|\S/gu)) out.push(m[0]);
      continue;
    }
    const ch = r.ch;
    const fwd = []; for (let i = 0; i < ch.length;) { let l = Math.min(maxLen, ch.length - i); for (; l > 1; l--) if (dict.has(ch.slice(i, i + l).join(''))) break; fwd.push(ch.slice(i, i + l).join('')); i += l; }
    const bwd = []; for (let j = ch.length; j > 0;) { let l = Math.min(maxLen, j); for (; l > 1; l--) if (dict.has(ch.slice(j - l, j).join(''))) break; bwd.unshift(ch.slice(j - l, j).join('')); j -= l; }
    const singles = (a) => a.filter((x) => [...x].length === 1).length;
    const pick = fwd.length < bwd.length ? fwd : bwd.length < fwd.length ? bwd : singles(fwd) < singles(bwd) ? fwd : bwd;
    out.push(...pick);
  }
  return out;
}

// ---------- pinyin ----------
const MARKS = { a: 'āáǎàa', e: 'ēéěèe', i: 'īíǐìi', o: 'ōóǒòo', u: 'ūúǔùu', ü: 'ǖǘǚǜü' };
/** One numbered syllable ("lv4", "hao3", "le5", "nu:3") -> tone-marked ("lǜ", "hǎo", "le", "nǚ"). */
export function markSyllable(syl) {
  const m = /^([a-zA-ZüÜ:]+?)([1-5])$/.exec(syl);
  if (!m) return syl;
  let base = m[1].replace(/u:|v/g, 'ü').replace(/U:|V/g, 'Ü');
  const tone = +m[2];
  if (tone === 5) return base;
  const low = base.toLowerCase();
  let idx = low.indexOf('a');
  if (idx < 0) idx = low.indexOf('e');
  if (idx < 0 && low.includes('ou')) idx = low.indexOf('o');
  if (idx < 0) { for (let i = low.length - 1; i >= 0; i--) if ('aeiouü'.includes(low[i])) { idx = i; break; } }
  if (idx < 0) return base;
  const v = low[idx];
  let mk = MARKS[v][tone - 1];
  if (base[idx] !== v) mk = mk.toUpperCase();
  return base.slice(0, idx) + mk + base.slice(idx + 1);
}
const FW = { '，': ',', '。': '.', '！': '!', '？': '?', '：': ':', '；': ';', '、': ',', '“': '"', '”': '"', '（': '(', '）': ')', '「': '"', '」': '"' };
/** Numbered pinyin text (Tatoeba style "wo3 hui4 shuo1 zhong1wen2 .") -> tone marks ("wǒ huì shuō zhōngwén."). */
export function numberedToMarks(text) {
  let s = String(text).replace(/[，。！？：；、“”（）「」]/g, (c) => FW[c]);
  s = s.replace(/[A-Za-züÜ:]+[1-5](?:[A-Za-züÜ:]+[1-5])*/g, (word) => {
    const syls = word.match(/[A-Za-züÜ:]+?[1-5]/g) || [word];
    return syls.map((x, i) => { const y = markSyllable(x); return i > 0 && /^[aeoāáǎàēéěèōóǒò]/i.test(y) ? "'" + y : y; }).join('');
  });
  return s.replace(/\s+([,.!?:;)"])/g, '$1').replace(/\s{2,}/g, ' ').trim();
}

// ---------- furigana ----------
/**
 * Tatoeba furigana ("[私|わたし]は[学生|がく|せい]です。") -> ruby segments [[base, reading|null], ...].
 * Readings split per character are joined for the whole bracket. Returns null if the format does not reproduce `text`.
 */
export function parseFurigana(trans, text) {
  const out = [];
  const push = (b, r) => { if (!b) return; const last = out[out.length - 1]; if (r === null && last && last[1] === null) last[0] += b; else out.push([b, r]); };
  const re = /\[([^\]|]+)\|([^\]]*)\]/g; let pos = 0, m;
  while ((m = re.exec(trans))) {
    push(trans.slice(pos, m.index), null);
    const reading = m[2].split('|').join('');
    push(m[1], reading && reading !== m[1] ? reading : null);
    pos = m.index + m[0].length;
  }
  push(trans.slice(pos), null);
  if (text !== undefined && out.map((x) => x[0]).join('') !== text) return null;
  return out;
}

// ---------- English gloss normalisation (shared by Swedish-gloss ranking and example relevance) ----------
export function normEn(g) {
  return String(g).toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/^\s*(to|a|an|the)\s+/, '').replace(/\s+/g, ' ').replace(/[.!?]+$/, '').trim();
}
export const EN_STOP = new Set('a an the to of in on at for by with from as or and be is are was something someone somebody one oneself etc that this it its into up out off over about used use person thing state act way being make do have get not no'.split(' '));
export const contentWords = (s) => normEn(s).split(/[^a-z']+/).filter((w) => w.length > 1 && !EN_STOP.has(w));
/** true if `sentence` contains `phrase` as whole words (case-insensitive). */
export function containsPhrase(sentence, phrase) {
  const p = normEn(phrase);
  if (p.length < 2) return false;
  const esc = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}])${esc}(?=$|[^\\p{L}])`, 'iu').test(sentence);
}
