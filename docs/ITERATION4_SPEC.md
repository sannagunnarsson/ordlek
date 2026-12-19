# ORDLEK — ITERATION 4
## UX refinement, learning quality and language expansion

Continue developing the existing Ordlek application.

The application has already undergone multiple development
iterations. Preserve existing functionality, architecture,
user accounts, learning history and database records.

Keep the current application name "Ordlek".
Do not perform any rebranding during this iteration.

The main objectives are:

1. Improve the existing user experience.
2. Simplify the practice center.
3. Improve flashcards and spaced repetition.
4. Improve multilingual input and educational content.
5. Introduce Spanish and Italian as fully supported languages.
6. Improve visual consistency and illustration quality.
7. Verify existing functionality and resolve confirmed bugs.

This is a refinement and expansion of an existing product.
Do not rebuild it from scratch.

# 1. INITIAL PROJECT AUDIT

Before implementation:

- Read PROJECT_STATE.md if available.
- Read relevant CLAUDE.md and AGENTS.md files.
- Inspect existing project architecture.
- Inspect the `inspo` directory.
- Discover relevant installed skills.
- Apply available UX, UI, frontend, design, accessibility
  and engineering skills throughout the project.
- Inspect the application in its current rendered state.
- Identify reusable components and existing functionality.
- Review existing vocabulary processing pipelines.
- Identify hardcoded assumptions about supported languages.
- Inspect relevant database schemas and migrations.

Avoid unnecessary changes to functioning systems.

Create a concise implementation plan and continue with
development without waiting for approval unless an essential
decision is genuinely blocked.

# 2. AGENT ORCHESTRATION AND CREDIT OPTIMIZATION

Use specialized agents where they provide measurable value.

Suggested responsibilities:

## Agent A — UX and Product Design

- Review existing interfaces and inspiration.
- Apply available UX and design skills.
- Improve visual hierarchy.
- Redesign the practice experience.
- Review mobile and desktop layouts.
- Review the implemented frontend.

## Agent B — Frontend Engineering

- Implement practice center improvements.
- Improve flashcards.
- Improve dictionary interactions.
- Improve responsive layouts.
- Implement language-specific themes.
- Improve multilingual input interfaces.

## Agent C — Language and Vocabulary Engineering

- Implement Spanish and Italian support.
- Investigate vocabulary datasets.
- Improve linguistic accuracy.
- Improve example selection.
- Improve language-specific grammar information.
- Review multilingual answer evaluation.

## Agent D — Backend and Learning Systems

- Review database compatibility.
- Implement necessary migrations.
- Review spaced repetition and exercise generation.
- Verify language-specific learning history.
- Verify multiplayer compatibility.

## Agent E — Independent Quality Assurance

- Review critical functionality.
- Test completed user journeys.
- Verify responsive layouts.
- Review linguistic inconsistencies.
- Identify regressions.
- Verify acceptance criteria.

These are responsibilities, not a requirement to activate
five agents simultaneously.

Combine responsibilities when appropriate.

### Cross-review

- Agent A reviews Agent B's rendered interfaces.
- Agents C and D review shared data contracts.
- Agent E independently verifies critical functionality.
- The main agent coordinates integration and resolves issues.

### Credit efficiency

Minimize token and credit consumption while maintaining
high implementation quality.

- Use the least expensive capable model for each task.
- Reserve stronger models for difficult reasoning.
- Only spawn agents when their contribution is justified.
- Avoid recursive delegation.
- Give agents focused instructions and relevant files.
- Avoid duplicating repository investigations.
- Assign explicit file ownership.
- Reuse shared architectural decisions.
- Avoid repeatedly reading unchanged files.
- Review targeted diffs.
- Use deterministic tests whenever possible.
- Keep agent communication concise.
- Avoid unnecessary documentation generation.
- Avoid repeatedly redesigning completed components.
- Stop review cycles when acceptance criteria are met.

Update PROJECT_STATE.md after meaningful milestones.

# 3. FIX CONFIRMED ISSUES

The following issues were identified during an independent
browser review of the current application.

Investigate and fix them.

## 3.1 Duplicate memory aids

Flashcards currently display the section:

"Så kommer du ihåg ordet"

twice in some cases.

This was observed on the Mandarin flashcard for 来.

Identify the root cause and remove duplicate rendering.

Ensure memory aids are displayed once across all languages.

