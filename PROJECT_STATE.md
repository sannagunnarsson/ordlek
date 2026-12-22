# PROJECT_STATE — Ordlek (social language learning)

Concise state for future sessions. Keep it short; update when decisions change.

## Key decisions
- **Stack**: React 19 + TS + Vite + Tailwind v4 (frontend, `src/`); Hono API in TS (`server/`); libSQL/SQLite via `@libsql/client` (local file in dev, Turso free tier in prod). Pure game logic in `shared/` (unit-tested with Vitest). Playwright for e2e.
- **Why not Supabase**: all authoritative logic (scoring, matchmaking, appeals) lives in testable TS instead of plpgsql; runs locally with zero accounts/Docker; free deploy (Vercel Hobby + Turso) without Supabase's 7-day inactivity pause. Realtime chat = short polling (fine at friend scale).
- **Auth**: own username/email/password, Node `scrypt`, random session token in httpOnly cookie, only its SHA-256 hash stored. Email never exposed via API.
- **AI**: provider-independent layer `server/ai/` (`none` | `openai`-compatible [Gemini free tier, Groq, OpenRouter, Ollama] | `anthropic`). Without AI: word answers use deterministic gloss matching (labelled as such); sentence translations go to **author review** + manual admin resolution; grammar check shows "unavailable". Never presented as AI.
- **Days**: user daily words keyed by user's local date (user timezone). Group game day keyed by group timezone.
- **Matchmaking**: per group-day, lazily created; eligible = members joined before the day started & active in last 7 days; grouped by target language; pairs, one 3-player rotation for odd counts; deterministic seeded shuffle minimizing recent repeats. Late joiners → next day (solo meanwhile).
- **Scoring**: per sentence, translator correct → translator +1, else author +1. `score_events` with UNIQUE keys ⇒ idempotent; appeals add reversal rows. No points for no-shows.
- **XP** separate from points: `xp_events` UNIQUE(user, kind, ref) ⇒ no farming.
- **Design**: inspo = cream paper, ink black, chunky pill shapes, line-drawn quirky mascots, floating dark bottom nav, big numerals. Per-language accent themes (see `docs/DESIGN.md`).

## Status (2026-12-18)
All seven phases are built. Nothing has been committed, deployed or published. Run, test and deploy instructions are in README.md.

### Verified
- `tsc` is clean, Vitest passes 49/49, and the build succeeds. Playwright passes 4/4 on desktop and mobile, against the production build with CSP on.
- Manual browser walkthrough with two users covered:
  - onboarding, the placement test, and daily words (dictionary check and self-assessment);
  - sentence check (word detected in an inflected form), sending the sentence, and the streak;
  - group creation, invite and join, the matchmaker re-planning after a late join, hidden answers until submit, author review and points;
  - chat, plus mobile layouts.
- QA review (subagent) findings fixed:
  - dictionary detail, search and known-toggle no longer leak today's unanswered words;
  - self-assessment locks in the answer before the meaning is shown;
  - the AI "mistakes" list renders instead of crashing;
  - translation and appeal writes are atomic and race-safe;
  - rate limits use the real client address (`TRUST_PROXY`), login is timing-safe, and lockout needs address plus account;
  - the body-size limit is streamed, a CSP is sent, and a malformed Origin is rejected;
  - private profiles are found only by exact username;
  - played counts include only submitted translations;
  - the service worker no longer re-caches after logout.

### Not verified / needs external config
- AI grading with a real provider. It was tested only with a fake provider in unit tests; no keys are configured.
- Offline behaviour of the service worker. The code is reviewed, but airplane mode hasn't been tested.
- Deployment to Turso or a Node host.

### Known limitations / next steps
- Daily reminders need push keys, `CRON_SECRET` and a scheduler (iteration 6, docs/DEPLOY.md).
- No email verification or password reset.
- In a two-person group without AI, a disputed appeal can only end by concession; otherwise the original verdict stands.
- Gloss quality depends on the sources. There are no Swedish glosses for fr/zh (self-assessment covers this). Japanese conjugation of rare irregular verbs is unverified.
- Review the CC BY-SA ShareAlike obligations before a public launch (docs/DATASETS.md).
- Chat uses 5-second polling, which is fine at friend scale.

