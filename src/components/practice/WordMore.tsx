import { ReportProblem, WORD_PROBLEMS } from '../EvaluationNote';
import { useT, POS_LABEL, type Key } from '../../lib/i18n';
import { useSession } from '../../lib/session';
import { getGrammar } from '../../../shared/grammar';
import type { LangCode } from '../../../shared/languages';
import { LevelBadge } from '../ui';
import { AboveLevelLabel, meanings, orderedExamples, type Word } from '../play';
import { ReadingText, ReadingToggle } from '../reading';

/** Everything that is not needed for a single review: other meanings, grammar, more examples, level and sources. Closed by default. */
const GENDER_KEY = { m: 'prGender_m', f: 'prGender_f', n: 'prGender_n', c: 'prGender_c' } as const satisfies Record<string, Key>;
const AGREE_KEY = { ms: 'prAgree_ms', fs: 'prAgree_fs', mp: 'prAgree_mp', fp: 'prAgree_fp' } as const satisfies Record<string, Key>;

export function WordMore({ word, note }: { word: Word; note?: { note: string; mnemonic: string } | null }) {
  const { t, lang: ui } = useT();
  const { me } = useSession();
  const tl = me?.translationLang ?? 'en';
  const g = getGrammar(word.lang as LangCode, word.pos, word.grammar, word.lemma);
  const means = meanings(word, tl).slice(1);
  const examples = orderedExamples(word, tl);
  const sources = [...new Set([...(word.sources ?? []), ...examples.map((e) => (e.source?.startsWith('ordlek:') ? 'Ordlek (CC0)' : e.source)).filter(Boolean)])];
  const tenses = Object.entries(g.verb?.tenses ?? {});
  const facts: [string, string][] = [];
  if (g.gender && g.gender !== 'mf') facts.push([ui === 'sv' ? 'Genus' : 'Gender', t(GENDER_KEY[g.gender])]);
  const art = g.article?.def || g.article?.indef || g.sv?.article;
  if (art) facts.push([ui === 'sv' ? 'Artikel' : 'Article', [g.article?.indef, g.article?.def].filter(Boolean).join(' · ') || art]);
  const pl = g.plural ?? g.sv?.plural;
  if (pl) facts.push([ui === 'sv' ? 'Plural' : 'Plural', pl]);
  if (g.sv?.definite) facts.push([ui === 'sv' ? 'Bestämd form' : 'Definite', g.sv.definite]);
  if (g.adj) for (const k of ['ms', 'fs', 'mp', 'fp'] as const) if (g.adj[k]) facts.push([t(AGREE_KEY[k]), g.adj[k]]);
  if (g.verb?.auxiliary) facts.push([ui === 'sv' ? 'Hjälpverb' : 'Auxiliary', g.verb.auxiliary]);
  const principal = Object.entries(g.principal ?? {});
  return (
    <div className="space-y-4 text-[0.95rem]">
      <div className="flex flex-wrap items-center gap-2">
        <span className="chip">{POS_LABEL[word.pos]?.[ui] ?? word.pos}</span>
        <LevelBadge level={word.level} source={word.levelSource} />
        {word.freqRank && <span className="chip">#{word.freqRank}</span>}
      </div>
      {means.length > 0 && <p><span className="text-ink-soft">{ui === 'sv' ? 'Andra betydelser' : 'Other meanings'}: </span>{means.join(' · ')}</p>}
      {(facts.length > 0 || principal.length > 0) && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          {[...facts, ...principal.map(([k, v]) => [k, v] as [string, string])].map(([k, v]) => (
            <div key={k + v} className="contents"><dt className="text-ink-soft">{k}</dt><dd lang={word.lang} className="font-semibold">{v}</dd></div>
          ))}
        </dl>
      )}
      {tenses.length > 0 && (
        <details className="rounded-2xl bg-white/60 p-3 ring-1 ring-line">
          <summary className="min-h-11 cursor-pointer py-2 font-semibold">{ui === 'sv' ? 'Verbformer' : 'Verb forms'}</summary>
          <dl className="mt-1 space-y-2">
            {tenses.map(([id, forms]) => (
              <div key={id}>
                <dt className="text-sm text-ink-soft">{g.verb?.tenseLabels?.[id]?.[ui] ?? id}</dt>
                <dd lang={word.lang}>{forms.map((f, i) => `${g.verb?.pronouns?.[i] ? g.verb.pronouns[i] + ' ' : ''}${f}`).join(', ')}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
      {examples.length > 1 && (
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-ink-soft">{t('moreExamples')}</p><ReadingToggle lang={word.lang} /></div>
          <ul className="mt-1 space-y-3">
            {examples.slice(1, 4).map((ex, i) => (
              <li key={i}>
                <AboveLevelLabel ex={ex} className="mb-1" />
                <ReadingText text={ex.text} lang={word.lang} pinyin={ex.pinyin} ruby={ex.ruby} className="text-lg" />
                {(ex.translations?.[tl] ?? ex.translation) && <p className="text-ink-soft">{ex.translations?.[tl] ?? ex.translation}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {note && (note.note || note.mnemonic) && (
        <div className="rounded-2xl bg-accent/30 p-3"><p className="font-semibold">{t('prYourNote')}</p>{note.mnemonic && <p>{note.mnemonic}</p>}{note.note && <p>{note.note}</p>}</div>
      )}
      <ReportProblem vocabId={word.id} exercise="flashcard" categories={WORD_PROBLEMS} label={t('rpProblem')} />
      {sources.length > 0 && <p className="text-xs text-ink-soft"><span className="font-semibold">{t('prSourcesTitle')}:</span> {sources.join(' · ')}</p>}
    </div>
  );
}