## 3.2 Mobile flashcard overlap

On mobile, the flashcard grading controls overlap the
educational content.

The floating primary navigation occupies additional space
during active practice sessions.

Implement a dedicated practice layout.

- Hide primary navigation during active sessions.
- Provide an accessible exit action.
- Reserve sufficient space for grading controls.
- Respect mobile safe areas.
- Ensure all content can be scrolled into view.
- Do not obscure content behind fixed controls.

## 3.3 Inconsistent grammatical information

The Mandarin word 对 currently displays the meaning
"korrekt, riktig" while being classified as a preposition.

Separate grammatical senses.

Each meaning should support:

- Appropriate word class
- Relevant translation
- Relevant grammatical explanation
- Relevant example sentences
- Usage notes

Apply this consistently across all supported languages.

## 3.4 Translation language inconsistencies

Several example sentences remain in English despite
Swedish being selected as the translation language.

Improve Swedish translation coverage.

Prioritize beginner and intermediate vocabulary.

Clearly communicate any remaining translation limitations.

Avoid mixing translation languages unnecessarily.

## 3.5 Localization

Review all visible user-facing text.

Use consistent Swedish terminology.

Examples:

- Streak → Svit
- Flashcards → Flashkort
- Practice → Öva
- Vocabulary → Ordförråd
- Dictionary → Ordbok

Replace awkward or overly technical terminology.

Review singular and plural forms.

Replace "Förfallna kort" with a more natural expression
such as "Dags att repetera".

Review accessibility labels and error messages.

# 4. REDESIGN THE PRACTICE CENTER

The current practice page presents too many configuration
options simultaneously.

The existing page contains:

- Multiple language choices
- Nine vocabulary source options
- Eleven exercise types
- Five exercise directions
- Four session length choices
- Daily goal settings

At a mobile viewport of 390 × 844, the Start button was
measured approximately 2113 pixels below the beginning
of the page.

This creates unnecessary friction.

Redesign the page into an engaging practice home screen.

## 4.1 Recommended practice

At the top, display a prominent recommendation based on:

- Scheduled reviews
- Recently incorrect answers
- Difficult vocabulary
- Recently learned vocabulary
- Daily practice goals
- Available learning history

Include a clear primary action that immediately starts
an appropriate session.

Users should be able to start practicing in one click.

Avoid requiring configuration for ordinary practice.

## 4.2 Quick practice

Provide shortcuts such as:

- 5 flashkort
- Svåra ord
- Dagens ord
- Blandad träning
- Repetera misstag

Only display available and relevant exercises.

## 4.3 Exercise categories

Organize existing exercises into meaningful categories.

### Vocabulary

- Flashcards
- Word matching
- Written translation

### Sentence practice

- Fill in the blank
- Sentence building
- Sentence translation

### Listening

- Listening comprehension
- Dictation

### Language-specific exercises

- Mandarin tones
- Chinese characters
- Japanese kana
- Japanese kanji
- French conjugations
- Spanish conjugations
- Italian conjugations
- Swedish noun forms

### Challenges

- Timed challenge
- Mixed practice

Each exercise should have a distinctive visual identity,
a concise title and a clear purpose.

Avoid presenting every exercise as an identical
outlined rectangle.

Use the existing design system and inspiration references.

## 4.4 Custom practice

Move advanced configuration into a separate section:

"Anpassa träningspass"

Allow configuration of:

- Language
- Vocabulary source
- Proficiency level
- Word class
- Exercise type
- Direction
- Session length
- Custom collections

Preserve existing configuration capabilities.

Remember the user's previous preferences.

Move daily practice goal settings into a more appropriate
settings or progress area.

# 5. IMPROVE FLASHCARDS

Flashcards should provide fast, focused repetition.

The current answer view contains excessive information
for a single review.

## Front

Display:

- Target word
- Relevant writing system
- Optional pronunciation
- Optional audio
- Optional hint
- Session progress

## Back

Prioritize:

- Target word
- Pronunciation
- Primary meaning
- One relevant example sentence
- Translation
- Optional memory aid
- Grading actions

Move additional information into expandable sections
or a "Mer om ordet" action.

This includes:

- Alternative meanings
- Detailed grammar
- Related vocabulary
- Additional example sentences
- Frequency information
- Dataset attribution
- Historical learning information

Keep source attribution accessible.

## Review controls

Provide four clear grading actions:

