// Japanese conjugation helpers (kana-level, used to generate detectable surface forms).
const ROWS = { う: 'わいうえお', く: 'かきくけこ', ぐ: 'がぎぐげご', す: 'さしすせそ', つ: 'たちつてと', ぬ: 'なにぬねの', ぶ: 'ばびぶべぼ', む: 'まみむめも', る: 'らりるれろ' };
const TE = { う: 'って', つ: 'って', る: 'って', む: 'んで', ぶ: 'んで', ぬ: 'んで', く: 'いて', ぐ: 'いで', す: 'して' };
const TA = { う: 'った', つ: 'った', る: 'った', む: 'んだ', ぶ: 'んだ', ぬ: 'んだ', く: 'いた', ぐ: 'いだ', す: 'した' };

/** Returns { stems:[], forms:[], masu } for a verb written `w`. type: godan|ichidan|irregular. */
export function verbForms(w, type, opts = {}) {
  const last = w.slice(-1);
  const base = w.slice(0, -1);
  let a, i, te, ta, masu, nai, stems = [];
  if (type === 'ichidan') {
    a = i = base; te = base + 'て'; ta = base + 'た';
    stems = [base];
  } else if (type === 'godan') {
    const row = ROWS[last];
    if (!row) return null;
    a = base + (last === 'う' ? 'わ' : row[0]);
    i = base + row[1];
    if (opts.iku) { te = base + 'って'; ta = base + 'った'; } else { te = base + TE[last]; ta = base + TA[last]; }
    stems = [a, i];
  } else {
    // irregular: suru / kuru (incl. compounds), aru-type are godan handled elsewhere
    if (w.endsWith('する')) { const b = w.slice(0, -2); a = b + 'し'; i = b + 'し'; te = b + 'して'; ta = b + 'した'; nai = b + 'しない'; masu = b + 'します'; stems = [b + 'し', b + 'さ', b + 'せ']; }
    else if (w.endsWith('くる') || w.endsWith('来る')) { const b = w.slice(0, -2); const k = w.endsWith('来る'); a = b + (k ? '来' : 'こ'); i = b + (k ? '来' : 'き'); te = i + 'て'; ta = i + 'た'; nai = a + 'ない'; masu = i + 'ます'; stems = [a, i]; }
    else if (w.endsWith('ある')) { a = base + 'ら'; i = base + 'り'; te = base + 'って'; ta = base + 'った'; nai = 'ない'; masu = i + 'ます'; stems = [i]; }
    else return null;
  }
  masu ??= i + 'ます';
  nai ??= a + 'ない';
  const forms = [w, nai, masu, i + 'ました', i + 'ません', te, ta, a + 'なかった', i + 'たい', te + 'いる', te + 'います', te + 'いた', ...stems.filter((s) => s.length >= 1)];
  if (type === 'godan') forms.push(base + ROWS[last][3] + 'る'.replace('る', ''), base + ROWS[last][2]); // potential-ish stems e / dict
  return { masu, te, ta, nai, forms };
}

export function iAdjForms(w) {
  const b = w.slice(0, -1);
  if (w === 'いい' || w === '良い' || w === 'よい') { const s = w === 'いい' ? 'よ' : w.slice(0, -1) + (w === '良い' ? '' : ''); }
  return [w, b + 'く', b + 'くない', b + 'かった', b + 'くなかった', b + 'くて', b + 'さ', b];
}
export function naAdjForms(w) { return [w, w + 'な', w + 'に', w + 'だ', w + 'で', w + 'では', w + 'じゃ']; }

// hiragana <-> katakana not needed; JMdict readings are hiragana for JLPT list.
