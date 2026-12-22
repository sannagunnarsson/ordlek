# UX audit and redesign, iteration 7 (2026-12-22)

Method: 18 local test accounts in every state (new, mid-lesson, finished, waiting, challenged, long history, several languages),
33 pages and states at 390 × 844 and 1440 × 900, screenshots and measurements of the rendered app before any change. The findings
are expert judgement (heuristics, cognitive walkthroughs), **not research with users**. What still needs real users is listed last.

## Findings, by severity

| | Finding | What it cost |
|---|---|---|
| 1 | On Today the bottom navigation covered the answer field; seven blocks came before it | The day's main action was hidden |
| 1 | "Waiting for a verdict" was also shown when *you* had to judge your opponent's answer | Rounds stalled; nobody knew it was their turn |
| 1 | An unsent sentence was lost when leaving the page | Lost creative work |
| 1 | Practice opened in the language of the last session on the device, not the active one | French on Today, Mandarin on Practice |
| 2 | After finishing: XP 3 times, streak 4 times, duel status 3 times, then three new exercises | A finished day did not feel finished |
| 2 | Up to four large black objects per screen; every tile outlined | Nothing stood out |
| 2 | Practice: about 20 choices of equal weight in six card styles | Decision fatigue |
| 2 | Words: five rows of controls before the first word; translation missing on words marked as known | Slow to find a word |
| 2 | Profile: one page of 5,751 px; "Remove" beside everyday controls | Settings hard to find, easy to do harm |
| 2 | Same opponent listed twice; "Sentence: Written · Translation: Translated" | Hard to follow a round |
| 3 | The Members tab was cut off at 390 px; 58 small controls in a chat with six messages | |
| 3 | Percentages after one or two answers | Discouraging and meaningless |
| 3 | Body text was set in pixels | Ignored the reader's own text size |

## Decisions, and what was turned down

- **Today: a ticket that opens a full-screen lesson.** The alternative kept the exercise on the page. That saves one tap, but the
  keyboard, navigation, streak and duels keep competing with the word. The ticket answers "what now?" in one look.
- **A duel lives in its group.** Today links to it. The alternative, a copy on both pages, is what caused the repetition.
- **Practice: one recommendation, then closed categories that list their contents.** Tabs were turned down since they hide what
  the other tabs contain.
- **Navigation: five places on phones.** Progress is looked at, not worked in, so it moved under Profile.
- **Words: details beside the list on computers, over it on phones.** Opening inside the list pushed the other words away.

## Before and after

Images: `design/iteration-7/`. Page heights at 390 px wide (the screen is 844 px):

| Page | Before | After |
|---|---|---|
| Today, not started | 1,039 | 844 |
| Today, finished | 1,784 | 844 |
| Practice | 2,526 | 1,312 |
| Progress | 2,330 | 1,200 (first of three views) |
| Profile | 5,751 | 874 (settings on eight pages) |
| Group members | 2,521 | 844 (settings on their own page) |
| Words, 93 words | 6,628 | 7,502 (translations are no longer cut off) |

The first word of the day now takes one tap to reach where it took none. Onboarding has two steps instead of three.

## Checked

- 37 pages and states at ten sizes (320 × 568 to 1920 × 1080, one landscape): no sideways scrolling, no clipped controls.
- The same pages with doubled text size: no sideways scrolling. Contrast, names, headings, ids and target size on all of them.
- Loading, simulated slow phone: 6–10 kB more per page, one or two fewer requests on Today, Progress and Profile, one more on
  Groups (sentences that wait for you), no layout shift.

## Not checked

- Real phones: the on-screen keyboard, safe areas and the installed app are only simulated.
- Screen readers: structure and names are checked by script, not by listening.
- Real users. Worth asking first: is it clear that a duel needs a group? Do people find Progress? Is one extra tap before the
  lesson annoying on day 30?
