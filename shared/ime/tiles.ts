// Word tiles ("Ordbrickor"): small, fixed sets of building blocks per language. Meanings come from the vocabulary
// table at request time (server/routes/input.ts), so these lists hold only the written forms.
export type TileGroupKey = 'today' | 'studied' | 'particles' | 'pronouns' | 'verbs' | 'connectors';

export const TILE_SETS: Record<string, Partial<Record<Exclude<TileGroupKey, 'today' | 'studied'>, string[]>>> = {
  zh: {
    pronouns: ['我', '你', '他', '她', '它', '我们', '你们', '他们', '这', '那', '这个', '那个', '什么', '谁', '哪儿'],
    particles: ['的', '了', '吗', '呢', '吧', '过', '着', '得', '地', '。', '，', '？', '！'],
    verbs: ['是', '有', '在', '去', '来', '要', '想', '会', '能', '喜欢', '吃', '喝', '看', '说', '做', '买', '学习'],
    connectors: ['不', '没', '很', '也', '都', '和', '还', '就', '因为', '所以', '但是', '今天', '明天', '昨天'],
  },
  ja: {
    pronouns: ['私', 'あなた', '彼', '彼女', 'これ', 'それ', 'あれ', 'ここ', 'そこ', '誰', '何', 'どこ'],
    particles: ['は', 'が', 'を', 'に', 'で', 'と', 'も', 'の', 'へ', 'から', 'まで', 'か', 'よ', 'ね', '。', '、', '？'],
    verbs: ['です', 'ます', 'する', 'いる', 'ある', '行く', '来る', '食べる', '飲む', '見る', '言う', '分かる', '好き'],
    connectors: ['とても', 'ちょっと', 'でも', 'そして', 'だから', '今日', '明日', '昨日', 'まだ', 'もう'],
  },
  fr: {
    pronouns: ['je', 'tu', 'il', 'elle', 'nous', 'vous', 'ils', 'elles', 'ce', 'ça'],
    particles: ['le', 'la', 'les', 'un', 'une', 'de', 'à', 'en', 'ne', 'pas', '.', ',', '?'],
    verbs: ['est', 'suis', 'a', 'ai', 'va', 'fait', 'veux', 'peux', 'aime'],
    connectors: ['et', 'mais', 'ou', 'parce que', 'très', 'aussi', 'aujourd’hui', 'demain'],
  },
  sv: {
    pronouns: ['jag', 'du', 'han', 'hon', 'den', 'det', 'vi', 'ni', 'de'],
    particles: ['en', 'ett', 'i', 'på', 'till', 'med', 'av', 'inte', '.', ',', '?'],
    verbs: ['är', 'har', 'kan', 'vill', 'ska', 'gör', 'går', 'gillar'],
    connectors: ['och', 'men', 'eller', 'för att', 'mycket', 'också', 'i dag', 'i morgon'],
  },
  es: {
    pronouns: ['yo', 'tú', 'él', 'ella', 'usted', 'nosotros', 'vosotros', 'ellos', 'ustedes', 'esto', 'eso'],
    particles: ['el', 'la', 'los', 'las', 'un', 'una', 'de', 'a', 'en', 'no', '¿', '¡', '.', ',', '?', '!'],
    verbs: ['es', 'soy', 'está', 'estoy', 'hay', 'tengo', 'tiene', 'quiero', 'puedo', 'voy', 'me gusta'],
    connectors: ['y', 'pero', 'o', 'porque', 'muy', 'también', 'hoy', 'mañana'],
  },
  it: {
    pronouns: ['io', 'tu', 'lui', 'lei', 'Lei', 'noi', 'voi', 'loro', 'questo', 'quello'],
    particles: ['il', 'lo', 'la', 'i', 'le', 'un', 'una', 'di', 'a', 'in', 'non', '.', ',', '?', '!'],
    verbs: ['è', 'sono', 'ho', 'ha', "c'è", 'voglio', 'posso', 'vado', 'mi piace'],
    connectors: ['e', 'ma', 'o', 'perché', 'molto', 'anche', 'oggi', 'domani'],
  },
};

/** Languages written without spaces between words: tiles join directly. */
export const joinsWithoutSpaces = (lang: string) => lang === 'zh' || lang === 'ja';

/** Joins tile texts into a sentence with the right spacing for the language. */
export function joinTiles(lang: string, parts: string[]): string {
  if (joinsWithoutSpaces(lang)) return parts.join('');
  // closing punctuation attaches to the word before it; Spanish ¿ ¡ attach to the word after them
  return parts.reduce((acc, p) => (!acc ? p : /^[.,?!;:]$/.test(p) || /[¿¡]$/.test(acc) ? acc + p : `${acc} ${p}`), '');
}