- Igen
- Svårt
- Bra
- Lätt

Display the actual calculated next review interval
under each grading button.

Do not display invented or hardcoded review intervals.

Use the existing scheduling algorithm where appropriate.

Support:

- Keyboard shortcuts
- Touch interaction
- Swipe gestures
- Accessible alternatives
- Reduced-motion preferences

Hide desktop keyboard instructions on touch-only layouts.

## Review session results

After completing a session, display:

- Cards studied
- Cards remembered
- Difficult cards
- Incorrect answers
- Upcoming reviews
- Session duration
- Learning progress

Provide actions:

- Repetera mina misstag
- Öva fler ord
- Avsluta

Allow users to repeat incorrectly answered cards without
corrupting their scheduling history or farming XP.

# 6. IMPROVE MEMORY AIDS

Separate educational explanations into distinct categories.

## Memory association

A creative association that makes the word easier to recall.

## Character components

For Chinese and Japanese, provide meaningful character
components where applicable.

## Grammar

Explain how the word functions in a sentence.

## Common confusion

Compare similar words and explain their differences.

## Personal memory aid

Allow users to create, edit and remove private notes.

Example for Mandarin:

会 — huì

Meaning:
To know how to do something.

Memory association:
Think of a skill you have learned, such as swimming.

Grammar:
Subject + 会 + verb.

Compare:
会, 能 and 可以.

Clearly distinguish invented memory associations from
verified linguistic and historical explanations.

Never invent character etymology.

Provide memorable, practical explanations.

Avoid presenting ordinary dictionary definitions as
memory techniques.

Store reusable memory aids as structured content.

Avoid runtime AI calls when opening flashcards.

# 7. IMPROVE THE DICTIONARY

Redesign expanded dictionary entries with clearer
information hierarchy.

Suggested structure:

- Main word
- Pronunciation
- Favorite action
- Audio
- Primary meaning

Then organized sections:

- Översikt
- Exempel
- Grammatik
- Minnesregler
- Min aktivitet

Avoid repeating the same meaning and example sentences
in multiple sections.

Provide clear actions:

- Öva ordet
- Lägg till i samling
- Lägg till anteckning
- Jag kan redan ordet

Show the next scheduled review when appropriate.

## Related vocabulary

Distinguish between:

- Semantically related words
- Synonyms
- Antonyms
- Commonly confused words
- Words sharing characters
- Words sharing a grammatical root

For example, Mandarin words containing 会 should not
automatically be classified as semantically related.

Use a separate section:

"Andra ord med 会"

## Clickable example sentences

Make individual words within example sentences interactive.

When a user selects a word, display a compact contextual
dictionary preview containing:

- Word
- Pronunciation
- Contextually appropriate meaning
- Word class
- Favorite action
- Add to collection
- Open full dictionary entry

Support Chinese and Japanese word segmentation.

Handle inflected forms for European languages.

Preserve punctuation and natural sentence layout.

Avoid unnecessary external API calls.

# 8. IMPROVE CHINESE AND JAPANESE INPUT

Preserve the existing working input methods.

The current Mandarin pinyin input correctly suggested
我来 when entering "wo lai".

However, the interface presents numerous individual
character candidates before the entire phrase suggestion.

Improve the presentation.

## Pinyin input

Prioritize:

1. Full phrase suggestions.
2. Relevant multi-character words.
3. Individual character candidates.
4. Additional candidates on request.

Show Swedish or English meanings where available.

Make it easy to select a suggestion using keyboard
or touch.

Provide a simplified beginner interface.

Move technical instructions, licensing details and advanced
settings into accessible secondary sections.

Support:

- Editing previously inserted characters
- Replacing ambiguous characters
- Switching between input modes
- Preserving unfinished text
- Confirming full phrases
- Optional full-sentence pinyin
- Traditional characters
- Native IME composition

Display pinyin alongside selectable daily vocabulary when
pronunciation assistance is enabled.

Apply equivalent improvements to Japanese input where
relevant.

Do not introduce mandatory paid AI services for typing.

# 9. ADD SPANISH AND ITALIAN

Introduce two fully integrated learning languages:

- Spanish — Español
- Italian — Italiano

The resulting language selection should contain:

- French
- Mandarin Chinese
- Japanese
- Swedish
- Spanish
- Italian

Spanish and Italian should have functional feature parity
with French wherever applicable.

Do not implement them as superficial interface options
or small demonstration datasets.

