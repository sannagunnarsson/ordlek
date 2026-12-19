# Ordlek – illustration brief

For an illustrator (or for us, drawing by hand) who adds word art and scenes to Ordlek.
Read with `docs/DESIGN.md`. The house style is set by what already ships:

- `src/components/scenes.tsx`: the six language scenes (Beijing hutong, Kyoto backstreet, Paris rooftops, Stockholm archipelago jetty, Andalusian patio, Italian coastal village). They are the fallback until finished artwork is registered (section 8).
- `src/illustrations/zh-*.svg`: the first curated word art (休/休息, 看, 会, 他/她/它).
- You can preview both at `/src/illustrations/gallery.html` with the Vite dev server running. It is a dev-only page.

## 1. Art direction

The look is a vintage language textbook printed on a risograph. Think ink-drawn figures, mid-century travel posters, and two or three spot inks on cream paper. Every picture has to **teach** something. Decoration alone doesn't earn a place.

- **Line:** a black ink line (`#1d1b17`, 1.6–2.4 px at the 320 px artboard) with a visible wobble. Lines start and end slightly heavier and never use perfect geometric primitives. Draw by hand, or apply the `ink` displacement filter from `scenes.tsx` (`feTurbulence` baseFrequency ≈ 0.04, scale ≈ 1.6).
- **Fill:** flat spot colours, slightly off-register (shift 1–2 px from the line, multiply blend), with riso grain (the `riso` filter). No gradients, glows, drop shadows or 3D.
- **Paper:** a cream ground (`#fbf6ea`, or the scene's sky ink) with a light speckle. The paper shows through, so don't fill every area.
- **Figures:** simple and human. Round heads, dot eyes, readable gestures, varied ages and builds. They are not stock "person icons".
- **Avoid:** emoji, clip-art, isometric 3D, AI-generated imagery, stock photos, random geometric "objects", and imagery that is unrelated to the word.

## 2. Palette per language (max 3 inks + black + paper)

| Language | Ink A | Ink B | Ink C | Sky/paper |
|---|---|---|---|---|
| Mandarin (zh) | vermilion `#cf4a2c` | slate grey `#6d7f8c` | persimmon `#ee9a3a` | `#f8ead8` |
| Japanese (ja) | indigo `#2f4f86` | ochre `#e2a23f` | – | `#f3ecdb` |
| French (fr) | zinc blue `#4f6d8f` | bordeaux `#8e2f45` | – | `#ebe7f6` |
| Swedish (sv) | pine green `#3c6e62` | falu red `#b8402e` | granite `#8f8a7a` | `#eaf0dd` |
| Spanish (es) | terracotta `#c4532f` | cobalt `#315e93` | golden `#e9aa35` (+ orange-leaf `#6f8a4a`) | `#f8ebd9` |
| Italian (it) | sea blue `#36758a` | olive `#718355` | lemon `#e6b94a` (+ stone `#c9b99a`) | `#f2efdc` |

Spanish direction: Andalusian courtyards, orange trees, terracotta walls, azulejo tiles, blue flowerpots, hard midday light. Italian direction: coastal villages, lemon trees, pale stone, sea-blue shutters, balconies and laundry, espresso bars, olive groves, vintage travel posters. Keep the two apart: Spanish is warm and red-earth with cobalt; Italian is pale, lemon and sea.

Character labels and radicals in word art always use **ink A** of that language. That way the colour itself teaches "this is the part to notice".

## 3. Composing word art

- **Concrete nouns** (茶, 狗, maison): draw the object *in use*, in a culturally right setting. For example, tea in a gaiwan or glass on a table, not a Western mug. One clear subject, at most one supporting prop.
- **Abstract verbs and grammar** (会, 想, 要, 觉得): draw a **situation** that only that word explains. 会 is a learned skill: a swimmer with a swim badge, and the example 我会游泳 is in the memory aids. Pair each one with an example sentence from the word's data.
- **Characters with readable components** (休 = 亻+木, 看 = 手+目, 好 = 女+子): show the components as small labels near the matching part of the drawing. Only do this for decompositions that are true (as in 说文解字). Invented mnemonics belong in `data/memory/*.json`, where they are labelled as invented, not in the picture.
- **Contrast sets** (他/她/它, 的/得/地, 二/两): put them side by side in one panel and share that file between the vocabulary ids.
- **Don't** illustrate function words without a situation (了, 吗, 的), numbers, or anything that would mislead. It's fine for a word to have no art.

## 4. Files, format, naming

- SVG, viewBox `0 0 320 240` (4:3). Under 25 kB. No embedded raster images, no external fonts. CJK labels use the system font stack, as in the existing files.
- Colours are hardcoded, because the file is rendered via `<img>` and inherits no CSS. Filters are allowed, but keep them inside the file.
- File name: `src/illustrations/<lang>-<romanised-word>.svg`, for example `zh-chi.svg` for 吃, `ja-inu.svg`, `fr-maison.svg`, `sv-fika.svg`.
- Register every file in `src/illustrations/registry.ts`, keyed by the exact vocabulary id (`zh:吃:verb`). Nothing is assigned automatically: if a word isn't in the registry, it shows no picture.

## 5. Alt text and "teaches"

Each registry entry needs:

- `alt.sv`/`alt.en`: what is *in* the picture, in under 125 characters, e.g. "En person vilar mot ett träd".
- `teaches.sv`/`teaches.en`: the one thing the picture teaches. It is shown as the caption, e.g. "休 = 亻 person + 木 träd".

Swedish is required. Don't machine-translate it; write it by hand or have it checked.

## 6. Licensing

- Only original work made for Ordlek. Choose CC BY 4.0 or "© Ordlek, all rights reserved", and record it in `credit` and `licence` in the registry.
- Third-party art is allowed only with a compatible licence (CC0, CC BY, MIT) that is recorded per file. Paid stock and AI image generators are not allowed.
- The old emoji set in `public/illustrations/` (Fluent Emoji, MIT, `LICENSE.txt`) is no longer referenced by the UI and can be deleted.

## 7. Prioritised word list (about 60)

The order is based on frequency in our data and the teaching payoff. Ids are exact vocabulary ids.

**P1 – Mandarin, components that teach (12):** `zh:好:adjective` (女+子), `zh:男人:noun` (田+力), `zh:女人:noun`, `zh:人:noun`, `zh:手:noun`, `zh:听:verb` (口+斤, show the ear and mouth), `zh:吃:verb`, `zh:喝:verb`, `zh:说:verb` (讠speech), `zh:想:verb` (相+心), `zh:爱:verb`, `zh:朋友:noun`.

**P2 – Mandarin, everyday situations (18):** `zh:茶:noun`, `zh:猫:noun`, `zh:狗:noun`, `zh:米饭:noun`, `zh:学校:noun`, `zh:医生:noun`, `zh:电话:noun`, `zh:孩子:noun`, `zh:雨:noun`, `zh:杯子:noun`, `zh:衣服:noun`, `zh:出租车:noun`, `zh:飞机:noun`, `zh:饭店:noun`, `zh:天气:noun`, `zh:走:verb`, `zh:睡:verb`, `zh:买:verb`.

**P3 – Mandarin, verbs and adjectives as situations (8):** `zh:等:verb`, `zh:穿:verb`, `zh:写:verb`, `zh:开:verb`, `zh:送:verb`, `zh:大:adjective`/`zh:小:adjective` (one contrast panel), `zh:热:adjective`, `zh:要:verb` (wanting vs needing, kept apart from 想).

**P4 – Japanese (10):** `ja:犬:noun`, `ja:雨:noun`, `ja:傘:noun`, `ja:駅:noun`, `ja:椅子:noun`, `ja:お茶:noun`, `ja:海:noun`, `ja:歩く:verb`, `ja:洗う:verb`, `ja:歌う:verb`.

**P5 – French (8):** `fr:maison:noun`, `fr:porte:noun`, `fr:main:noun`, `fr:pain:noun`, `fr:café:noun`, `fr:attendre:verb`, `fr:ouvrir:verb`, `fr:regarder:verb`.

**P6 – Swedish (4):** `sv:barn:noun`, `sv:dag:noun`, `sv:läsa:verb`, `sv:stå:verb`.

Before you draw, check each id with `grep '"id": "<id>"' data/vocab/<lang>.json`, because the vocabulary data changes over time.

## 8. Asset manifest (finished artwork wanted)

Folders: `public/illustrations/{landscapes,exercises,mascot,empty,achievements,vocab}/`. To ship a file, put it in its
folder and add one entry to `src/illustrations/assets.ts` (src, width, height, alt or `decorative`, credit, licence).
Components look assets up by key (`assetFor`, `<Illustration>`, `LangScene`, `Mascot`) and fall back to the built-in SVG,
so no component changes are needed. Vocabulary art keeps using `src/illustrations/registry.ts` (it needs `teaches`); its
`src` may point at `/illustrations/vocab/...`.

Format: WebP (lossy, q≈80) for painted or textured art, SVG for flat ink art, each with an `@2x` version for raster.
Budget: landscapes ≤ 120 kB, others ≤ 40 kB. Art direction for all files: sections 1–3 (riso inks, ink line, paper).

| File | Use | Size (1x) | Ratio | Transparency | Direction |
|---|---|---|---|---|---|
| `landscapes/{zh,ja,fr,sv,es,it}.webp` | Header band on Today (`LangScene`), cropped at the sides on phones | 1120×300 | 56:15 | No (paper/sky ground) | The language's place as in `scenes.tsx`; keep the top-left 40% and bottom-right corner calm (language picker and mascot sit there); key subject between 15% and 75% of the width |
| `mascot/{idle,happy,sad,thinking,wave,waiting,celebrate,win,streak}.webp` | Ordis reactions | 240×240 | 1:1 | Yes | The speech-bubble creature from `art.tsx`, same silhouette; body in a neutral cream so the language accent can stay in props; one clear gesture each |
| `empty/no-groups.webp` | No groups yet | 480×360 | 4:3 | Yes | Two figures at an empty table with a "reserved" card, inviting |
| `empty/no-public-groups.webp` | Discovery finds nothing | 480×360 | 4:3 | Yes | A notice board with one blank card and a pencil (create your own) |
| `empty/group-full.webp` | No free places | 480×360 | 4:3 | Yes | A full bench, one person waving from the next bench |
| `empty/request-pending.webp` | Membership request sent | 480×360 | 4:3 | Yes | An envelope on a doormat, door ajar |
| `empty/no-messages.webp` | Empty group chat | 480×360 | 4:3 | Yes | Two cups, one speech bubble still empty |
| `empty/no-opponent.webp` | No duel partner today | 480×360 | 4:3 | Yes | A chess-like word board with one side empty |
| `empty/no-matches.webp`, `empty/no-rankings.webp` | No completed duels / rankings | 480×360 | 4:3 | Yes | An unpainted podium; a blank scoreboard |
| `empty/no-words.webp`, `empty/nothing-due.webp` | Empty dictionary / nothing to repeat | 480×360 | 4:3 | Yes | An open notebook waiting; a tidy desk with a cup ("all done") |
| `empty/offline.webp` | Offline | 480×360 | 4:3 | Yes | A person reading on a ferry, no signal needed |
| `exercises/{flashcards,listening,sentences,grammar,mistakes,challenge}.webp` | Practice cards | 320×240 | 4:3 | Yes | One object-in-use per exercise: card stack, ear and radio, sentence strip, conjugation table on a blackboard, eraser, stopwatch |
| `achievements/{words-10,words-50,words-100,streak-7,streak-30,first-duel,week-win}.webp` | Milestone badges | 160×160 | 1:1 | Yes | Round enamel-pin badges, one ink plus accent, no text inside (labels stay in the UI) |
| `vocab/<lang>-<word>.svg` | Word art (section 7 list) | 320×240 | 4:3 | No | Sections 3–4 |

Missing today: all files above. The SVG fallbacks stay acceptable until replacements exist. No paid generation and no
unlicensed art (section 6).
