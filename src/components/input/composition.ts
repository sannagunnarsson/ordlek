import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

/**
 * True while an input method editor (Chinese/Japanese keyboard) is composing. Enter during composition selects a
 * candidate and must never submit a form. Covers browsers that report keyCode 229 instead of isComposing (Safari).
 */
export function isImeComposing(e: ReactKeyboardEvent | KeyboardEvent): boolean {
  const native = 'nativeEvent' in e ? e.nativeEvent : e;
  return native.isComposing || native.keyCode === 229;
}