## 9.1 Language configuration

Use CEFR levels:

- A1
- A2
- B1
- B2
- C1
- C2

Support manual level selection and optional placement tests.

Integrate both languages into:

- Registration
- Onboarding
- Language selection
- Profile settings
- Daily vocabulary
- Personal dictionary
- Flashcards
- Practice exercises
- Spaced repetition
- Sentence creation
- Grammar feedback
- Multiplayer challenges
- Matchmaking
- Group settings
- Statistics
- Learning history
- Audio playback where available
- PWA caching

Ensure users can learn multiple languages simultaneously.

Keep vocabulary history, scheduled reviews and progress
properly separated by language.

Preserve existing global XP and streak behavior unless
there is a verified reason to change it.

## 9.2 Vocabulary datasets

Investigate reliable, legally reusable vocabulary datasets
for both languages.

Investigate existing project pipelines before creating
new ones.

Potential sources to evaluate include:

- Wiktionary
- Kaikki
- Tatoeba
- Frequency-based corpora
- Openly licensed morphological dictionaries
- Openly licensed conjugation datasets

Verify licensing, attribution, redistribution rights
and suitability for potential future public use.

Do not assume that every freely downloadable dataset
is legally reusable.

Prioritize high-frequency, practically useful vocabulary.

Aim for several thousand usable words per language.

Prioritize reliable coverage of A1–B2 before expanding
advanced vocabulary.

Report actual verified coverage per language and level.

Do not falsely label estimated CEFR vocabulary as official.

Do not invent frequency rankings.

Avoid duplicate entries for unnecessary inflected forms.

Store normalized lemmas and connect them to their
relevant inflections.

Provide:

- Swedish translations
- English translations
- Alternative meanings
- Word classes
- Frequency rank when available
- Estimated or verified proficiency level
- Grammatical gender
- Articles
- Singular and plural forms
- Relevant conjugations
- Example sentences
- Usage notes
- Memory aids
- Source attribution

Use local preprocessing and database storage.

Do not generate vocabulary dynamically for each user.

## 9.3 Spanish-specific functionality

Support:

- Masculine and feminine nouns
- Definite and indefinite articles
- Singular and plural forms
- Adjective agreement
- Regular and irregular verbs
- Reflexive verbs
- Verb conjugations
- Common prepositions
- Accented characters
- ñ and ü
- Inverted question and exclamation marks

Provide relevant grammatical comparisons:

- Ser vs estar
- Por vs para
- Saber vs conocer
- Tener vs haber
- Muy vs mucho
- Pretérito vs imperfecto
- Tú vs usted

Support common vocabulary and grammatical alternatives
from Spain and Latin America.

Identify regional usage where useful.

Do not incorrectly reject valid regional alternatives.

Provide a compact optional character toolbar:

á é í ó ú ü ñ ¿ ¡

## 9.4 Italian-specific functionality

Support:

- Masculine and feminine nouns
- Definite and indefinite articles
- Singular and plural forms
- Adjective agreement
- Regular and irregular verbs
- Reflexive verbs
- Auxiliary verbs
- Articulated prepositions
- Apostrophes
- Accented vowels
- Common contractions

Provide relevant grammatical comparisons:

- Essere vs avere
- Sapere vs conoscere
- Essere vs stare
- Passato prossimo vs imperfetto
- Ci vs ne
- Tu vs Lei

Provide a compact optional character toolbar:

à è é ì ò ù

## 9.5 Example vocabulary

Spanish:

la casa
hus
A1

Vivo en una casa pequeña.
Jag bor i ett litet hus.

Italian:

la casa
hus
A1

Vivo in una casa piccola.
Jag bor i ett litet hus.

These examples demonstrate the desired presentation.

Do not use hardcoded examples as a substitute for
a functioning vocabulary pipeline.

## 9.6 Answer evaluation

Support:

- Alternative translations
- Inflected forms
- Conjugated verbs
- Gender and number agreement
- Regional alternatives
- Capitalization differences
- Minor spelling mistakes
- Exercise-specific accent requirements

Distinguish between vocabulary recall, spelling practice
and grammatical accuracy.

For example, a missing accent may warrant feedback rather
than an incorrect vocabulary answer.

Do not ignore accents when they change the meaning
of a word.

Support language-aware normalization.

# 10. LANGUAGE-SPECIFIC PRACTICE

