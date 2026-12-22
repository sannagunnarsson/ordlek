// Remembers the last choices made under "Anpassa träningspass" on this device (nothing sensitive, so localStorage is enough).
import type { Direction, Mode, Source } from './types';

export interface Prefs { /** the exercise chosen last, per language */ last?: Record<string, string>; mode?: Mode; source?: Source; size?: number; direction?: Direction | 'mixed'; level?: string; pos?: string }
const KEY = 'ordlek:practice-prefs:v1';

export function loadPrefs(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Prefs;
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}
export function savePrefs(p: Prefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...loadPrefs(), ...p }));
  } catch { /* private mode: nothing to remember */ }
}
export const hasPrefs = () => Object.keys(loadPrefs()).length > 0;
