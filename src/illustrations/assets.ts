// Illustration asset manifest (iteration 4, spec section 12).
//
// Finished artwork lives in public/illustrations/<category>/<name>.<ext> and is registered here by key. Components ask
// for an asset by category + name (assetFor / <Illustration> in components/art.tsx) and fall back to the hand-built
// SVG (LangScene, Mascot, …) when nothing is registered. Replacing art therefore means: drop the file in its folder and
// add one entry below. No component changes.
//
// Every entry needs real dimensions, alt text (or `decorative: true`), a credit and a licence. Only original work or
// openly licensed art (CC0, CC BY, MIT) is allowed; no paid stock, no AI image generation. The full list of wanted
// files, with sizes and art direction, is in docs/ILLUSTRATION_BRIEF.md ("Asset manifest").
import type { LangCode } from '../../shared/languages';
import type { Mood } from '../components/art';

export type AssetCategory = 'landscapes' | 'exercises' | 'mascot' | 'empty' | 'achievements' | 'vocab';

/** Names that components look up, per category. Vocabulary art is keyed by vocabulary id (see registry.ts). */
export interface AssetNames {
  landscapes: LangCode;
  exercises: 'flashcards' | 'listening' | 'sentences' | 'grammar' | 'mistakes' | 'challenge';
  mascot: Mood;
  empty: 'no-groups' | 'no-public-groups' | 'group-full' | 'no-messages' | 'no-opponent' | 'request-pending' | 'no-matches' | 'no-rankings' | 'no-words' | 'nothing-due' | 'offline';
  achievements: 'words-10' | 'words-50' | 'words-100' | 'streak-7' | 'streak-30' | 'first-duel' | 'week-win';
  vocab: string;
}

export interface AssetEntry {
  /** Public URL, e.g. /illustrations/landscapes/es.webp */
  src: string;
  /** Optional higher-density version for srcset (2x). */
  src2x?: string;
  width: number;
  height: number;
  /** Required unless decorative. Describes what is drawn. */
  alt?: { sv: string; en: string };
  /** Purely decorative (header landscapes): rendered with alt="" and aria-hidden. */
  decorative?: boolean;
  credit: string;
  licence: string;
}

type Manifest = { [C in AssetCategory]: Partial<Record<AssetNames[C], AssetEntry>> };

/**
 * Registered artwork. Empty categories mean "use the built-in SVG fallback". Example entry, once the file exists:
 *   landscapes: { es: { src: '/illustrations/landscapes/es.webp', src2x: '/illustrations/landscapes/es@2x.webp',
 *     width: 1120, height: 300, decorative: true, credit: 'Name Surname for Ordlek', licence: 'CC BY 4.0' } }
 */
export const ASSETS: Manifest = {
  landscapes: {},
  exercises: {},
  mascot: {},
  empty: {},
  achievements: {},
  vocab: {},
};

/** The registered asset for a key, or null (then the caller renders its fallback). */
export function assetFor<C extends AssetCategory>(category: C, name: AssetNames[C] | string | null | undefined): AssetEntry | null {
  if (!name) return null;
  return (ASSETS[category] as Record<string, AssetEntry | undefined>)[name] ?? null;
}

/** Conventional path for an asset file; used by the brief and by tests that check registered files exist. */
export const assetPath = (category: AssetCategory, name: string, ext = 'webp') => `/illustrations/${category}/${name}.${ext}`;