Extend the existing practice engine with reusable
exercise types.

## Vocabulary

- Flashcards
- Word matching
- Written translation

## Grammar

- Select the correct article
- Select grammatical gender
- Choose the correct verb conjugation
- Complete a sentence
- Singular and plural transformation
- Adjective agreement

## Sentence practice

- Sentence building
- Fill in the blank
- Translation
- Identify grammatical mistakes

## Listening

- Listening comprehension
- Dictation

Reuse existing exercise components and data structures.

Do not create separate duplicated implementations for
French, Spanish and Italian.

Only expose exercises when sufficient reliable content
is available.

Use level-appropriate vocabulary and grammar.

# 11. VISUAL IDENTITY FOR NEW LANGUAGES

Preserve Ordlek's shared visual identity:

- Warm cream backgrounds
- Bold typography
- Black navigation
- Ticket-shaped vocabulary cards
- Editorial layout
- Playful personality

Give each language its own coherent accent palette
and cultural atmosphere.

## Spanish

Creative direction:

- Andalusian courtyards
- Orange trees
- Terracotta architecture
- Decorative ceramics
- Warm Mediterranean sunlight
- Cobalt blue
- Burnt orange
- Golden yellow

Suggested accent colors:

#D9653B
#E9AA35
#315E93
#F8EBD9

## Italian

Creative direction:

- Italian coastal villages
- Lemon trees
- Stone architecture
- Small streets and balconies
- Espresso bars
- Olive trees
- Vintage travel illustrations

Suggested accent colors:

#718355
#E6B94A
#36758A
#F5EBDD

These palettes are creative starting points.

Adjust colors to preserve readability, accessibility
and distinction between learning languages.

Ensure Spanish and Italian feel visually distinct.

# 12. IMPROVE ILLUSTRATION QUALITY

The existing illustrations have improved, but still feel
overly programmatic.

Review the inspo directory carefully.

Aim for a coherent illustrated editorial identity.

Art direction:

- Vintage travel posters
- Illustrated language textbooks
- Hand-drawn ink
- Risograph printing
- Organic imperfections
- Natural composition
- Meaningful cultural details
- Restrained paper textures

Avoid:

- Generic geometric scenery
- Random decorative shapes
- Unrelated vocabulary illustrations
- Repetitive AI-generated compositions
- Generic corporate vector illustrations
- Overuse of gradients
- Excessive decoration

Do not spend large amounts of development credits
drawing increasingly complicated SVG scenery.

Preserve acceptable existing illustrations until
better assets are available.

Create a reusable illustration asset structure.

Support replacement artwork without requiring
component rewrites.

Provide dedicated asset locations for:

- Language landscapes
- Exercise illustrations
- Mascot expressions
- Empty states
- Achievements
- Vocabulary illustrations

If high-quality replacement artwork is unavailable,
provide a concise asset manifest specifying:

- Filename
- Intended use
- Recommended dimensions
- Aspect ratio
- Transparency requirements
- Visual direction

Do not introduce paid image generation.

Do not use unlicensed illustrations.

# 13. RESPONSIVE DESIGN AND ACCESSIBILITY

Test important interfaces at:

- 320px
- 390px
- 430px
- 768px
- 1024px
- 1440px

Verify:

- Navigation with six supported learning languages
- Mobile practice sessions
- Flashcard grading controls
- Long dictionary entries
- Long usernames
- Chinese and Japanese input
- Spanish and Italian special characters
- Mobile keyboard interactions
- Safe-area spacing
- Keyboard navigation
- Screen reader labels
- Reduced-motion settings
- Color contrast
- No horizontal overflow

Inspect actual rendered screenshots.

# 14. TESTING AND ACCEPTANCE CRITERIA

Use isolated test data.

Never reset existing user records.

Verify:

1. Existing languages remain functional.
2. Spanish can be selected during onboarding.
3. Italian can be selected during onboarding.
4. Existing users can add both languages.
5. Daily vocabulary works for both languages.
6. Vocabulary assignments respect proficiency levels.
7. Vocabulary history remains separated by language.
8. Spanish and Italian placement tests function.
9. Flashcards work in all six languages.
10. Scheduled reviews persist correctly.
11. Memory aids appear only once.
12. Grading controls do not obscure content.
13. Practice can begin with one click.
14. Advanced configuration remains available.
15. Incorrect answers can be reviewed.
16. Dictionary examples can be explored interactively.
17. Pinyin phrase suggestions are prioritized.
18. Native IME input remains functional.
19. Spanish regional alternatives are handled correctly.
20. Italian grammatical forms are supported.
21. Group matchmaking supports the new languages.
22. Existing users retain their progress.
23. No duplicate XP or score transactions occur.
24. The production build completes successfully.
25. No mandatory paid services are introduced.

