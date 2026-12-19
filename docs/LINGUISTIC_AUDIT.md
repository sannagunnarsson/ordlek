# Linguistic audit (iteration 5, Agent A)

**This is a sample-based review plus automated hygiene checks. It is not a complete verification of the vocabulary.**
Judgements are from the reviewer's own language knowledge, not from native-speaker or dictionary cross-checking. Confidence is stated per item.

## Method
- `node scripts/vocab/audit.mjs [--md] [--strict] [--lang=zh,fr]` (helpers in `scripts/vocab/audit-lib.mjs`, tests in `tests/unit/vocab-audit.test.ts`). Report only; exit 0 unless `--strict`.
- Checks: required fields, duplicate id / lemma+pos, level validity (`shared/languages.ts`), missing en/sv, gloss hygiene (`glossIssue` plus case-jargon and unbalanced parentheses; Swedish grammar jargon), pinyin (syllable parse, `u:` = ü accepted), kana, noun gender/article, sense example indexes and sense/entry pos.
- Manual sample, per language: 40 lowest-level, lowest `freqRank` entries + 10 pseudo-random entries from level index >= 2 (B1+/HSK3+/N3+), fixed seed. **50 per language, 300 total.**
  Japanese has no `freqRank`, so its "top 40" are the first 40 N5 entries in file order (alphabetical by reading, all あ-): not a frequency sample.
- Reviewed per entry: gloss correctness, missing common alternatives, word class, gender/article, reading.

## Automated counts (entries: zh 2949, ja 3000, fr 3000, sv 3000, es 5000, it 5000)
| check | zh | ja | fr | sv | es | it |
|---|---|---|---|---|---|---|
| entries | 2949 | 3000 | 3000 | 3000 | 5000 | 5000 |
| duplicate_lemma_pos | 0 | 17 | 0 | 0 | 0 | 0 |
| gloss_en:fragment | 224 | 122 | 4 | 0 | 8 | 2 |
| gloss_en:jargon | 8 | 4 | 0 | 2 | 3 | 6 |
| gloss_en:modal | 0 | 0 | 0 | 1 | 0 | 0 |
| gloss_en:unbalanced | 1 | 1 | 0 | 9 | 0 | 1 |
| gloss_sv:jargon | 0 | 0 | 1 | 0 | 0 | 0 |
| gloss_sv:unbalanced | 0 | 1 | 0 | 0 | 0 | 0 |
| invalid_kana | 0 | 1 | 0 | 0 | 0 | 0 |
| missing_sv | 1100 | 1128 | 453 | 3000 | 875 | 1244 |
| noun_no_gender | 0 | 0 | 0 | 2 | 0 | 4 |

Zero for every language: missing required fields, duplicate ids, invalid levels, missing en, invalid pinyin, sense example index out of range, sense pos conflicts.
Notes: `missing_sv` is by design for sv (Swedish lemmas have no sv gloss). `gloss_en:fragment` is mostly modifier-like glosses starting with "the/at/for" (e.g. zh 来 "the coming", 现在 "at present"): many are legitimate adverbial phrases, so treat as a review queue, not as errors. ja duplicates are homographs with different readings (開く あく/ひらく): expected, ids carry a `:2` suffix. 2 sv + 4 it nouns lack gender (it:giorni, it:rose are plural forms, it:roma, it:red names/loanwords; sv:norr, sv:åratal).

## Issues found in the sample (suggested data fixes, not applied)
Severity: H = wrong or misleading for a beginner, M = notable gap, L = cosmetic.

