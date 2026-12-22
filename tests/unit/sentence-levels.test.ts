// Level-aware sentences (Phase 3): the grader, optional-practice selection, and per-word examples.
// The reported problem: an HSK1 learner got 我们请女孩带着募捐箱来到舞台 ("We asked the girl to bring the donation box
// to the stage"), far above HSK1. Selection now only offers sentences graded as fitting the learner's level, and shows
// fewer (or an empty state) instead of a harder fallback.
import { readFileSync } from 'node:fs';
import { describe, expect, it, beforeEach, beforeAll } from 'vitest';
import { freshApp, signup } from './helpers.ts';
import { get, run } from '../../server/db.ts';
import { setProvider } from '../../server/ai/index.ts';
import { bankFor, gradeOf, resetSentenceCatalog, sentenceById, setTestCatalog, type CatalogSentence } from '../../server/services/sentence-catalog.ts';
import { vocabOut, type VocabRow } from '../../server/services/words.ts';
import { fitsLevel, gradeSentence, maxLength, type LevelLexicon } from '../../shared/difficulty.ts';
import { levelIndex, LANG_CODES, type LangCode } from '../../shared/languages.ts';
import { loadLexicon } from '../../scripts/vocab/levels.ts';

describe('sentence grader', () => {
  let zh: LevelLexicon, ja: LevelLexicon, fr: LevelLexicon, sv: LevelLexicon;
  beforeAll(() => {
    zh = loadLexicon('zh');
    ja = loadLexicon('ja');
    fr = loadLexicon('fr');
    sv = loadLexicon('sv');
  });

  it('rejects the reported sentence for an HSK1 learner', () => {
    const g = gradeSentence(zh, '我们请女孩带着募捐箱来到舞台。');
    expect(g.lv).toBeGreaterThan(0);
    expect(fitsLevel('zh', 0, g)).toBe(false);
  });

  it('reads a compound as one word, not as easy characters (对手 "opponent" is HSK3, 对 and 手 are HSK1)', () => {
    const g = gradeSentence(zh, '你不是他的对手。');
    expect(g.lv).toBe(2);
    expect(fitsLevel('zh', 0, g)).toBe(false);
  });

  it.each(['我是学生。', '你好吗？'])('accepts the beginner sentence %s at HSK1', (text) => {
    expect(fitsLevel('zh', 0, gradeSentence(zh, text))).toBe(true);
  });

  it('accepts beginner sentences in the other languages and rejects long or rare ones', () => {
    expect(fitsLevel('ja', 0, gradeSentence(ja, 'これは本です。'))).toBe(true);
    expect(fitsLevel('fr', 0, gradeSentence(fr, 'Je suis content.'))).toBe(true);
    expect(fitsLevel('sv', 0, gradeSentence(sv, 'Jag är glad.'))).toBe(true);
    // a long French sentence is above A1 by length alone
    const long = 'Je pense que nous devrions partir maintenant parce que le dernier train part bientôt et il pleut.';
    expect(gradeSentence(fr, long).len).toBeGreaterThan(maxLength('fr', 0));
    expect(fitsLevel('fr', 0, gradeSentence(fr, long))).toBe(false);
  });

  it('an ungraded sentence never fits', () => {
    expect(fitsLevel('fr', 5, null)).toBe(false);
  });
});

describe('shipped sentence bank', () => {
  it.each(LANG_CODES)('%s: every sentence is graded and the easiest level has sentences', (lang) => {
    const bank = bankFor(lang);
    expect(bank.length).toBeGreaterThan(0);
    expect(bank.every((s) => s.grade)).toBe(true);
    expect(bank.filter((s) => fitsLevel(lang, 0, s.grade)).length).toBeGreaterThanOrEqual(100);
  });

  it('the reported sentence is in no beginner pool', () => {
    const s = bankFor('zh').find((x) => x.text.startsWith('我们请女孩带着募捐箱'));
    if (s) expect(fitsLevel('zh', 0, s.grade)).toBe(false);
  });
});

