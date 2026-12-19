# Ordlek – illustration brief

For an illustrator (or for us, drawing by hand) who adds word art and scenes to Ordlek.
Read with `docs/DESIGN.md`. The house style is set by what already ships:

- `src/components/scenes.tsx`: the four language scenes (Beijing hutong, Kyoto backstreet, Paris rooftops, Stockholm archipelago jetty).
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