Run automated tests, type checking and linting.

Perform targeted independent reviews.

Fix confirmed regressions.

Clearly report functionality that could not be verified.

# 15. IMPLEMENTATION ORDER

Phase 1:
Fix confirmed bugs and mobile layout issues.

Phase 2:
Improve practice navigation and flashcards.

Phase 3:
Extend language architecture and vocabulary pipelines.

Phase 4:
Integrate Spanish and Italian throughout the application.

Phase 5:
Improve dictionary interactions and memory aids.

Phase 6:
Improve language-specific exercises and input.

Phase 7:
Refine visual identity and illustration infrastructure.

Phase 8:
Perform integration testing and independent review.

Implement each phase as a working feature.

Continue to subsequent phases without unnecessary
approval requests.

# 16. FINAL CONSTRAINTS

- Keep operational costs at zero wherever possible.
- Do not activate paid services.
- Do not purchase subscriptions.
- Do not deploy publicly.
- Do not rename the application.
- Do not delete existing user data.
- Do not unnecessarily rewrite existing code.
- Do not introduce unrelated features.
- Minimize development credit consumption.
- Preserve the existing PWA architecture.

At completion, update PROJECT_STATE.md.

Provide a concise final report containing:

- Implemented improvements
- Fixed bugs
- Spanish vocabulary coverage by level
- Italian vocabulary coverage by level
- Translation coverage
- Tests performed
- Remaining limitations
- Missing illustration assets
- Any necessary manual configuration

Distinguish completed functionality from incomplete,
unverified or externally dependent functionality.

Begin by inspecting the existing implementation,
available skills and inspiration references.

Then proceed with development.



# 17. COMMUNITY GROUPS AND GLOBAL DISCOVERY

Extend the existing group functionality with user-created
public and private language learning communities.

The concept should feel like joining a small online chatroom
where people learn a language together and compete through
daily challenges.

Preserve all existing groups, memberships, messages,
competition history and invitation functionality.

Do not introduce automatically generated groups, official
language communities or global leagues at this stage.

All groups must be created by actual users.

Do not implement group images, group avatars or image
uploads during this iteration.

## 17.1 Group navigation

Redesign the existing Groups section around three main tabs:

- Mina grupper / My groups
- Upptäck / Discover
- Skapa grupp / Create group

Maintain visual consistency with the existing application.

Make group discovery accessible and intuitive on both
desktop and mobile.

## 17.2 Group creation

Allow users to configure the following settings.

### Group name
- User-defined name.
- Between 3 and 40 characters.
- Support international characters and writing systems.
- Prevent empty or whitespace-only names.

### Description
- Optional.
- Maximum 300 characters.
- Allow users to describe the group's purpose,
  interests and expectations.

### Visibility

Public:
- Discoverable by users worldwide.
- Visible in search results.
- Can accept direct joins or membership requests.

Private:
- Hidden from public discovery.
- Accessible through invitation links, invitation
  codes or direct invitations.
- Never expose private group information in public search.

### Learning language

Allow selection of:

- Mandarin
- Japanese
- French
- Swedish
- Spanish
- Italian

Public groups should primarily focus on one target language.

Preserve existing mixed-language functionality for private
groups and existing groups where applicable.

### Proficiency level

Allow the group creator to choose:

- All levels
- A specific level
- A range of levels

Examples:

- French A1–A2
- Mandarin HSK 1–3
- Japanese N5–N3
- Spanish B1
- Italian A1–C2

Dynamically display the correct proficiency framework
for the selected language.

Respect the correct ordering of language levels,
including the reversed numerical ordering of JLPT.

### Maximum members

Allow the creator to select a maximum membership
between 2 and 30 people.

Suggested default: 10 members.

Allow the owner to change the limit later.

Prevent reducing the membership limit below the current
number of members.

Enforce membership capacity on the server, including
simultaneous join requests.

### Daily vocabulary

Preserve the following options:

- Everyone receives the same three words.
- Everyone receives individual words.

