# Iteration 4: plan, ownership and contracts

All agents read this file first. Iteration 3 rules (docs/ITERATION3_CONTRACTS.md) still apply.

## Ground rules
- **Never touch `ordlek.db`** (real user data). No writes, no tests against it. Read-only `sqlite3 -readonly` only.
- Work on your own copy: `cp ordlek.db $SCRATCH/<agent>.db`, then run the API with `DATABASE_URL=file:$SCRATCH/<agent>.db PORT=<api> node server/node.ts` and Vite with `ORDLEK_WEB_PORT=<web> ORDLEK_API=http://localhost:<api> npx vite --bypass-lock --port <web>`.
  - SCRATCH = /private/tmp/claude-501/s/128586687362/scratchpad.
  - Check `server/db.ts` for the exact env var name before relying on `DATABASE_URL`.
- Browser cookies are shared across localhost ports. Use `http://<agent>.localhost:<web>` for your own cookie jar.
- **The machine is slow and low on memory.** Run tsc and builds with `NODE_OPTIONS=--max-old-space-size=3072`, and retry on exit 137.
  - API start can take minutes.
  - Run single vitest files (`npx vitest run tests/unit/x.test.ts`), not the whole suite. The main agent runs the full suite.
- Stop every server you start before you finish, by PID.
- No paid services, no API keys, no image generation. No network beyond downloading openly licensed datasets (verify the licence first).
- Don't deploy, don't push to git, don't commit.
- Only edit files you own (below). If you need a change in someone else's file, write it under "Requests" in your final report. Small, clearly additive one-line wiring is allowed in shared files only where this doc says so.
- **Never hardcode the language list.** Use `LANG_CODES` / `LANGUAGES` from `shared/languages.ts`.
- **UI strings:** add them to your own i18n area file (en plus sv). Swedish terms to use: Svit (streak), Flashkort, Öva, Ordförråd, Ordbok, "Dags att repetera" (due cards).
  - Check singular and plural forms with `n()`/`noun()`.
- **Design:** keep Ordlek's identity: warm cream, bold type, black navigation, ticket-shaped word cards, editorial and playful. Use the `frontend-design` and `design:accessibility-review` skills where relevant. Test at 320, 390 and 768 px with no horizontal overflow, and look at real screenshots.
- Write deterministic unit tests for new logic.
- **Final report (≤ 40 lines):**
  - what you changed (files);
  - what you verified, and how;
  - what you did not verify;
  - requests for other owners.

## Ports
| Agent | API | Web |
|---|---|---|
| L (languages) | 8911 | 5191 |
| P (practice) | 8912 | 5192 |
| D (dictionary) | 8913 | 5193 |
| V (input, visuals) | 8914 | 5194 |
| G (groups) | 8915 | 5195 |
| Q (QA) | 8916 | 5196 |

## Migrations (pre-allocated; additive and backward compatible)
- `005_languages.sql` (L):
  - Rebuild `user_languages` so the CHECK allows `es`, `it`: CREATE new table, INSERT ... SELECT, DROP old, RENAME. Nothing references this table.
  - Add `vocab_forms(lang TEXT, form TEXT, vocab_id TEXT, tag TEXT, PRIMARY KEY(lang, form, vocab_id))` with an index on (lang, form).
  - Check every other table for a lang CHECK constraint.
- `006_groups.sql` (G).
- `007_practice.sql` (P, only if needed).
- `008_lexicon.sql` (D, only if needed).

Test every migration on a copy of ordlek.db and confirm row counts are preserved.

**Draft extension (critical):** the user's own dev server may be running against `ordlek.db` with `node --watch`. Every restart applies any new `*.sql` file to the real database. So write your migration as `server/migrations/00X_name.sql.draft`.
- To test it, copy it into a scratch migrations dir, or apply it to your DB copy with `sqlite3 $SCRATCH/x.db < file`.
- If your code needs the new tables at startup, start your API with `ORDLEK_MIGRATIONS_DRAFT=1` (support for this flag is added in `server/db.ts`): it also applies `.sql.draft` files. Then insert the row into `_migrations` with the `.sql` name, so that the later rename is a no-op on your copy.
- The main agent renames the drafts to `.sql` at integration.

Also, don't change seeding so that it writes new data on every start without being idempotent.

## Ownership
- **L: Languages and vocabulary.** Owns:
  - `shared/languages.ts`, `shared/grammar.ts` (new), `shared/answer-check.ts`, `shared/text.ts`;
  - `scripts/vocab/**`, `data/vocab/**`, `data/sentences/**`, `data/memory/es.json`, `data/memory/it.json`;
  - `server/seed-lib*` and seed scripts, migration 005;
  - `src/pages/Onboarding.tsx`, `src/pages/Auth.tsx`, `src/pages/Me.tsx`, `src/components/Placement.tsx`;
  - `docs/DATASETS.md`, `src/lib/i18n/languages.ts` (new area file).

  Adds Spanish and Italian end to end (data pipeline, seed, onboarding, settings, placement, answer evaluation). Also cleans broken glosses in existing data, such as fr "to day" and "to or date", and raises Swedish translation coverage for examples and glosses.