## Second iteration (2026-12-18): UX, visual identity, pedagogy

**Bugs fixed**
- Daily page always showed "Något gick fel. Försök igen.": a stray screen-reader line rendered `err('')`. Removed; load failures now name what failed and offer a retry.
- Daily page claimed "Dagen är klar" for Mandarin after only French was done: `/today.completed` is now per language. The streak stays any-language (`streakToday`), and a duel opponent never affects it.
- Profile overflow at 390px (509px wide): flex children lacked `min-w-0`, and long usernames break at `_`/`.` (`BreakableName`). No global clipping.
- Dictionary search: language-aware matcher in `shared/search.ts`. It handles pinyin with or without tones and numbered (`hui`, `hui4`, `HUI`), ü/v, kana↔romaji, French accents, Swedish å/ä/ö kept distinct, translations, and Swedish inflections (`kan` → `kunna`). Tests: `tests/unit/search.test.ts`, `tests/unit/iteration2.test.ts`.
- Localization: plurals via `Intl.PluralRules` (`n()`, `noun()`), "Vecka 51", "Jag kan redan ordet", "Träffsäkerhet i ord/översättningar", stray "sv" removed.

**Daily flow** (`src/pages/Today.tsx`): four steps, Lär dig → Skapa → Duell → Resultat. The step bar marks each step done, waiting or locked, and the page opens on the first open step.
- Learn: one ticket at a time with a three-word selector; details sit behind "Mer om ordet".
- Create: shows the challenge as the opponent will receive it.
- Duel: opponent card with avatars, weekly points and a round timer. States: your turn, waiting, pending, appeal, finished, no group, alone in group, no compatible opponent.
- Results: a checklist where the duel is optional, plus XP, streak, level, and practice as an optional extra.
- Language switcher in the scene header; week strip from `day_completions`.

**Visual identity**
- `src/components/scenes.tsx`: an original scene per language with `--scene-*` tokens:
  - sv: forest, falu-red cottage, lake.
  - fr: café awning, balconies, navy/burgundy.
  - ja: woodblock wave, mountain, seasonal branch.
  - zh: ink hills, pavilion, lantern, jade/terracotta.
- `SituationArt`: small scenes for abstract words, chosen deterministically from the gloss; returns nothing when no scene fits.
- The mascot has 9 moods; motion respects reduced-motion settings.

**Social and progress**
- Group home: invite card for one-member groups (share sheet or copy), this week's top 3, last week's winner, today's duels.
- `/stats` adds `weeklyWords` (8 weeks) and `recentMatches` (last 10, won/lost/pending from current evaluations).
- Progress page: total XP shown apart from XP to the next level, words per week, words per language, calendar month labels, recent duels, milestones. Everything comes from stored rows.

**Data and pedagogy** (see docs/DATASETS.md)
- Swedish glosses come from sense-checked Wiktionary translation tables (`wiktionary-trans`, CC BY-SA). Coverage: zh 63%, fr 85%, ja 62%.
- Up to 3 examples per word, chosen for the learner's level from Tatoeba. Chinese is segmented with CC-CEDICT, so 会 inside 演唱会 no longer counts. A content filter applies. HSK1 对 now gets 你说的对。
- Pinyin (zh) and furigana ruby (ja) come from Tatoeba transcriptions. The toggle (`src/components/reading.tsx`) is remembered per device.
- 72 zh headword readings were corrected (要 yào, 说 shuō).
- Migration `003_bank_refresh.sql`: on reseed, outdated practice sentences are retired, not deleted, so answered history survives.
- `example` now also carries `examples[]`; the API never sends example translations before the word has been attempted.

