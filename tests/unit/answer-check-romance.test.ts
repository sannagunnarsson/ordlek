import { describe, expect, it } from 'vitest';
import { checkRecall, normalizeTarget, accentChangesMeaning } from '../../shared/answer-check.ts';

const es = (lemma: string, forms: string[] = []) => ({ lang: 'es', lemma, forms });
const itw = (lemma: string, forms: string[] = []) => ({ lang: 'it', lemma, forms });

describe('Latin-script recall (es/it)', () => {
  it('normalises inverted punctuation, case and apostrophes', () => {
    expect(normalizeTarget('¿Qué?')).toBe('qué');
    expect(normalizeTarget('¡Hola!')).toBe('hola');
    expect(normalizeTarget('L’amico')).toBe("l'amico");
    expect(checkRecall('¡Hola!', es('hola')).correct).toBe(true);
  });
  it('strips a leading article', () => {
    expect(checkRecall('el perro', es('perro')).correct).toBe(true);
    expect(checkRecall("l'amico", itw('amico')).correct).toBe(true);
    expect(checkRecall('lo zaino', itw('zaino')).correct).toBe(true);
  });
  it('accepts inflected forms with form feedback', () => {
    expect(checkRecall('habló', es('hablar', ['hablo', 'habló']))).toMatchObject({ correct: true, feedback: 'form' });
  });
  it('accepts a missing accent with accent feedback when it does not change the meaning', () => {
    expect(checkRecall('cafe', es('café'))).toMatchObject({ correct: true, feedback: 'accent', matched: 'café' });
    expect(checkRecall('citta', itw('città'))).toMatchObject({ correct: true, feedback: 'accent' });
  });
  it('rejects accent changes that make another word', () => {
    expect(checkRecall('si', es('sí'))).toMatchObject({ correct: false, note: 'accent' });
    expect(checkRecall('e', itw('è'))).toMatchObject({ correct: false, note: 'accent' });
    expect(accentChangesMeaning('es', 'hablo', 'habló', new Set(['hablo', 'habló']))).toBe(true);
    expect(accentChangesMeaning('it', 'parlo', 'parlò', new Set(['parlo', 'parlò']))).toBe(true);
    expect(accentChangesMeaning('es', 'cafe', 'café')).toBe(false);
  });
  it('treats ñ as a letter of its own', () => {
    expect(checkRecall('ano', es('año')).correct).toBe(false);
  });
  it('rejects missing accents and typos in spelling mode', () => {
    expect(checkRecall('arbol', es('árbol'), { accentMatters: true })).toMatchObject({ correct: false, note: 'accent' });
    expect(checkRecall('ventanna', es('ventana'), { accentMatters: true }).correct).toBe(false);
  });
  it('accepts regional alternatives with the region', () => {
    expect(checkRecall('carro', es('coche'))).toMatchObject({ correct: true, feedback: 'regional', region: 'Latinoamérica' });
    expect(checkRecall('computadora', es('ordenador'))).toMatchObject({ correct: true, feedback: 'regional' });
    expect(checkRecall('cocomero', itw('anguria'))).toMatchObject({ correct: true, feedback: 'regional' });
    expect(checkRecall('frutilla', { lang: 'es', lemma: 'fresa', alternatives: [{ word: 'frutilla', region: 'Cono Sur' }] })).toMatchObject({ correct: true, region: 'Cono Sur' });
  });
  it('tolerates minor typos in longer words only', () => {
    expect(checkRecall('ventanna', es('ventana'))).toMatchObject({ correct: true, feedback: 'typo' });
    expect(checkRecall('cosa', es('casa')).correct).toBe(false);
    expect(checkRecall('perr', es('perro')).correct).toBe(true);
    expect(checkRecall('gato', es('perro')).correct).toBe(false);
  });
});

describe('es/it word tiles', async () => {
  const { TILE_SETS, joinTiles } = await import('../../shared/ime/tiles.ts');
  it('has tile sets for every Latin-script language', () => {
    for (const l of ['fr', 'sv', 'es', 'it']) expect(Object.keys(TILE_SETS[l] ?? {}).length).toBeGreaterThan(0);
  });
  it('attaches inverted punctuation to the next word', () => {
    expect(joinTiles('es', ['¿', 'dónde', 'está', '?'])).toBe('¿dónde está?');
    expect(joinTiles('it', ['io', 'sono', 'qui', '.'])).toBe('io sono qui.');
  });
});
