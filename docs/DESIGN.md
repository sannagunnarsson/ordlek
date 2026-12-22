# Ordlek design system

Ink type on soft paper, one loud accent per language, line-drawn characters, and a ticket that is the day's lesson. The audit
and the reasoning behind the current design: [UX_AUDIT.md](UX_AUDIT.md).

## Rules

1. **One ink object per screen.** The ticket, or the one primary button when there is no ticket. Nothing else is black.
2. **One primary action per screen** (`btn-ink`, or `btn-accent` on the ticket), as low on the screen as the thumb.
3. **One surface level.** `surface` is flat white without an outline. Inside it: hairlines, or a `well`. Never a surface in a surface.
4. **Say a thing once.** Streak, points and duel status each have one place at a time.
5. **Rows say what is true now** ("Reminder at 18:00", "Waiting for Anton's sentence"), not what they contain.
6. **Optional things stay closed** until asked for (`Fold`, `Sheet`).

## Tokens (`src/styles.css`)

| Token | Value | Use |
|---|---|---|
| ink / ink-soft | `#1d1d1b` / `#4a4a45` | Text, the ticket, primary buttons / secondary text (AA on every paper) |
| good / bad | `#2f7d4a` / `#b3362a` | Results, always with an icon and words, never colour alone |
| radius | 22px surface, 28px ticket and sheet, 16px input and well, pill for buttons | |
| type | `h1` 28–38px, `h2` 20px, body 16px, `meta` 14px, never under 12px | Bricolage Grotesque; Chinese and Japanese use system fonts (`.cjk`). Everything is in rem, so the reader's text size applies |

Each language sets `paper`, `paper-deep`, `accent`, `second`, `deep` on `[data-lang]`; a nested `data-lang` re-themes its own part.
Logged out, Ordlek is lavender.

## Signature elements

- **The ticket:** the day's lesson. A picture of where the language lives, a perforation, and below it what to do. It is ink while
  there is something to do and turns to the accent colour when the day is done.
- **Ordis**, the speech-bubble mascot: on the ticket, in empty states and results. Not in page headers.
- **The duel is a conversation:** speech bubbles, mine to the right on ink, theirs to the left on white (`src/components/duel.tsx`).

## Components

| Part | Where |
|---|---|
| Buttons `btn-ink`, `btn-accent`, `btn-ghost`, `btn-quiet`, `btn-icon` (all at least 44px), `field`, `pick`, `chip` | `src/styles.css` |
| `Icon`, `Row`/`Rows`, `Fold`, `Sheet` (native dialog), `Switch`, `Meter` | `src/components/kit.tsx` |
| `Shell` (navigation, header), `LangSwitch`, `Segmented` | `src/components/ui.tsx` |
| `roundOf`: whose turn it is in a duel. The only place that decides it | `src/lib/round.ts` |
| `useDraft`: unsent text, kept on the device | `src/lib/draft.ts` |

## Navigation

Phone: Today, Practice, Groups, Words, Profile. Progress is reached from Profile and from the week on Today. The sidebar from
1024px also lists Progress. A lesson or practice session has no navigation, only its own way out.

**The language switcher** is in the header of every page that follows the language and always changes the same thing: the active
language. Words can *show* another language through its filter; that changes nothing else.

## Accessibility

- Text meets AA on every palette. Focus is always visible. Dialogs are native, so focus and Escape work.
- Results use an icon, a word and a colour. After an answer, focus moves to the next step and the result is announced.
- Text in the learning language has a `lang` attribute. Reduced motion turns animations off.
- Pages work at 320px and at doubled text size without sideways scrolling.

## Words

Short, plain, in the voice of a friend who knows languages. Buttons say what happens ("Translate Anton's sentence"). No blame for
a missed day. Texts for the redesigned parts: `src/lib/i18n/design.ts`; `fill()` handles the Swedish genitive ("Max mening").
