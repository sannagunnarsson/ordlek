# Iteration 3 — implementation contracts

Shared ground rules for the agents working in parallel. Keep this short and current.

## Ground rules
- Real data lives in `ordlek.db`. Never open it for writing, never point a server at it, never create test accounts in it.
  Test against your own copy: `cp /private/tmp/claude-501/s/128586687362/scratchpad/real-copy.db <scratch>/<agent>.db`
  (test user `langtnamn_utan_mellanrum` / `ordlek-local-test-1`, or register new users in your copy).
- The user's dev server (Vite 5173 → API 8790) uses the real DB. Do not use it for testing.
  Isolated stack: `DATABASE_URL=file:<copy> PORT=<api> node server/node.ts` and
  `ORDLEK_API=http://localhost:<api> ORDLEK_WEB_PORT=<web> npx vite --bypass-lock`. Startup can take 1–3 min (iCloud).
  Ports: A api 8901/web 5181 · B 8902/5182 · C 8903/5183 · D 8904/5184. Stop what you start (by PID/port).
- Migrations: `server/migrations/004_practice.sql` holds every new table (srs_cards, srs_reviews, practice_sessions,
  practice_answers, word_favorites, word_notes, memory_aids, saved_memory_aids, practice_collections(+_items),
  practice_goals, vocabulary.senses). Do not edit it. If you truly need schema changes, add an additive
  `005_<area>.sql` (write it in scratch, validate with sqlite3, then move it in — the user's dev API applies migrations
  on restart).
- UI strings: add keys only to your area file `src/lib/i18n/{practice,input,lexicon}.ts` (en + sv, Swedish first-class,
  sentence case, correct plurals via `n()`). Don't edit `src/lib/i18n.tsx` except to add a CountNoun if needed.
- Machine is memory-starved (98% disk, iCloud Desktop). Run targeted `npx vitest run tests/unit/<yours>.test.ts`, and
  `NODE_OPTIONS=--max-old-space-size=3072 npx tsc -b` (retry if killed: exit 137). No full `vite build` — D does that.
- Practice must never write daily_words, daily_assignments, day_completions, score_events, matches, translations.
- No paid APIs, no runtime AI calls when opening a word, no unlicensed assets. Verify licences before adding data/deps.
- Personal notes (word_notes) are returned only to their owner.
- Enter in any text field: `if (isImeComposing(e)) return;` from `src/components/input/composition.ts` first.

## File ownership
- **A — visual identity, illustrations, memory aids, dictionary**: `src/components/{art,scenes,play,memory}.tsx`,
  `src/illustrations/**`, `public/illustrations/**`, `src/pages/Words.tsx`, `server/routes/lexicon.ts`,
  `server/services/lexicon.ts`, `data/memory/**`, `data/vocab/overrides/**`, memory/senses seeding in
  `server/scripts/seed-lib.ts`, `/dictionary*` handlers in `server/routes/play.ts`, illustration tokens in
  `src/styles.css`, `docs/ILLUSTRATION_BRIEF.md`, `src/lib/i18n/lexicon.ts`, `tests/unit/lexicon*.test.ts`.
- **B — practice centre, flashcards, SRS, progress**: `src/pages/Practice.tsx`, `src/components/practice/**`,
  `server/routes/practice.ts`, `server/services/{practice,srs}.ts`, `shared/{srs,practice,answer-check}.ts`,
  `shared/progression.ts` (XP kinds), nav item in `src/components/ui.tsx`, route in `src/App.tsx`,
  practice parts of `src/pages/Progress.tsx` / `src/components/StatsBlock.tsx`, `src/lib/i18n/practice.ts`,
  `tests/unit/{practice,srs,answer-check}*.test.ts`, `package.json` (ts-fsrs).
- **C — Chinese/Japanese input**: `src/components/input/**`, `shared/ime/**`, `scripts/ime/**`, `public/ime/**`,
  `server/routes/input.ts`, `SentenceWriter` in `src/pages/Today.tsx`, script validation in
  `server/services/sentences.ts`, `src/lib/i18n/input.ts`, `tests/unit/ime*.test.ts`, `package.json` (wanakana).
- **D — integration testing and review**: reads everything; fixes only integration seams, reports the rest.

## Interfaces between areas
- `GET /api/lexicon/:id` (A) → `{ senses, memoryAids[], note:{note,mnemonic}|null, favorite, savedAids[], srs[],
  history[], mistakes[], related[], similar[], personalExamples[] }`. Meaning-revealing parts are withheld for
  today's unanswered words (same rule as `/dictionary/:id`).
  `PUT /api/lexicon/:id/note {note, mnemonic}` · `PUT|DELETE /api/lexicon/:id/favorite` ·
  `PUT|DELETE /api/lexicon/:id/aids/:aidId` (save a shared aid).
- `<MemoryAids vocabId lang initiallyOpen={false} />` in `src/components/memory.tsx` (A): the
  "Så kommer du ihåg ordet" section, collapsed by default; B renders it on the flashcard back and as a hint.
- `POST /api/practice/cards {vocabIds[], directions?}` (B): add words to flashcards (dictionary "Lägg till i
  flashkort"). `GET /api/practice/cards/:vocabId` → per-direction `{direction, due, state, reps, lapses, lastReview}`.
  Practice page accepts `/practice?words=<id,id>` ("Öva valda ord") and `?source=…`.
- `srs_cards.direction`: `target_meaning`, `meaning_target`, `hanzi_pinyin`, `pinyin_hanzi`, `kanji_reading`.
- `<TargetTextInput lang value onChange onSubmit? tiles? ... />` in `src/components/input/TargetTextInput.tsx` (C):
  IME-safe input with modes Pinyin/Hanzi/Ordbrickor (zh) and Romaji/Kana/Ordbrickor (ja); plain field for fr/sv.
  `value` always holds confirmed text only. B uses it for typed target-language answers once it exists.
- `shared/answer-check.ts` (B) grades by objective: meaning (valid Swedish/English gloss), recall (Hanzi, or pinyin
  when the exercise allows it), tones (exact tones), characters (exact characters). A homophone is never accepted
  just because its pinyin matches.