Ensure common vocabulary is compatible with the group's
language and selected proficiency range.

Explain incompatible settings before group creation.

### Membership approval

For public groups, support:

- Open membership
- Request to join

Group owners and authorized moderators can approve or
reject membership requests.

Prevent duplicate pending requests.

## 17.3 Discover public groups

Create a dedicated discovery experience.

Users should be able to browse public groups created
by other users around the world.

Provide:

- Search by group name and description.
- Language filter.
- Proficiency level filter.
- Available places filter.
- Group size filter.
- Open membership filter.
- Recent activity sorting.
- Recommended groups.

Automatically prioritize groups that match the user's
selected learning language and proficiency level.

Allow users to explore other languages and levels manually.

Prioritize active groups with available places while
giving newly created groups reasonable visibility.

Do not display fabricated groups, fake members,
fake activity or artificial engagement.

### Group cards

Each group card should display:

- Group name
- Optional short description
- Learning language
- Proficiency level or range
- Current membership and maximum capacity
- Recent activity
- Membership approval requirement
- Join or request membership action

Example:

------------------------------------------------
Group name

Mandarin · HSK 1–3
7 / 12 members

Optional group description.

Active 15 minutes ago             [ Join ]
------------------------------------------------

Do not use group profile images.

Use typography, subtle language-specific accent colors,
spacing and visual hierarchy to distinguish groups.

Avoid excessive decorative elements and badges.

Do not reveal private messages, individual learning
history or sensitive membership information.

## 17.4 Random group discovery

Add a prominent action:

"Gå med i en slumpmässig grupp"
"Join a random group"

Match the user with an existing public group based on:

- Learning language
- Compatible proficiency level
- Available capacity
- Recent activity
- Open membership

Exclude:

- Groups the user already belongs to.
- Private groups.
- Full groups.
- Groups requiring approval.
- Groups from which the user has been banned.
- Groups incompatible with applicable blocking rules.

Select randomly among suitable groups.

If no compatible group exists, display a helpful empty
state with the following actions:

- Browse other groups.
- Adjust filters.
- Create a new group.

Never automatically create a group as a fallback.

## 17.5 Inside a group

Preserve and improve the existing group experience.

Use four primary sections:

- Chatt / Chat
- Dagens duell / Today's duel
- Topplista / Leaderboard
- Medlemmar / Members

### Chat

Provide a familiar, lightweight chatroom experience.

Support:

- Real-time messages where available
- Message timestamps
- Existing personal avatars
- Usernames
- Message reactions
- Replying to messages
- Unread message indicators
- Accessible message history
- Reporting inappropriate messages

Only current authorized group members should be able
to access group messages.

Do not expose chat history on public discovery pages.

Do not introduce direct messaging during this iteration.

### Today's duel

Display:

- Today's randomly assigned opponent
- Opponent username and avatar
- Current match status
- Sentence submission status
- Translation status
- Match results
- Time remaining where applicable

Preserve existing asynchronous gameplay.

Randomly assign eligible opponents within the group
each day.

Avoid repeatedly matching the same individuals when
possible.

Handle odd numbers of active participants fairly.

For example, use a three-person rotation where each
participant submits one sentence and translates one.

Avoid awarding points solely because another player
is inactive.

Clearly communicate when there are insufficient
eligible players.

### Leaderboard

Display:

- Current weekly rankings
- Competitive points
- Matches completed
- Match results
- Previous weekly winners
- Historical weekly standings

Keep each group's scores independent.

Preserve the existing scoring rules:

- Correct translation: one point to the translator.
- Incorrect translation: one point to the author.

Handle ties fairly.

Use a consistent group-wide weekly reset time.

### Members

Display:

- Username
- Personal avatar
- Learning level
- Group role
- Privacy-respecting activity status

Allow users to view appropriate public profile information.

Allow owners and moderators to manage membership
according to their permissions.

## 17.6 Multiple group membership

Users should be able to participate in multiple groups
simultaneously.

Do not unnecessarily increase the daily learning workload
when a user joins additional groups.

Default behavior:

- Three personal vocabulary words per language per day.
- Reuse compatible daily vocabulary across groups.
- Allow authors to reuse their own sentence across
  compatible groups.
- Allow authors to create unique sentences for each group.
- Keep opponent assignments independent.
- Keep group competition scores independent.

Prevent sentence reuse from exposing answers across groups
or allowing duplicate competitive rewards.

