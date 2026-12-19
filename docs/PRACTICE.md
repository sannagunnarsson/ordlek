# Practice centre ("Öva")

Everything here is additive: practice never writes `daily_words`, `daily_assignments`, `day_completions`, `score_events`,
`matches` or `translations`, and never changes the streak. Competitive points are untouched; practice only earns a little
XP (see below).

## Spaced repetition

- Library: [`ts-fsrs`](https://github.com/open-spaced-repetition/ts-fsrs) 6.0.1, MIT licence. No network, no paid service.
- Wrapper: `shared/srs.ts` (pure; `reviewCard(card, grade, now)`; the clock is injected, fuzz is off, so schedules are
  reproducible). Persistence: `server/services/srs.ts` (`srs_cards`, `srs_reviews`).
- Algorithm: FSRS-6 (not the library default FSRS-7, which stores a second stability value our table has no column for).
  Default FSRS-6 weights; `desiredRetention` 0.9; learning steps 1 min, 10 min; relearning step 10 min; maximum interval
  365 days (a learner's vocabulary should come back at least yearly).
- Grades: 1 Again, 2 Hard, 3 Good, 4 Easy. "Recalled" means grade >= 2.
- One card per user x word x direction: `target_meaning`, `meaning_target`, `hanzi_pinyin` and `pinyin_hanzi` (Mandarin),
  `kanji_reading` (Japanese words that contain kanji). Cards are created when the word is first graded as a flashcard or
  added with `POST /api/practice/cards`; typed/auto-graded exercises only update cards that already exist
  (correct = Good, wrong = Again).
- Retention indicator (Progress page): of the reviews in the last 30 days made on cards that were already in the review
  state, the share graded Hard or better. Shown per language, only from 5 reviews up.

## Sessions

`POST /api/practice/sessions` generates the exercises on the server and stores them with their answers in
`practice_sessions.items`. The client receives items without answers and without word ids (ids contain the lemma).
Flashcard backs are fetched on flip (`/reveal`). All grading happens in `shared/answer-check.ts`:

| objective | accepts |
| --- | --- |
| meaning | a gloss in the learner's translation language, falling back to English; small typos |
| recall | exact Hanzi/kanji (or traditional form); pinyin/kana only when the exercise allows it; French/Swedish: the word or a listed form, accents optional (noted) |
| reading | pinyin with exact tones (tone digits allowed), tone-insensitive only if the exercise says so; kana |
| tones | every syllable's tone exactly |
| characters | exactly the expected characters; a homophone is never accepted |

Sources: today's answered words, met words, difficult words (lapses + wrong answers + wrong/revealed daily words),
favourites, known words, level vocabulary (the only source that can contain unseen words), word class, a collection, due
cards, explicit ids. Today's still-unanswered daily words are excluded from every source, from distractors and from card
creation, so their meaning cannot leak. Small selections shrink the session (`shrunk: true`); an exercise that cannot be
built from the words (no example sentence, fewer than 3 matchable words) answers 409 `no_items`.

## XP

`practice_session`: 5 XP for a finished session with at least 5 answered words, at most 3 per day
(`ref = <day>:<n>`, idempotent). It is XP only (levels), never competitive points.

## Endpoints (all under `/api/practice`, login required)

`GET overview?lang` · `POST sessions` · `POST sessions/:id/answer|reveal|finish` · `POST cards` · `GET cards/:vocabId` ·
`POST review` · `GET|POST collections`, `GET|PATCH|DELETE collections/:id`, `POST collections/:id/items`,
`DELETE collections/:id/items/:vocabId` · `GET|PUT goal` · `GET stats`.