describe('beginner French', () => {
  const bank = JSON.parse(readFileSync('data/sentences/fr.json', 'utf8')) as { text: string; level: string; grade: { lv: number; unknown: number; len: number; clauses: number; gram?: number; marked?: number } }[];
  const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ').replace(/’/g, "'");
  it('contains the everyday sentences a beginner should meet, at A1', () => {
    const byText = new Map(bank.map((s) => [plain(s.text), s]));
    for (const t of ['Je ne sais pas.', 'Qui est là ?', 'Je ne parle pas anglais.', 'Qui est ton ami ?', "Je n'aime pas le café.", 'Qui veut une pomme ?', 'Je vais bien.', 'Tu vas bien ?']) {
      const s = byText.get(t);
      expect(s, t).toBeTruthy();
      expect(fitsLevel('fr', 0, s!.grade), t).toBe(true);
    }
  });
  it('gives A1 nothing long', () => {
    const a1 = bank.filter((s) => fitsLevel('fr', 0, s.grade));
    expect(a1.length).toBeGreaterThan(400);
    expect(Math.max(...a1.map((s) => s.grade.len))).toBeLessThanOrEqual(8);
  });
});

describe('optional practice selection', () => {
  let ctx: Awaited<ReturnType<typeof freshApp>>;
  beforeEach(async () => {
    setProvider(null);
    ctx = await freshApp();
    await run(ctx.client, `INSERT INTO vocabulary (id, lang, lemma, pos, level, level_source, freq_rank, translations, forms) VALUES ('zh:是:verb', 'zh', '是', 'verb', 'HSK1', 'official', 1, '{"en":["be"]}', '["是"]')`);
    await run(ctx.client, `INSERT INTO vocabulary (id, lang, lemma, pos, level, level_source, freq_rank, translations, forms) VALUES ('zh:好:adjective', 'zh', '好', 'adjective', 'HSK1', 'official', 2, '{"en":["good"]}', '["好"]')`);
    await run(ctx.client, `INSERT INTO vocabulary (id, lang, lemma, pos, level, level_source, freq_rank, translations, forms) VALUES ('zh:人:noun', 'zh', '人', 'noun', 'HSK1', 'official', 3, '{"en":["person"]}', '["人"]')`);
  });

  it.each([['zh', 'HSK1'], ['ja', 'N5'], ['sv', 'A1'], ['fr', 'A1'], ['es', 'A1'], ['it', 'A1']] as const)(
    'a %s %s learner is only offered sentences that fit the level (real bank, several learners)', async (lang, level) => {
      if (lang !== 'fr' && lang !== 'zh' && lang !== 'sv')
        for (const w of ['x', 'y', 'z'])
          await run(ctx.client, `INSERT INTO vocabulary (id, lang, lemma, pos, level, level_source, freq_rank, translations, forms) VALUES (?, ?, ?, 'noun', ?, 'official', 1, '{"en":["x"]}', '["x"]')`, [`${lang}:${w}:noun`, lang, w, level]);
      for (let u = 0; u < 4; u++) {
        const a = await signup(ctx.app, `lvl_${lang}_${u}`, lang, level);
        const { challenges, empty } = (await a.get(`/api/solo?lang=${lang}`)).data;
        expect(empty).toBeNull();
        expect(challenges.length).toBeGreaterThan(0);
        for (const c of challenges) expect(fitsLevel(lang as LangCode, levelIndex(lang as LangCode, level), sentenceById(lang as LangCode, c.id)?.grade)).toBe(true);
      }
    });

  const graded = (id: string, text: string, lv: number, len = 3): CatalogSentence =>
    ({ id, text, translations: { en: [`ref ${id}`] }, words: [], length: len, grade: { lv, unknown: 0, len, clauses: 0 } });

  it('shows fewer challenges rather than a harder one', async () => {
    setTestCatalog('zh', [graded('e1', '我是人。', 0), graded('h1', '我们请女孩带着募捐箱来到舞台。', 5, 14), graded('h2', '他的研究非常复杂。', 4, 8)]);
    const a = await signup(ctx.app, 'few', 'zh', 'HSK1');
    const { challenges, empty } = (await a.get('/api/solo?lang=zh')).data;
    expect(challenges.map((c: { id: string }) => c.id)).toEqual(['e1']);
    expect(empty).toBeNull();
  });

  it('shows an empty state when no sentence fits the level', async () => {
    setTestCatalog('zh', [graded('h1', '我们请女孩带着募捐箱来到舞台。', 5, 14)]);
    const a = await signup(ctx.app, 'none', 'zh', 'HSK1');
    const r = (await a.get('/api/solo?lang=zh')).data;
    expect(r.challenges).toEqual([]);
    expect(r.empty).toBe('none_at_level');
    // and the hard sentence cannot be answered either (it was not offered)
    expect((await a.post('/api/solo/h1', { answer: 'x', lang: 'zh' })).status).toBe(404);
  });

  it('a higher-level learner gets the harder sentence', async () => {
    setTestCatalog('zh', [graded('h1', '他的研究非常复杂。', 4, 8)]);
    const a = await signup(ctx.app, 'adv', 'zh', 'HSK5');
    expect((await a.get('/api/solo?lang=zh')).data.challenges.map((c: { id: string }) => c.id)).toEqual(['h1']);
  });

  it('says when every fitting sentence has been answered', async () => {
    setTestCatalog('zh', [graded('e1', '我是人。', 0)]);
    const a = await signup(ctx.app, 'alldone', 'zh', 'HSK1');
    await a.post('/api/solo/e1', { answer: 'ref e1', lang: 'zh' });
    // the next day: nothing new fits
    await run(ctx.client, "UPDATE solo_attempts SET day = '2000-01-01'");
    const r = (await a.get('/api/solo?lang=zh')).data;
    expect(r.challenges).toEqual([]);
    expect(r.empty).toBe('all_done');
  });

  it('the first answer creates the sentence record; an existing record is never changed', async () => {
    setTestCatalog('zh', [graded('e1', '我是人。', 0), graded('e2', '你好。', 0)]);
    await run(ctx.client, `INSERT INTO sentence_bank (id, lang, text, translations, words, length) VALUES ('e2', 'zh', 'OLD TEXT', '{"en":["old"]}', '[]', 2)`);
    const a = await signup(ctx.app, 'rec', 'zh', 'HSK1');
    expect((await a.post('/api/solo/e1', { answer: 'ref e1', lang: 'zh' })).data.verdict).toBe('correct');
    expect((await get<{ text: string }>(ctx.client, "SELECT text FROM sentence_bank WHERE id = 'e1'"))?.text).toBe('我是人。');
    await a.post('/api/solo/e2', { answer: 'x', lang: 'zh' });
    expect((await get<{ text: string }>(ctx.client, "SELECT text FROM sentence_bank WHERE id = 'e2'"))?.text).toBe('OLD TEXT');
  });
});