**To apply to an existing database:** run `npm run db:seed` (applies migration 003, upserts vocabulary by id, keeps users' progress). This was tested on a copy of the dev database, not on `ordlek.db` itself.

**Known limitations**
- French homographs (être as noun vs verb) can share examples.
- Swedish translations of examples are sparse (zh HSK1 24%); the app shows the English translation with a note.
- Pinyin has no tone sandhi.
- Some Swedish glosses are wrong (about 3% of the most common words, e.g. 点 → komma).
- The project sits in iCloud-synced Desktop on a disk that is 98% full. macOS stalls file reads, which slows builds and tests and gets processes killed. Moving the project out of Desktop or freeing space fixes this.

## Third iteration (2026-12-18)
See `docs/ITERATION3_CONTRACTS.md` for the plan, file ownership and API contracts.

### Agent A – illustrations, memory aids, dictionary
- Art is now curated only: `src/illustrations/registry.ts` (keyed by vocab id) plus hand-made SVGs (休息, 看, 会, 他/她/它). The emoji set in `public/illustrations/` is no longer used, and automatic image assignment is removed. `vocabulary.illustration` is still sent by the API but ignored.
- `LangScene` redrawn in a risograph/ink style (hutong, Kyoto machiya, Paris roofs, Stockholm jetty). Style rules and a list of about 60 words needing art: `docs/ILLUSTRATION_BRIEF.md`. Dev preview: `/src/illustrations/gallery.html`.
- Memory aids: `data/memory/{zh,ja,fr,sv}.json` (106/6/5/4), hand-written. Invented mnemonics are labelled. Only 3 etymologies (休, 看, 男) are `verified`, cited to 说文解字. Seeded idempotently by `seedLexicon` on every start.
- Senses and data fixes: `data/vocab/overrides/zh.json` (from CC-CEDICT). Multiple senses with examples mapped to senses: 对, 会, 要, 在, 给, 说, 想, 到, 下, 好, 就, 是, 看, 来, 去, 有. Reading/gloss fixes: 着 zhe, 地/得 de, 吗/呢/吧 particle glosses.
- Swedish examples: `data/vocab/overrides/sv-examples.json` (172 Tatoeba sentence pairs, built by `scripts/vocab/build-sv-examples.mjs`).
- Dictionary (`/words`) gains: a favourites filter, favourite and note controls, a "Så kommer du ihåg ordet" section, next review, history, mistakes, related and similar words (with the reason shown), a collapsible list of sources, and multi-select with "Öva valda ord" and "Lägg till i flashkort". API: `server/routes/lexicon.ts` + `server/services/lexicon.ts`. Notes are visible only to their owner. While today's word is unanswered, its meanings stay hidden. Tests: `tests/unit/lexicon.test.ts`.

### Agent B – practice centre "Öva", flashcards, spaced repetition
- `/practice` (nav item "Öva"). Exercises: flashcards, scheduled review, match, written translation (both directions), gap-fill, sentence building, Mandarin tones, character choice among homophones, listening and dictation (speechSynthesis; hidden when the device has no voice for the language), a 90 s timed challenge and mixed mode. Sources: today, studied, difficult, favourites, known, level, word class, collection, due cards, explicit ids (`?words=`). Session sizes 5/10/20/30; small sets shrink with a notice.
- Scheduling: ts-fsrs 6.0.1 (MIT), FSRS-6, retention 0.9. One card per user, word and direction (target_meaning, meaning_target, hanzi_pinyin, pinyin_hanzi, kanji_reading); full review history in `srs_reviews`. Details: `docs/PRACTICE.md`.
- Grading by objective in `shared/answer-check.ts`: homophones are never accepted, and tones and characters must be exact.
- Isolation: practice never writes daily words, streak or competitive scores. XP: `practice_session` 5 XP, at least 5 answers, at most 3 a day. Today's unanswered words are excluded everywhere.
- Progress page: cards reviewed, due, difficult words, recent sessions, accuracy, retention, daily card goal.

### Agent C – Chinese and Japanese input
- `TargetTextInput` (`src/components/input/`): Pinyin / Hanzi / Ordbrickor for zh, Romaji / Kana / Ordbrickor for ja. IME-safe: Enter never submits while composing. The value holds confirmed text only.
- Offline pinyin→hanzi engine built on CC-CEDICT plus HSK/Tatoeba frequency (`public/ime/zh-pinyin.tsv`, 235 KB gzip, lazy-loaded). Romaji→kana via wanakana (MIT); kana→kanji from JMdict (`public/ime/ja-kanji.tsv`). Bump `VERSION` in `src/components/input/dicts.ts` when rebuilding (the service worker caches these files).
- The daily sentence writer uses it. The server rejects zh sentences without Han characters or with unconverted pinyin, and ja sentences without kana/kanji.

### Verification
- 156 unit/API tests, typecheck and production build pass. Agent D's browser run on an isolated DB copy passed all 11 checks: pinyin without a Chinese keyboard, synthetic composition events don't submit, switching modes keeps text, flashcard scheduling persists after reload, practice leaves daily data and scores unchanged, notes are private, small collections work, the daily flow works end to end with no meaning leaks, 320/390 px layouts, scenes render, and Swedish plurals are correct.
- Not verified: native IMEs and on-screen keyboards on real devices, the word-tile UI, memory-aid editing and favourites in the browser.

### Known limitations
- Only 4 curated word illustrations exist; the rest await an illustrator (see the brief). Memory aids are thin outside Mandarin.
- Swedish glosses are missing for some words, so English appears in match exercises and related-word lists.
- The server only blocks pinyin syllables, not other Latin text, in zh sentences (e.g. "我有 a friend" is accepted).
- No abbreviated or fuzzy pinyin, and no Japanese phrase conversion. No grammar exercises yet.
- Words met only in practice don't appear in the dictionary, and practising an unseen word doesn't mark it as seen.

## Fourth iteration (2026-12-19): UX refinement, learning quality, Spanish/Italian, community groups

Spec: `docs/ITERATION4_SPEC.md`. Work split and shared contracts: `docs/ITERATION4_CONTRACTS.md`.

### What changed
- **Bug fixes:** duplicate memory aids on flashcards (来), mobile flashcard overlap (dedicated immersive practice layout, grade bar no longer covers content), 对 senses ordered by the entry's word class, Swedish terminology (Svit, Flashkort, Öva, Ordförråd, Ordbok, "Dags att repetera", "mätord").
- **Öva:** recommended session with one-click Start near the top, quick shortcuts, categories, collapsible "Anpassa träningspass" that remembers choices.
- **Flashcards:** minimal front, "Mer om ordet" for details, real FSRS intervals on Igen/Svårt/Bra/Lätt, results screen, "Repetera mina misstag" that gives no XP and writes nothing to the FSRS schedule.
- **Grammar exercises:** article, gender, conjugation, plural, adjective agreement (`shared/grammar.ts`).
- **Spanish and Italian:** 5,000 lemmas each (FrequencyWords CC BY-SA 4.0, Wiktionary via kaikki CC BY-SA/GFDL, Tatoeba CC BY 2.0 FR), forms table `vocab_forms`, sign-up/onboarding/placement, accent bar, accent-aware answer checking (a missing accent is a minor note unless it changes the word, e.g. sí/si), regional alternatives. CEFR levels are *estimated* from frequency and labelled as such.
- **Dictionary:** tabs (Översikt, Exempel, Grammatik, Minnesregler, Min aktivitet), related-word groups (synonyms, easily confused, "Andra ord med X"), clickable example sentences, `/words?open=<id>`.
- **Input:** pinyin phrase-first candidates (wo lai → 我来), simpler beginner view, AccentBar for es/it/fr.
- **Visuals:** es (patio) and it (coast) themes and scenes, illustration manifest `src/illustrations/assets.ts`, empty asset folders under `public/illustrations/`, brief of missing assets in `docs/ILLUSTRATION_BRIEF.md`.
- **Community groups (section 17):** public/private groups, Mina grupper / Upptäck / Skapa grupp, discovery filters, random join, owner/moderator/member roles, join requests, bans, blocks, reports (site review needs `ORDLEK_ADMINS`), rate limits, capacity enforced atomically, chat replies/reactions/unread, per-group weekly leaderboards. Existing groups stay private (migration 006 sets visibility = private).

### Migrations
- `005_languages.sql`: rebuilds `user_languages` so its CHECK allows es/it (rows copied unchanged); adds `vocab_forms`.
- `006_groups.sql`: group visibility/capacity/level range/join policy, join requests, bans, user blocks, message replies, unread tracking, report targets.
- Both applied to a copy of the real database: every row count unchanged, `integrity_check` ok, `foreign_key_check` clean, both groups still private.

### Verification (2026-12-19)
- `tsc --noEmit` clean, 21 test files / 246 tests pass, `vite build` ok.
- Browser review on an isolated copy of the real database (separate ports, test accounts only), at 375 and 320 px: Öva recommendation and flashcard session (zh), dictionary entry 会 with related words, Spanish daily words and answer checking, groups list/discover/duel/leaderboard/chat. No horizontal overflow at 320 px on Idag, Öva, Ordbok, Grupper, a group page, Framsteg or Jag.
- API checks: group discovery never returns private groups or emails; a non-member gets 403/404 for a private group's page, messages, day view and direct join; language rule (409 `language_mismatch`), capacity (409 `group_full`), random join with nothing suitable (404, no group is created).
- Fixed during review: derived synonyms now require the same word class (会 "can" no longer lists 罐 "a can"); a word no longer appears in both Synonyms and Easily confused; duel card labels who writes for you and who translates your sentence (the same person was shown twice without explanation); group tabs fit on phones; long attribution URLs wrap on Jag.

### Coverage
- Spanish, Swedish meaning by level: A1 93%, A2 90%, B1 86%, B2 80%, C1 76%, C2 72%. Examples with Swedish translation: A1 88%, A2 74%, B1 56%, B2 40%, C1 28%, C2 23%.
- Italian, Swedish meaning: A1 88%, A2 83%, B1 79%, B2 73%, C1 67%, C2 65%. Examples with Swedish translation: A1 89%, A2 74%, B1 57%, B2 41%, C1 32%, C2 26%.
- Swedish example translations for existing languages: fr A1 68→88%, A2 41→80%, B1 21→64%; zh HSK1 34→70%, HSK2 15→56%, HSK3 10→37%; ja N5 25→76%, N4 12→53%.
- Missing Swedish meanings fall back to English and are marked as such.

### Manual configuration
- Restart the dev server once to apply migrations 005/006 (back up `ordlek.db` first).
- `npm run db:seed` fills `vocab_forms` for es/it (inflected-form lookup).
- `ORDLEK_ADMINS=user1,user2` in `.env` enables the site report review tab.

### Known limitations
- Not verified: native IME and real devices, screen readers, reduced-motion preference, Italian practice in the browser.
- Function words (yo, de, el, io, ci, ne, muy) are not flashcards; Italian reflexive flag is sparse; some machine-derived glosses are wrong (e.g. "beluga" for hus).
- An author cannot write a different sentence per group (one sentence per word and day).
- Blocking a user does not change matches already made for today.
- Chat polls every 5 seconds.
- Group page tabs scroll horizontally on narrow phones.
- The meaning language (`translationLang`) defaults to English even when the interface is Swedish; users change it under Jag.

## Fifth iteration (2026-12-19): quality assurance, linguistic accuracy, UX refinement
Branch `iteration-5` (from `iteration-4`); not committed or merged yet. Backup before migration 007: `~/ordlek-backups/<timestamp>-pre-iter5/ordlek.db` (integrity ok, 3 users, 9 user_vocab, 18 xp_events).

### Root causes and fixes
- **Answer evaluation** (`shared/evaluate.ts`, one evaluator for daily words, practice and placement). 她 → "her" was rejected because only the flat gloss list was compared. Now there are generic pronoun-case pairs (en, sv), and inflection variants are accepted as correct for zh/ja (no case or number) and as "almost" for inflecting languages. 对 → "yes" was missing from CC-CEDICT. It is now in the curated `data/vocab/accept.json` (46 entries across 6 languages, each with a note), and every curated sense counts in isolated recall. Verdicts: correct, correct_alternative, almost, incorrect, review (contextual answers that match another sense). No per-word code exceptions.
- **Evaluation reports**: migration `007_evaluation_reports.sql` (additive). `POST /api/evaluation-reports` (rate limited, one per user+word+exercise+answer); `GET /api/admin/evaluation-reports` (site admins only). Reports never change statistics.
- **Examples match the taught sense**: `vocabOut` picked the first stored example regardless of sense. Now it orders by sense (`exampleOrder`). Examples of another sense are labelled ("Example of another meaning: …"), including unlisted examples whose translation fits only another sense.
- **Easy to mix up (zh)**: the 'sound' relation compared toneless pinyin and always said "other tones". Now: `homophone` (identical normalised reading), `tone` (same syllables, different tone), `shape` (shared component).
- **Duel states**: one-member groups showed "Challenge sent". The sentence now shows "Sent to {name}" or "Saved", the duel is optional, and the streak depends only on words plus your own sentence. No points without an opponent.
- **Daily words**: after the third answer the page jumped to Create and hid the last feedback. Learn now stays open until "Write today's sentence" is pressed.
- **Groups**: new groups are private by default, and making a group public needs a confirmation checkbox. Random join is disabled with a reason (`GET /api/random-group/availability`), and the server still re-checks on join. Activity buckets are today/week/month/inactive. The tab bar uses an equal-width grid (no clipping at 320 px) with arrow-key navigation.
- **Practice**: no duplicate options, no distractor that is also a meaning of the target (listen, gap, characters, match). The gap hint shows the first letter when the blank is the base form. Quick start is adaptive ("Quick round: 3 cards"). Mobile uses a grid instead of horizontal scrolling. The touch hint no longer mentions the space bar.
- **Mobile**: the floating nav and page padding respect `env(safe-area-inset-*)`, and `scroll-padding-bottom` keeps focused fields above the nav.
- **Stats**: every percentage shows its counts ("2 of 3 correct"), taken from stored rows.
- **Round timer**: `msUntilNextDay` ignored DST, so it was an hour off on change days. It is now exact (23 h / 25 h days).
- **Performance**: React, react-dom and the router moved to a `vendor` chunk (81 kB gzip) that stays cached across app updates. App entry is 47 kB gzip; routes were already lazy.

### Verification (2026-12-19)
- `tsc -b --noEmit` clean. `vitest run`: 25 files, 312 tests pass. `vite build` ok.
- New tests:
  - `evaluate.test.ts`: evaluator, example sense ordering and labels.
  - `exercise-quality.test.ts`: every mode × fr/zh × small vocabularies × 4 seeds.
  - `iteration5.test.ts`:
    - API: 她/对 daily answers, reports, availability reasons, one-member group.
    - Matchmaking: group sizes 1/2/3/5/10/30.
    - Dates: DST in Stockholm, New York and Tokyo.
  - `vocab-audit.test.ts`.
- Browser (built-in browser, isolated copy of the DB on ports 8917/5197, two QA users, sv and en UI):
  - Answers: 她 "her" correct; 对 "yes" correct_alternative with report link; first 对 example is the "towards" sense, and "right" examples are labelled. A report is stored in the copy.
  - Today: solo day shows "Sentence saved", "Not in a group", streak 1.
  - Practice: quick start "Snabbrunda: 3 kort"; mistake review runs.
  - Progress: "67 %, 2 av 3 rätt" matches the stored answers.
  - Layout: no horizontal overflow on the tested pages at 320/360/390/430/768/1024/1440. One overflow found at 768 on Discover was fixed.
- The real DB was never written by QA (3 users, 9 user_vocab, 18 xp_events after QA; only migration 007 was applied).

### Linguistic audit
`docs/LINGUISTIC_AUDIT.md`, `scripts/vocab/audit.mjs`. The audit is sample-based: 300 of ~22,000 entries (50 per language, ~1.4 %), and the Japanese sample is not frequency-based. Findings are recommendations; vocabulary data files were not changed except `accept.json`.

### Not verified / limitations
- Native device behaviour (real iOS/Android safe areas, IME, screen readers): only emulated viewports were tested.
- Matchmaking for groups of 10/30 is tested as a pure function, not with 30 live sessions.
- accept.json entries are the reviewers' own language knowledge, not native-speaker checked.
- Lighthouse/PWA audits and offline flows were not re-run this iteration.

## Turso preparation (2026-12-20, uncommitted)

Runbook: `docs/TURSO.md`. Backup before changes: `~/ordlek-backups/20261220-132713-pre-turso/ordlek.db` (integrity ok, counts match).

### What changed
- `server/db.ts`: `resolveDbConfig` (DATABASE_PROVIDER local|turso, no silent production fallback), `describeDb`, `redactSecrets`, and `deleteRows`, which applies ON DELETE rules when FKs are not enforced. Used in account, group and collection deletes.
- `server/node.ts`: logs provider and host only. Exits with a redacted error on bad config. Refuses to start against an empty remote database unless `ORDLEK_INIT_EMPTY_DB=1`.
- Migration 008 `app_meta`: startup skips the lexicon re-seed when the data hash is unchanged. The "is it seeded" check uses `LIMIT 1` instead of `COUNT(*)`.
- Fewer reads and writes:
  - The rate limiter does one round trip (`RETURNING`).
  - `/me` writes `last_active_day` only when it changes.
  - Word-detail and practice distractor pools are cached for 5 minutes (`server/services/vocab-cache.ts`).
- Migration tool `npm run db:turso` (`server/scripts/turso.ts`, `turso-lib.ts`). Local rehearsal verified: 52 tables, 47,225 rows, checksums equal, 0 FK violations.
- `.env` (gitignored, chmod 600) has empty `TURSO_*` placeholders and `DATABASE_PROVIDER=local`. `.env.example` is updated. `.gitignore` covers `.env.*`.
- Tests: `tests/unit/turso.test.ts` (12, plus 1 opt-in remote test). Also fixed a flaky substring check in `practice.test.ts`. Suite: 324 passed, 1 skipped.

### Not done (needs credentials and approval)
- Remote connection test, data migration, switching `DATABASE_PROVIDER=turso`, deployment platform secrets.
- 2026-12-20: data migrated to Turso with approval. 52 tables, 47,225 rows, 32 indexes, verified twice (counts, checksums, 0 FK violations). Reports are in `~/ordlek-backups/turso-20261220-140529-migrate/` and `…-140551-verify/`. The app still uses the local DB (`DATABASE_PROVIDER=local`); switching needs approval.
- 2026-12-20: switched to `DATABASE_PROVIDER=turso` (local dev) with approval. Smoke test against Turso: 58/58 checks passed (auth, profiles, daily words, groups, multiplayer match + review, chat, XP, streaks, practice, concurrency, cross-process persistence). Test accounts were deleted and table counts are back to baseline. Median request 166 ms, p90 ~290 ms. Not deployed.
- 2026-12-20: fewer sequential Turso round trips. Independent reads now run concurrently in the group day view, today's matches, ensureGroupDay, today, stats/xpSummary, practice overview and word detail; queries that write still run first and in order. Median latency per endpoint, before → after (12 calls each, two rounds): group day view 270→140 ms, matches today 287→134, today 111→64, stats 226→37, practice overview 290→113, word detail 280→150. 324 tests and 58/58 smoke checks pass.

## Render deployment preparation (2026-12-20, uncommitted, not deployed)
- One Render Web Service (free) serves API + built frontend; `render.yaml` Blueprint, runbook in `docs/DEPLOY.md`.
- Build `npm ci --include=dev && npm run build:web` (brotli/gzip copies via `scripts/compress-dist.mjs`); start `node server/node.ts`; health `/api/health` (no DB query); Node 26 via `.node-version`.
- Production binds 0.0.0.0:$PORT, SPA fallback only for extensionless non-API paths, immutable cache for hashed assets, SIGTERM shutdown.
- Guards: file database refused when RENDER=true; destructive pending migrations refused on an existing DB unless ORDLEK_ALLOW_DESTRUCTIVE_MIGRATION=1; CLIENT_IP_HEADER (cf-connecting-ip) for per-visitor rate limits; hourly pruning of old rate-limit rows and expired sessions.
- Chat polls every 5 s while active, 15 s after a quiet minute, only while visible.
- Verified: 330 tests, typecheck, clean-copy build, production smoke 92/92 on a disposable DB copy, read-only Turso boot (0.8 s, no reseed, no credential in logs), PWA in Chromium, ~250 MB RSS.

## Iteration 6 (2026-12-21, branch `iteration-6`, not deployed)
- **Meanings:** import rules fixed (root causes in docs/DATASETS.md), about 950 entries corrected in six languages through `data/vocab/overrides/*.json`, applied at startup by `seedLexicon` (writes only rows that differ).
- **Sentences:** grade now includes grammar and register (`shared/sentence-grammar.ts`); starter word list; curated beginner sentences for all six languages; beginners get at most one new word whenever possible; never a harder level as fallback.
- **Notifications:** `shared/notifications.ts` (kinds, texts, links), `server/services/notifications.ts` (create, dedupe, deliver after the event is saved, never throws), `server/services/webpush.ts` (VAPID + RFC 8291 on node:crypto, host allow-list), `server/routes/notifications.ts`, migration 010. UI: bell in `Shell`, `/notifications`, Me → Notifications. No polling: the counter is read on open, at most once a minute on navigation or return, and at once when a push arrives.
- **Answers:** `shared/evaluate.ts` + `shared/near-miss.ts`: correct, correct alternative, small slip, near miss (explained, not accepted), incorrect. Shown and accepted translations are separate. No AI.
- **Reports:** `/api/content-reports` (six categories), review under Groups → Reports for `ORDLEK_ADMINS`; approved corrections live in `vocab_corrections` and survive every import. Migration 011.
- **Daily reminders:** `server/services/reminders.ts`, started by `POST /api/cron/reminders` (`CRON_SECRET`, `.github/workflows/reminders.yml`) and every 5 minutes while awake. One claim per user and day in `reminder_log`. `PLANNED_KINDS` lists what could use the same job.
- **Phone:** `src/lib/platform.ts`, `src/components/Install.tsx` (banner after the first finished session, 14-day dismissal, guide under Me, push offer after installing). Manifest `id` must stay `/today`.
- **Limits:** curated meanings and sentences are not reviewed by native speakers. Push was tested end to end in desktop Chrome only, not on a real iPhone or Android phone.

## Iteration 7 (2026-12-22, branch `iteration-7`, not pushed, not deployed)

Redesign of the whole interface; no changes to rules, scoring, learning algorithms or the database. Audit, decisions, measurements: `docs/UX_AUDIT.md`. Design rules: `docs/DESIGN.md`.

- **Today:** `src/pages/Today.tsx` (ticket, duels, week) and `src/components/today/Lesson.tsx` (`?step=learn`, `?step=write`, full screen). The three daily practice sentences moved to `/practice?view=sentences`.
- **Duels:** `src/lib/round.ts` decides whose turn it is; `src/components/duel.tsx` draws the conversation in the group's Duel tab. The server now sends `lang` with each exchange (the only server change).
- **Language:** one switcher in the header (`LangSwitch`); Practice no longer remembers its own language.
- **Settings:** `/me/:section`; `/me#notifications` and `/me#install` redirect. Group settings: `/groups/:id?tab=settings`.
- **Drafts:** `src/lib/draft.ts`, three days, cleared on logout. **Keyboard:** `src/lib/viewport.ts` hides the tab bar.
- **Tests:** new `tests/unit/{round,draft}.test.ts`, `tests/e2e/journeys.spec.ts`. The browser tests run with `TRUST_PROXY=1` so each account has its own address (sign-up limit).
- **Not verified:** physical phones, screen readers, real users.
