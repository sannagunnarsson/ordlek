// Regression checks on the generated vocabulary data (data/vocab, data/sentences). Rebuild with
// `node scripts/vocab/build.mjs --skip-download` if these fail after a pipeline change.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isBlocked } from '../../scripts/vocab/text.mjs';

type Ex = { text: string; translations: { en: string; sv?: string }; pinyin?: string; ruby?: [string, string | null][]; source: string };
type Entry = { id: string; lemma: string; level: string; pos: string; translations: { en: string[]; sv?: string[] }; sources: string[]; examples?: Ex[]; example?: { text: string; translation: string; source: string } };
const load = (lang: string): Entry[] => JSON.parse(readFileSync(join(process.cwd(), 'data', 'vocab', `${lang}.json`), 'utf8'));
const data = { zh: load('zh'), fr: load('fr'), ja: load('ja'), sv: load('sv') };
const find = (lang: keyof typeof data, lemma: string, pos?: string) => data[lang].find((e) => e.lemma === lemma && (!pos || e.pos === pos))!;

describe('Swedish glosses', () => {
  it('has sense-anchored Swedish glosses for common words', () => {
    expect(find('zh', '会', 'verb').translations.sv).toContain('kunna');
    expect(find('zh', '她').translations.sv).toContain('hon');
    expect(find('fr', 'fête', 'noun').translations.sv).toContain('fest');
    expect(find('ja', '食べる').translations.sv).toContain('äta');
  });
  it('never emits the retired pivot source and keeps at most 4 Swedish glosses', () => {
    for (const lang of ['zh', 'fr', 'ja'] as const) for (const e of data[lang]) {
      expect(e.sources).not.toContain('wiktionary-pivot');
      if (e.translations.sv) expect(e.translations.sv.length).toBeLessThanOrEqual(e.sources.includes('jmdict-swe') ? 6 : 4);
    }
  });
});

describe('examples', () => {
  it('gives HSK1 对 and 会 everyday examples in the intended sense', () => {
    const dui = find('zh', '对');
    expect(dui.example!.text).not.toMatch(/报复|杀/);
    const hui = find('zh', '会', 'verb');
    for (const x of hui.examples!) expect(x.text).not.toMatch(/演唱会|会议|开会|晚会|机会|社会/);
    expect(hui.examples![0].pinyin).toMatch(/huì/);
  });
  it('stores at most 3 examples, keeps the legacy example in sync and passes the content filter', () => {
    for (const lang of ['zh', 'fr', 'ja', 'sv'] as const) for (const e of data[lang]) {
      if (!e.examples) continue;
      expect(e.examples.length).toBeLessThanOrEqual(3);
      expect(e.example!.text).toBe(e.examples[0].text);
      expect(e.example!.translation).toBe(e.examples[0].translations.en);
      for (const x of e.examples) {
        expect(x.source).toMatch(/^tatoeba:\d+$/);
        expect(isBlocked(x.text, lang)).toBe(false);
        expect(isBlocked(x.translations.en, 'en')).toBe(false);
        if (x.ruby) expect(x.ruby.map((r) => r[0]).join('')).toBe(x.text);
      }
    }
  });
  it('prefers short sentences at the lowest level', () => {
    const hsk1 = data.zh.filter((e) => e.level === 'HSK1' && e.example);
    const avg = hsk1.reduce((n, e) => n + [...e.example!.text].length, 0) / hsk1.length;
    expect(avg).toBeLessThan(12);
  });
});