Groups using shared daily vocabulary may have separate
group-specific assignments.

Clearly distinguish these assignments from the user's
personal daily vocabulary.

Do not allow users to multiply ordinary learning XP
simply by joining additional groups.

## 17.7 Group administration

Implement three roles:

- Owner
- Moderator
- Member

### Owner permissions

- Edit group name and description.
- Change visibility.
- Change membership capacity.
- Manage membership requests.
- Invite users.
- Remove members.
- Ban and unban members.
- Assign and remove moderators.
- Manage group settings.
- Transfer ownership.
- Delete the group with explicit confirmation.

### Moderator permissions

- Approve or reject membership requests.
- Remove inappropriate messages.
- Manage ordinary members within authorized limits.
- Review group reports.

Moderators cannot remove the owner, transfer ownership
or delete the group.

### Member permissions

- Participate in challenges.
- Write messages.
- React to messages.
- View group standings.
- Report users and messages.
- Block users.
- Leave the group.

Prevent groups from becoming ownerless.

Require ownership transfer before the owner leaves
a group with remaining members.

## 17.8 Safety, moderation and privacy

Public groups introduce interactions between strangers.

Implement appropriate protections before enabling
public discovery.

Include:

- Report user
- Report message
- Report group
- Block user
- Remove member
- Group-level bans
- Message rate limiting
- Group creation rate limiting
- Membership request rate limiting
- Protection against spam
- Server-side authorization
- Input validation
- Safe rendering of user-generated content

Blocking should prevent future direct matchmaking between
the affected users.

Provide an appropriate administrative review mechanism
for reports.

Do not expose email addresses, private learning records,
precise locations or authentication information.

Review existing privacy settings before exposing personal
profiles to strangers.

Keep existing private groups private by default.

Do not automatically make any existing group public.

## 17.9 Database and architecture

Inspect existing group-related tables before making
schema changes.

Extend existing structures where practical.

Potential additions include:

- Group descriptions
- Group visibility
- Membership limits
- Minimum and maximum proficiency levels
- Membership approval settings
- Group roles
- Membership requests
- Group bans
- User blocks
- Moderation reports
- Last meaningful group activity
- Unread message tracking

Use backward-compatible database migrations.

Preserve existing group data.

Implement appropriate database indexes, constraints
and row-level security policies.

Enforce membership limits and permissions transactionally.

Ensure public discovery queries cannot return private
group information.

Use pagination or incremental loading for discovery.

Avoid unnecessary realtime subscriptions for groups
the user has not joined.

## 17.10 Empty states

Design thoughtful empty states for:

- No existing groups
- No matching public groups
- No available membership slots
- No messages
- No assigned opponent
- Pending membership request
- No completed matches
- No weekly rankings

When public discovery is empty, encourage users to create
their own group or invite friends.

Do not populate production environments with fictional
communities to make the platform appear active.

## 17.11 Testing

Verify the following using isolated test accounts:

1. A user can create a public group.
2. A user can create a private group.
3. Existing groups remain private.
4. Public groups appear in discovery.
5. Private groups cannot be discovered through search.
6. Language and proficiency filters work correctly.
7. Users can join open groups.
8. Users can request membership.
9. Authorized users can approve membership requests.
10. Concurrent joins cannot exceed maximum capacity.
11. Random group discovery assigns compatible groups.
12. Banned users cannot rejoin through alternative routes.
13. Non-members cannot read private chat messages.
14. Blocked users cannot be matched together.
15. Moderators cannot exceed their permissions.
16. Multiple memberships do not duplicate learning XP.
17. Group leaderboards remain independent.
18. All six languages work with group creation.
19. Existing daily competition functionality remains intact.
20. All new interfaces work on mobile and desktop.

## 17.12 Scope and cost constraints

Do not implement the following during this iteration:

- Official global language groups
- Automatically generated communities
- Global leagues
- Global leaderboards
- Group profile pictures
- Group image uploads
- Direct messaging
- Paid moderation services
- Unrelated social media functionality

Reuse the existing backend, authentication, realtime
infrastructure and design system.

Maintain zero-cost operation wherever possible.

Integrate this functionality into the existing agent
workflow and implementation plan.

Do not create additional agents unnecessarily.

Have an independent reviewer verify privacy,
authorization and membership capacity enforcement.

Update PROJECT_STATE.md after implementation.