- **P: Practice and flashcards.** Owns:
  - `src/pages/Practice.tsx`, `src/components/practice/**`, `src/pages/Progress.tsx`;
  - `server/services/{practice,srs}.ts`, `server/routes/practice.ts`, `shared/practice.ts`, `shared/srs.ts`;
  - `src/components/ui.tsx` (navigation and practice layout), `src/App.tsx`, `src/lib/i18n/practice.ts`, migration 007.

  Fixes the duplicate memory aid on flashcards (bug 3.1) and the mobile overlap with a dedicated practice layout (3.2). Owns the practice-home redesign, flashcard front and back, real interval previews, session results, mistake review, and generic grammar exercises built on `shared/grammar.ts`.
- **D: Dictionary and memory aids.** Owns:
  - `src/pages/Words.tsx`, `src/components/memory.tsx`, `src/components/reading.tsx`;
  - `server/services/lexicon.ts`, `server/routes/lexicon.ts`;
  - `data/memory/{zh,ja,fr,sv}.json`, `data/vocab/overrides/zh.json`, `src/lib/i18n/lexicon.ts`, migration 008.

  Covers the senses fix with word classes (3.3, 对), the dictionary redesign, related-word categories, clickable example words, `GET /api/lexicon/lookup`, and the memory-aid categories.
- **V: Input, visual identity, localisation.** Owns:
  - `src/components/input/**`, `shared/ime/**`, `public/ime/**`, `src/lib/i18n/input.ts`;
  - `src/styles.css`, `src/components/scenes.tsx`, `src/components/art.tsx`, `src/illustrations/**`, `public/illustrations/**` (new);
  - `docs/ILLUSTRATION_BRIEF.md`, `src/lib/i18n.tsx` (main dictionaries only: terminology pass 3.5), `src/pages/Landing.tsx`.

  Covers pinyin candidate ordering, the beginner input UI, Japanese equivalents, the accent toolbar for es/it/fr in TargetTextInput, es/it themes and landscapes, the illustration asset structure and manifest, and the terminology review.
- **G: Community groups (section 17).** Owns:
  - `src/pages/{Groups,Group,Join,Profile,Today}.tsx`, `src/components/play.tsx`, `src/components/Calendar.tsx`;
  - `server/routes/social.ts`, `server/routes/play.ts`, `server/routes/account.ts` (block/report endpoints only);
  - `server/services/{matches,sentences,words,solo,progress}.ts`, `shared/matchmaking.ts`, `shared/daily.ts`;
  - migration 006, `src/lib/i18n/groups.ts` (new area file).

  The existing `group_members.role` CHECK allows `owner|admin|member`. Use `admin` as the stored value for the Moderator role (UI label "Moderator"), so no table rebuild is needed.

## Shared contracts
1. **`shared/languages.ts`** (L). `LangCode` gains `'es' | 'it'`. `LanguageConfig` gains:
   - `specialChars?: string[]`: es `á é í ó ú ü ñ ¿ ¡`, it `à è é ì ò ù`, fr `é è ê à ç ù â î ô û ë ï œ`;
   - `accent: string`: the CSS theme key.

   Everything else must iterate `LANG_CODES`. L adds es and it on day one (before data exists), so others can build against them.
2. **`shared/grammar.ts`** (L). Normalises the legacy and new `vocabulary.grammar` JSON:
   ```ts
   export interface GrammarInfo {
     gender?: 'm' | 'f' | 'n' | 'c' | 'mf';
     article?: { def?: string; indef?: string };
     plural?: string;
     adj?: { ms: string; fs: string; mp: string; fp: string };
     verb?: {
       reflexive?: boolean;
       auxiliary?: string;
       irregular?: boolean;
       /** tense id -> 6 forms: 1sg 2sg 3sg 1pl 2pl 3pl */
       tenses?: Record<string, string[]>;
       tenseLabels?: Record<string, { en: string; sv: string }>;
       pronouns?: string[];
     };
     sv?: { article?: 'en' | 'ett'; definite?: string; plural?: string; definitePlural?: string };
   }
   export function getGrammar(lang: LangCode, pos: string, grammar: unknown): GrammarInfo;
   ```
   P builds the article, gender, conjugation, plural and adjective-agreement exercises against this type only, exposing an exercise only when the needed fields exist. L fills the data for fr, es, it and sv.
3. **`vocab_forms`** (L populates; D reads for `/api/lexicon/lookup`): form → vocab_id.
4. **Senses** (existing `vocabulary.senses` JSON): `[{ pos, gloss: {en: [], sv?: []}, note?: {en, sv}, examples?: [{text, reading?, translation: {en?, sv?}}] }]`.
   - D owns the display and the zh overrides.
   - L generates senses for es and it, and for fr where the data separates them.
5. **Answer check** (L): `checkRecall` and the other checks keep their current signatures. They may add an optional `feedback?: 'accent' | 'typo' | 'regional' | 'form'` on an accepted result, plus an `accentMatters` flag per exercise. P displays the feedback.
6. **Memory aids:** kinds stay `visual | components | association | grammar | compare | etymology`. Only `etymology` and `components` entries with a cited source may be `verified: 1`. Never invent etymology.
7. **XP and scores:** practice and mistake review never write score_events, and never add XP beyond the existing practice cap. Mistake review does not write FSRS reviews (or writes them with a flag that the scheduler ignores). Joining more groups never multiplies XP.
