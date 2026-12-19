import { describe, expect, it } from 'vitest';
import { buildItems, clientItem, type Cand, type GenCtx, type Mode, type PWord } from '../../shared/practice.ts';

// Small, deliberately awkward vocabularies: shared meanings (big/large), homographs, words that are their own base form.
const w = (lang: PWord['lang'], lemma: string, pos: string, en: string[], extra: Partial<PWord> = {}): PWord => ({
  id: `${lang}:${lemma}:${pos}`, lang, lemma, reading: null, traditional: null, pos, level: 'A1', forms: [], glosses: { en }, examples: [], ...extra,
});
const fr = [
  w('fr', 'grand', 'adjective', ['big', 'tall', 'large'], { examples: [{ text: 'Le chien est grand.', translations: { en: 'The dog is big.' } }] }),
  w('fr', 'gros', 'adjective', ['large', 'fat'], { examples: [{ text: 'Un gros chat.', translations: { en: 'A fat cat.' } }] }),
  w('fr', 'petit', 'adjective', ['small', 'little'], { examples: [{ text: 'Un petit chat.', translations: { en: 'A small cat.' } }] }),
  w('fr', 'chat', 'noun', ['cat'], { examples: [{ text: 'Le chat dort.', translations: { en: 'The cat sleeps.' } }] }),
  w('fr', 'chien', 'noun', ['dog'], { examples: [{ text: 'Le chien mange.', translations: { en: 'The dog eats.' } }] }),
  w('fr', 'manger', 'verb', ['to eat'], { examples: [{ text: 'Je vais manger.', translations: { en: 'I am going to eat.' } }] }),
];
const zh = [
  w('zh', '她', 'pronoun', ['she'], { reading: 'tā', examples: [{ text: '她是学生。', translations: { en: 'She is a student.' } }] }),
  w('zh', '他', 'pronoun', ['he'], { reading: 'tā', examples: [{ text: '他是老师。', translations: { en: 'He is a teacher.' } }] }),
  w('zh', '它', 'pronoun', ['it'], { reading: 'tā', examples: [{ text: '它很小。', translations: { en: 'It is small.' } }] }),
  w('zh', '塔', 'noun', ['tower', 'pagoda'], { reading: 'tǎ', examples: [{ text: '这是塔。', translations: { en: 'This is a tower.' } }] }),
  w('zh', '大', 'adjective', ['big', 'large'], { reading: 'dà', examples: [{ text: '很大。', translations: { en: 'Very big.' } }] }),
  w('zh', '大', 'verb', ['big'], { id: 'zh:大:verb2', reading: 'dà', examples: [] }),
];
const ctxOf = (words: PWord[]): GenCtx => ({ tl: 'en', seed: 's1', pool: words });
const cands = (words: PWord[]): Cand[] => words.map((word) => ({ word, direction: 'target_meaning' }));
const MODES: Mode[] = ['match', 'translate', 'gap', 'build', 'characters', 'listening', 'flashcards', 'mixed', 'tones'];

describe('generated exercises are answerable and unambiguous', () => {
  for (const [name, words] of [['fr', fr], ['zh', zh], ['fr, 2 words', fr.slice(0, 2)], ['zh, 1 word', zh.slice(0, 1)]] as const) {
    for (const mode of MODES) {
      it(`${name} · ${mode}`, () => {
        for (const seed of ['a', 'b', 'c', 'd']) {
          const { items } = buildItems(mode, cands(words), 10, { ...ctxOf(words), seed });
          for (const it of items) {
            const v = clientItem(it) as Record<string, unknown>;
            const key = it.key as Record<string, unknown>;
            if (Array.isArray(v.options)) {
              const opts = v.options as string[];
              expect(new Set(opts).size, `duplicate options in ${it.kind}: ${opts}`).toBe(opts.length);
              if (key.answer != null) expect(opts).toContain(key.answer);
              expect(opts.length).toBeGreaterThanOrEqual(2);
            }
            if (it.kind === 'gap') expect(String(v.hint).toLowerCase()).not.toBe(String(key.answer).toLowerCase());
            if (it.kind === 'listen') {
              // no distractor may also be a meaning of the spoken word
              const mine = new Set((words.find((x) => x.id === it.vocabId)!.glosses.en ?? []).map((g) => g.replace(/^to /, '')));
              for (const o of v.options as string[]) if (o !== key.answer) for (const part of o.split('; ')) expect(mine.has(part.replace(/^to /, ''))).toBe(false);
            }
            if (it.kind === 'match') {
              const right = (v.right as { text: string }[] | undefined)?.map((r) => r.text) ?? [];
              expect(new Set(right).size).toBe(right.length);
            }
            expect(JSON.stringify(v)).not.toContain(it.vocabId);
          }
        }
      });
    }
  }
  it('actually builds items to check', () => {
    for (const m of ['match', 'gap', 'listening', 'translate'] as Mode[]) expect(buildItems(m, cands(fr), 10, ctxOf(fr)).items.length, m).toBeGreaterThan(0);
    for (const m of ['characters', 'gap', 'listening', 'tones'] as Mode[]) expect(buildItems(m, cands(zh), 10, ctxOf(zh)).items.length, m).toBeGreaterThan(0);
  });
  it('never pairs two words that share a meaning in one match round (big / large)', () => {
    for (const seed of ['a', 'b', 'c', 'd', 'e']) {
      const { items } = buildItems('match', cands(fr), 10, { ...ctxOf(fr), seed });
      for (const it of items) {
        const ids = Object.values((it.key as { vocab: Record<string, string> }).vocab);
        expect(ids.includes('fr:grand:adjective') && ids.includes('fr:gros:adjective')).toBe(false);
      }
    }
  });
});
