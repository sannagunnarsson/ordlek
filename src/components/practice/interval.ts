// Formats "time until the card is due again" for the grade buttons. The number itself always comes from the scheduler
// (server: shared/srs.ts previewIntervals); this only turns milliseconds into a short label.
export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

const UNITS = {
  en: { min: ['min', 'min'], h: ['h', 'h'], d: ['day', 'days'], mo: ['mo', 'mo'], y: ['yr', 'yr'] },
  sv: { min: ['min', 'min'], h: ['tim', 'tim'], d: ['dag', 'dagar'], mo: ['mån', 'mån'], y: ['år', 'år'] },
} as const;

export function formatInterval(ms: number, lang: 'en' | 'sv'): string {
  const u = UNITS[lang];
  const one = (n: number, [s, p]: readonly [string, string]) => `${n} ${n === 1 ? s : p}`;
  if (ms < HOUR) return one(Math.max(1, Math.round(ms / MIN)), u.min);
  if (ms < DAY) return one(Math.round(ms / HOUR), u.h);
  if (ms < 30 * DAY) return one(Math.round(ms / DAY), u.d);
  if (ms < 365 * DAY) return one(Math.round(ms / (30 * DAY)), u.mo);
  return one(Math.round(ms / (365 * DAY)), u.y);
}
