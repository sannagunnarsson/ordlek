# Ordlek design system

The source is the `inspo/` folder. Its recurring elements are ink-black type on soft paper colours, chunky pill shapes,
oversized numerals, quirky line-drawn characters, and a floating dark navigation bar. Ordlek uses one system, and each target
language swaps the palette, so a French day feels different from a Japanese one.

## Tokens (`src/styles.css`)

| Token | Value | Use |
|---|---|---|
| ink | `#1d1d1b` | Text, the "ticket" card, nav, primary buttons |
| ink-soft | `#4a4a45` | Secondary text (AA on every paper colour) |
| good / bad | `#2f7d4a` / `#b3362a` | Verdicts, always paired with an icon and words, never colour alone |
| radius | pill 999px, chunk 28px, soft 16px | Buttons and chips, cards, inner panels |
| font | Bricolage Grotesque (variable, self-hosted) | One family; personality comes from weight and size. CJK text switches to system CJK fonts (`.cjk`). |

Per-language palettes are set on `[data-lang]`: `paper`, `paper-deep`, `accent`, `second`, `deep`.

| Lang | Paper | Accent | Second | Header motif (line drawing) |
|---|---|---|---|---|
| sv | lime-tinted `#f3f7e6` | lime `#c6e35a` | sky | Forest, lake, sun |
| fr | lavender `#f5f2ff` | lavender `#9d8df1` | butter | Café table, cup, striped awning |
| ja | rice paper `#fbf8ec` | pale blue `#cfe2f4` | indigo | Mountain, wave, sun |
| zh | apricot `#fff5ea` | orange `#f29a4a` | jade | Hills, tea bowl, bamboo |

The palettes are `@theme inline`, so a nested `data-lang` element (for example a French group card on a Swedish page)
re-themes its own subtree.

## Signature elements

- **The ticket:** today's word sits on an ink card with notched edges (a CSS mask). Each daily word is a "ticket" you clear,
  and this is the one bold element on the page. Everything around it stays quiet.
- **Ordis:** a line-drawn mascot (`src/components/art.tsx`) whose mood changes (idle, happy, wave, thinking, sad). It appears in
  empty states and results, never as decoration on every card.
- **Navigation:** a floating ink pill at the bottom on mobile, and a left rail from `lg` upwards.
- **Big numerals:** streak, points and standings use oversized figures with small labels, as in the inspiration.

## Components (`@utility` classes)

`btn`, `btn-ink`, `btn-accent`, `btn-ghost`, `btn-quiet`, `field`, `label`, `panel`, `chip`. Tailwind v4 requires `@utility`
(not `@layer components`) for classes that are used with `@apply`.

## Accessibility rules

- Every input has a visible label. Errors are announced (`role="alert"`), and results move focus to the result text.
- Verdicts use an icon, a word and a colour together. Visible focus rings come from `:focus-visible`.
- `prefers-reduced-motion` reduces all animations and transitions to near zero.
- Text in the target language carries a `lang` attribute, so screen readers pronounce it correctly.
- Touch targets aim for 44px on mobile (not audited element by element).

## Copy

UI copy exists in Swedish and English (`src/lib/i18n.tsx`). Errors say what happened and what to do, in plain sentence case.
Automatic checks are named by how they work ("dictionary check", "exact match", "self-assessed", "judged by AI"), so a string
comparison is never called AI.