### High confidence
| id | problem | suggested fix |
|---|---|---|
| it:quando:conjunction | glosses "since / ever since": the core meaning "when" is absent | en "when"; sv "när" |
| it:ora:conjunction | main glosses "and yet / next"; the A1 meaning is now / hour | pos adverb/noun, en "now", "hour" |
| it:solo:conjunction | main glosses "but / only / if only"; the A1 meaning is alone / only | pos adjective/adverb, en "alone", "only" |
| it:bene:noun | A1 sense is adverb "well"; noun "good / goods" shown first, sv "godhet" | lead with adverb "well" (sv bra, väl) |
| it:cosa:pronoun | main gloss "what? / what!"; the A1 meaning is noun "thing" | pos noun, en "thing" (sv sak, ting) |
| it:dovere:verb | no "must / should", sv only "vara skyldig" | en "must", sv "måste", "bör" |
| fr:pas:adverb | glosses "don't / doesn't / etc / mostly with voilà"; no "not" | en "not"; drop "etc" and "mostly with voilà" |
| fr:quand:conjunction | glosses "whenever" only; sv empty | en "when", sv "när" |
| fr:lui:pronoun | sv only "henne" (lui is "honom" / "henne") | sv "honom", "henne" |
| fr:mon:determiner | gloss "Followed by rank" (junk) | remove |
| fr:vouloir:verb | gloss "to forms rhetorical questions" (junk) | remove |
| fr:chinois:noun | "Greek", "chinois" as glosses; sv "kinamat / kinakäk" instead of "kines / kinesiska" | en "Chinese (person / language)", sv "kines", "kinesiska" |
| es:ya:adverb | no "already" (the commonest meaning), sv empty | en "already", sv "redan" |
| es:solo:adjective | no "alone / by oneself"; sv only "enda" | en "alone", sv "ensam", "bara" |
| es:todo:determiner | sv only "hel" | sv "alla", "allt", "varje" |
| es:sí:particle | gloss "Functions similarly to English do" (junk) | remove |
| sv:kunna:verb | gloss `to "to can"` (junk), no "can" | en "can" |
| sv:skola:verb | gloss "to promises and decisions" (fragment); shall/will missing | en "shall", "will" |
| sv:när:adverb | only "as"; "when" missing | en "when" |
| sv:måste:verb | only "to have to" | add "must" |
| sv:att:conjunction | only "that"; the infinitive marker "to" missing | add "to" |
| sv:han:pronoun | glosses "masculine", "nominative case" (jargon) | remove |
| sv:den:determiner | gloss "one" (wrong); should be it / that / the | fix |
| zh:着:particle | first reading zhāo with glosses "move / trick / all right!"; HSK1 particle is zhe (aspect marker, no gloss) | reading zhe for the particle sense, grammar note |
| zh:咱们:pronoun | gloss "we or us spoken to)" (unbalanced) | "we (including the listener)" |
| ja:明後日:adverb | gloss "wrong" (junk) | remove |
| ja:雨:noun | gloss "the November suit" (hanafuda sense) | remove |
| ja:余り:adjective | pos adjective, glosses all noun senses; the common adverb use "not very / not much" is missing | add; see accept.json |
| ja:犬 / sv:konstnär, sv:kopp | broken parenthetical fragments ("dog familiaris)", "cup drinks)") | clean glosses (9 sv, 1 ja, 1 zh, 1 it unbalanced in total) |

### Medium / uncertain
- zh:在:preposition and zh:没有:verb: sv "vid" only / empty; zh:这, 中, 打扮, 吧 have empty sv.
- ja:秋, 朝, 明日, 明後日: pos "adverb" where noun is expected (JMdict n-adv); ja:青, 赤, 後, 余り: pos "adjective" for noun entries. (medium)
- ja:浴びる "to dash over oneself / to take" and ja:暖かい "having enough money": odd first/other senses. (medium)
- ja:あの "the" gloss, 暑い and 熱い both sv "varm / het" (collision in recall). (uncertain)
- fr:chinois, fr:aile: "ala" gloss; fr:confus ok. fr:concevoir sv "designa" is a weak match for "conceive". (uncertain)
- sv:unna (A1), sv:analog (A1): levels look too easy (levelSource estimated). (medium)
- sv:komma "to make" gloss; sv:dess "At a specific given time" gloss. (medium)
- it:stare: glosses "stay / remain / keep" lack "be" (sto bene). Added to accept.json. (medium)
- es:relacionado sv "släkt" is a weak match for "related". (uncertain)
- es:hablar gloss "to sometimes online" (junk, high); es:bueno "to treat well" (fragment). (L)
- it:che main glosses include "proscribed spelling of ché" (junk, L).
- Gender/article, reading, plural data in the 40 fr/es/it sampled nouns matched my knowledge (fr tueur m, aile f, plancher m, courrier m; es vez f, algodón m, relato m; it cimice f, blog m, carbone m, organismo m with l'/gli). No gender errors found. (sample only)

## accept.json additions (37 entries, existing 9 entries kept)
Isolated-recall alternatives only (every id verified to exist in the datasets; none are pronoun case or plural forms):
zh (6): 在, 没有, 会, 要, 到, 这. ja (1): 余り. fr (6): pas, quand, pouvoir, devoir, lui, tout. sv (10): kunna, skola, måste, när, att, som, för, den, ett, så. es (6): solo, ya, todo, del, las, que. it (8): stare, dovere, quando, ora, solo, bene, cosa, tremendo.
Each carries a `note` naming the sense. Several only cover meanings that are already listed on the `senses` array (e.g. it:ora "now"), which is harmless but lets recall work even for the wrong primary entry.

## Limitations
- 300 of ~21,900 entries (about 1.4 %) reviewed, biased to the most frequent / lowest-level words, which are the hardest to gloss (function words). Random higher-level entries (10 per language) are too few to estimate an error rate.
- No example sentences, memory aids (data/memory), or sense-level examples were reviewed this iteration, only the counts above.
- No external dictionary or native review; "uncertain" items are exactly that.
- Data files were not edited. The fix list above should be applied in the build scripts / overrides (`data/vocab/overrides/*`), not by hand-editing the generated JSON.
