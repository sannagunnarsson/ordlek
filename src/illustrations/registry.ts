// Curated word illustrations. A word shows art ONLY if it is listed here; nothing is assigned automatically.
// Artwork lives next to this file as standalone SVG (see docs/ILLUSTRATION_BRIEF.md for format, palette and naming).
import xiuxi from './zh-xiuxi.svg';
import kan from './zh-kan.svg';
import hui from './zh-hui.svg';
import ta from './zh-ta.svg';

export interface IllustrationEntry {
  /** URL of the artwork file (bundled by Vite). */
  src: string;
  width: number;
  height: number;
  /** Alt text: describes what is drawn, so the picture is not needed to understand the word. */
  alt: { sv: string; en: string };
  /** What the picture is meant to teach (shown to editors, used in the brief and as the figure caption). */
  teaches: { sv: string; en: string };
  credit: string;
  licence: string;
}

const ORDLEK = { credit: 'Ordlek (original artwork)', licence: 'Project artwork, same licence as the app' };

const taPanel: IllustrationEntry = {
  src: ta, width: 240, height: 170, ...ORDLEK,
  alt: { sv: 'Tre tecken som alla uttalas tā: 他 (person + 也) över en man, 她 (kvinna + 也) över en kvinna och 它 över en katt.',
    en: 'Three characters all pronounced tā: 他 (person + 也) above a man, 她 (woman + 也) above a woman and 它 above a cat.' },
  teaches: { sv: 'Han, hon och den/det låter likadant – bara den vänstra delen av tecknet skiljer dem.',
    en: 'He, she and it sound the same – only the left-hand part of the character tells them apart.' },
};

/** Keyed by vocabulary id. */
export const ILLUSTRATIONS: Record<string, IllustrationEntry> = {
  'zh:休息:verb': {
    src: xiuxi, width: 240, height: 170, ...ORDLEK,
    alt: { sv: 'En person sitter och vilar med ryggen mot ett träd. Etiketter visar 亻 (person) vid personen och 木 (träd) vid trädet: 休.',
      en: 'A person sits resting with their back against a tree. Labels show 亻 (person) by the person and 木 (tree) by the tree: 休.' },
    teaches: { sv: '休 = 亻 person + 木 träd: en människa som vilar mot ett träd.', en: '休 = 亻 person + 木 tree: someone resting against a tree.' },
  },
  'zh:看:verb': {
    src: kan, width: 240, height: 170, ...ORDLEK,
    alt: { sv: 'En person håller handen över ögonen och spanar mot en båt vid horisonten. Etiketter: 手 (hand) och 目 (öga).',
      en: 'A person holds a hand above their eyes and looks out at a boat on the horizon. Labels: 手 (hand) and 目 (eye).' },
    teaches: { sv: '看 = 手 hand ovanför 目 öga: att titta.', en: '看 = 手 hand above 目 eye: to look.' },
  },
  'zh:会:verb': {
    src: hui, width: 240, height: 170, ...ORDLEK,
    alt: { sv: 'En simmare crawlar i vattnet; bredvid hänger en simmärkesmedalj.', en: 'A swimmer doing front crawl; a swimming badge hangs beside them.' },
    teaches: { sv: '会 = kunna något man har lärt sig: 我会游泳 – jag kan simma.', en: '会 = can, as a learned skill: 我会游泳 – I can swim.' },
  },
  'zh:她:pronoun': taPanel,
  'zh:他:pronoun': taPanel,
  'zh:它:pronoun': taPanel,
};

export function illustrationFor(vocabId: string | null | undefined): IllustrationEntry | null {
  return (vocabId && ILLUSTRATIONS[vocabId]) || null;
}