describe('per-word examples', () => {
  beforeAll(() => resetSentenceCatalog()); // the shipped catalog, not a test bank from above
  const row = (example: unknown): VocabRow => ({
    id: 'zh:前:noun', lang: 'zh', lemma: '前', reading: 'qián', traditional: '前', pos: 'noun', level: 'HSK1', level_source: 'official',
    freq_rank: 1, translations: '{"en":["front"]}', grammar: '{}', forms: '["前"]', example: JSON.stringify(example), illustration: null, sources: '[]',
  });
  const hard = { text: '我们请女孩带着募捐箱来到舞台前面。', translations: { en: 'We asked the girl to bring the donation box to the front of the stage.' }, source: 'tatoeba:1' };

  it('at the learner level: curated beginner examples first, harder ones marked', () => {
    const out = vocabOut(row(hard), true, 'HSK1');
    expect(out.example?.source.startsWith('ordlek:')).toBe(true);
    expect(fitsLevel('zh', 0, gradeOf('zh', out.example!.text))).toBe(true);
    expect(out.examples.find((e) => e.text === hard.text)).toMatchObject({ aboveLevel: true });
  });

  it('without a learner level (dictionary) examples are unchanged', () => {
    const out = vocabOut(row(hard), true);
    expect(out.examples).toHaveLength(1);
    expect(out.example?.text).toBe(hard.text);
    expect('aboveLevel' in out.example!).toBe(false);
  });

  it('a hidden card keeps the label but no translation', () => {
    const out = vocabOut(row(hard), false, 'HSK1');
    expect(out.example?.translation).toBeNull();
  });
});
