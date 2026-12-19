// Language registry. Adding a language = add an entry here + a vocab JSON file + a theme in src/styles.
export type LangCode = 'fr' | 'sv' | 'zh' | 'ja' | 'es' | 'it';
export type TranslationLang = 'en' | 'sv';
export type UiLang = 'en' | 'sv';

export interface LanguageConfig {
  code: LangCode;
  names: Record<UiLang, string>;
  nativeName: string;
  framework: 'CEFR' | 'HSK' | 'JLPT';
  levels: string[]; // easiest → hardest
  /** whether surface text is space-separated (affects word detection) */
  spaced: boolean;
  hasReading: boolean;
  /** characters offered in the optional on-screen accent toolbar (Latin-script languages) */
  specialChars?: string[];
  /** CSS theme key ([data-lang] / accent palette) */
  accent: string;
}

export const LANGUAGES: Record<LangCode, LanguageConfig> = {
  fr: {
    code: 'fr', names: { en: 'French', sv: 'Franska' }, nativeName: 'Français',
    framework: 'CEFR', levels: ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'], spaced: true, hasReading: false,
    specialChars: ['é', 'è', 'ê', 'à', 'ç', 'ù', 'â', 'î', 'ô', 'û', 'ë', 'ï', 'œ'], accent: 'fr',
  },
  sv: {
    code: 'sv', names: { en: 'Swedish', sv: 'Svenska' }, nativeName: 'Svenska',
    framework: 'CEFR', levels: ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'], spaced: true, hasReading: false,
    specialChars: ['å', 'ä', 'ö'], accent: 'sv',
  },
  zh: {
    code: 'zh', names: { en: 'Mandarin Chinese', sv: 'Mandarin' }, nativeName: '中文',
    framework: 'HSK', levels: ['HSK1', 'HSK2', 'HSK3', 'HSK4', 'HSK5', 'HSK6', 'HSK7'], spaced: false, hasReading: true, accent: 'zh',
  },
  ja: {
    code: 'ja', names: { en: 'Japanese', sv: 'Japanska' }, nativeName: '日本語',
    framework: 'JLPT', levels: ['N5', 'N4', 'N3', 'N2', 'N1'], spaced: false, hasReading: true, accent: 'ja',
  },
  es: {
    code: 'es', names: { en: 'Spanish', sv: 'Spanska' }, nativeName: 'Español',
    framework: 'CEFR', levels: ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'], spaced: true, hasReading: false,
    specialChars: ['á', 'é', 'í', 'ó', 'ú', 'ü', 'ñ', '¿', '¡'], accent: 'es',
  },
  it: {
    code: 'it', names: { en: 'Italian', sv: 'Italienska' }, nativeName: 'Italiano',
    framework: 'CEFR', levels: ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'], spaced: true, hasReading: false,
    specialChars: ['à', 'è', 'é', 'ì', 'ò', 'ù'], accent: 'it',
  },
};

export const LANG_CODES = Object.keys(LANGUAGES) as LangCode[];
export const TRANSLATION_LANGS: TranslationLang[] = ['en', 'sv'];
export const UI_LANGS: UiLang[] = ['en', 'sv'];

export function isLang(x: unknown): x is LangCode {
  return typeof x === 'string' && x in LANGUAGES;
}
export function isLevel(lang: LangCode, level: unknown): level is string {
  return typeof level === 'string' && LANGUAGES[lang].levels.includes(level);
}
export function levelIndex(lang: LangCode, level: string): number {
  return LANGUAGES[lang].levels.indexOf(level);
}
/** Levels at or below the given level (a learner at B1 still benefits from unseen A2 words). */
export function levelsUpTo(lang: LangCode, level: string): string[] {
  const i = levelIndex(lang, level);
  return LANGUAGES[lang].levels.slice(0, Math.max(0, i) + 1);
}
