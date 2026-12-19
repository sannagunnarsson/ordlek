import { useMemo, useState } from 'react';
import { useT } from '../../lib/i18n';
import { PosLabel, isCjk } from '../ui';
import { AnswerField, Feedback, Prompt, SpeakButton, useAnswer, useVoice, type ExerciseProps } from './common';

const Submit = ({ onClick, disabled, busy }: { onClick: () => void; disabled?: boolean; busy?: boolean }) => {
  const { t } = useT();
  return <button type="button" className="btn-ink mt-4 w-full min-h-12" disabled={disabled || busy} onClick={onClick}>{t('prSubmit')}</button>;
};

const Title = ({ children }: { children: string }) => <h2 className="mb-3 text-xl font-extrabold">{children}</h2>;

// --- written translation ------------------------------------------------------------------------------------------------
export function Translate({ item, lang, submit, onNext, last }: ExerciseProps) {
  const { t } = useT();
  const { result, busy, send } = useAnswer(submit);
  const [text, setText] = useState('');
  const [pending, setPending] = useState(false);
  const go = () => !pending && text.trim() && send({ item: item.n, answer: text });
  const label = item.expect === 'meaning' ? t('prTypeMeaning') : item.expect === 'pinyin' ? t('prTypePinyin') : item.expect === 'kana' ? t('prTypeKana') : t('prTypeWord');
  const promptIsTarget = item.expect === 'meaning' || item.expect === 'pinyin' || item.expect === 'kana';
  return (
    <div>
      <Prompt>
        {item.pos && <p className="mb-1 text-xs uppercase tracking-wide text-white/60"><PosLabel pos={item.pos} /></p>}
        <p lang={promptIsTarget || item.direction === 'pinyin_hanzi' ? lang : undefined} className={`${isCjk(lang) && promptIsTarget ? 'cjk' : ''} break-words text-4xl font-extrabold leading-tight sm:text-5xl`}>{item.prompt}</p>
        {item.reading && <p className="mt-1 text-white/70">{item.reading}</p>}
      </Prompt>
      <div className="mt-5">
        <AnswerField value={text} onChange={setText} onSubmit={go} lang={item.expect === 'meaning' ? '' : lang} label={label} disabled={Boolean(result)} target={item.expect === 'target'} onPending={setPending} />
        {!result && <Submit onClick={go} disabled={!text.trim() || pending} busy={busy} />}
      </div>
      {result && <Feedback result={result} onNext={onNext} last={last} lang={lang} />}
    </div>
  );
}

// --- gap fill ------------------------------------------------------------------------------------------------------------
export function Gap({ item, lang, submit, onNext, last }: ExerciseProps) {
  const { t } = useT();
  const { result, busy, send } = useAnswer(submit);
  const [text, setText] = useState('');
  const [hint, setHint] = useState(false);
  const cjk = isCjk(lang);
  const options = item.options as string[] | null;
  return (
    <div>
      <Title>{t('prGapTitle')}</Title>
      <div className="panel p-5">
        <p lang={lang} className={`${cjk ? 'cjk' : ''} text-2xl leading-relaxed`}>
          {item.before}
          <span className="mx-1 inline-block min-w-16 border-b-4 border-ink px-2 text-center font-extrabold">{result ? (result.correct ? text || result.expected : result.expected) : '\u00a0\u00a0\u00a0'}</span>
          {item.after}
        </p>
        {item.translation && <p className="mt-2 text-ink-soft">{item.translation}</p>}
        {!options && !result && (
          <button type="button" className="btn-quiet mt-2" aria-expanded={hint} onClick={() => setHint((v) => !v)}>{item.hintKind === 'first' ? t('prGapHintFirst') : t('prGapHint')}{hint ? `: ${item.hint}` : ''}</button>
        )}
      </div>
      {options ? (
        <div className="mt-4 grid grid-cols-2 gap-2">
          {options.map((o) => (
            <button key={o} type="button" lang={lang} disabled={Boolean(result) || busy} className={`btn-ghost min-h-14 text-xl ${cjk ? 'cjk' : ''} ${result && o === result.expected ? 'bg-good/20' : ''}`}
              onClick={() => { setText(o); void send({ item: item.n, answer: o }); }}>{o}</button>
          ))}
        </div>
      ) : (
        <div className="mt-4">
          <AnswerField value={text} onChange={setText} onSubmit={() => text.trim() && send({ item: item.n, answer: text })} lang={lang} label={t('prTypeWord')} disabled={Boolean(result)} />
          {!result && <Submit onClick={() => send({ item: item.n, answer: text })} disabled={!text.trim()} busy={busy} />}
        </div>
      )}
      {result && <Feedback result={result} onNext={onNext} last={last} lang={lang} />}
    </div>
  );
}

// --- sentence building ----------------------------------------------------------------------------------------------------
export function Build({ item, lang, submit, onNext, last }: ExerciseProps) {
  const { t } = useT();
  const { result, busy, send } = useAnswer(submit);
  const tiles = item.tiles as { id: string; text: string }[];
  const [order, setOrder] = useState<string[]>([]);
  const byId = useMemo(() => new Map(tiles.map((x) => [x.id, x.text])), [tiles]);
  const left = tiles.filter((x) => !order.includes(x.id));
  const cjk = isCjk(lang);
  return (
    <div>
      <Title>{t('prBuildTitle')}</Title>
      {item.translation && <p className="mb-3 text-lg">{item.translation}</p>}
      <div aria-label={t('prBuildTitle')} className={`panel flex min-h-20 flex-wrap items-center gap-2 p-3 ${result ? (result.correct ? 'ring-2 ring-good' : 'ring-2 ring-bad') : ''}`}>
        {order.length === 0 && <span className="text-ink-soft">{t('prBuildEmpty')}</span>}
        {order.map((id) => (
          <button key={id} type="button" disabled={Boolean(result)} lang={lang} onClick={() => setOrder(order.filter((x) => x !== id))}
            className={`btn-ink min-h-11 px-3 py-1.5 text-lg ${cjk ? 'cjk' : ''}`}>{byId.get(id)}</button>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {left.map((x) => (
          <button key={x.id} type="button" disabled={Boolean(result)} lang={lang} onClick={() => setOrder([...order, x.id])}
            className={`btn-ghost min-h-11 px-3 py-1.5 text-lg ${cjk ? 'cjk' : ''}`}>{x.text}</button>
        ))}
      </div>
      {!result && (
        <div className="mt-2 flex items-center gap-2">
          <Submit onClick={() => send({ item: item.n, order })} disabled={order.length !== tiles.length} busy={busy} />
        </div>
      )}
      {!result && order.length > 0 && <button type="button" className="btn-quiet mt-1" onClick={() => setOrder([])}>{t('prBuildReset')}</button>}
      {result && <Feedback result={{ ...result, expected: result.expected }} onNext={onNext} last={last} lang={lang} />}
    </div>
  );
}

// --- match -----------------------------------------------------------------------------------------------------------------
export function Match({ item, lang, submit, onNext, last }: ExerciseProps) {
  const { t } = useT();
  const { result, busy, send } = useAnswer(submit);
  const left = item.left as { id: string; text: string; sub: string | null }[];
  const right = item.right as { id: string; text: string }[];
  const [pairs, setPairs] = useState<Record<string, string>>({});
  const [pick, setPick] = useState<string | null>(null);
  const num = (l: string) => left.findIndex((x) => x.id === l) + 1;
  const rightOf = (r: string) => Object.entries(pairs).find(([, v]) => v === r)?.[0];
  const cjk = isCjk(lang);
  const chooseLeft = (id: string) => {
    if (pairs[id]) { const { [id]: _, ...rest } = pairs; setPairs(rest); setPick(null); } else setPick(id === pick ? null : id);
  };
  const chooseRight = (id: string) => {
    const owner = rightOf(id);
    if (owner) { const { [owner]: _, ...rest } = pairs; setPairs(rest); return; }
    if (!pick) return;
    setPairs({ ...pairs, [pick]: id });
    setPick(null);
  };
  const done = Object.keys(pairs).length === left.length;
  return (
    <div>
      <Title>{t('prMatchTitle')}</Title>
      <p className="mb-3 text-sm text-ink-soft">{t('prMatchHelp')}</p>
      <div className="grid grid-cols-2 gap-3">
        <ul className="space-y-2" aria-label="1">
          {left.map((l) => (
            <li key={l.id}>
              <button type="button" disabled={Boolean(result)} aria-pressed={pick === l.id || Boolean(pairs[l.id])} lang={lang} onClick={() => chooseLeft(l.id)}
                className={`flex min-h-14 w-full items-center justify-between gap-2 rounded-2xl px-3 py-2 text-left text-lg font-bold ring-2 ring-ink ${pick === l.id ? 'bg-accent' : pairs[l.id] ? 'bg-paper-deep' : 'bg-white/70'} ${cjk ? 'cjk' : ''}`}>
                <span className="min-w-0 break-words">{l.text}{l.sub && <span className="block text-xs font-normal text-ink-soft">{l.sub}</span>}</span>
                {pairs[l.id] && <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-ink text-xs text-paper">{num(l.id)}</span>}
              </button>
            </li>
          ))}
        </ul>
        <ul className="space-y-2" aria-label="2">
          {right.map((r) => {
            const owner = rightOf(r.id);
            return (
              <li key={r.id}>
                <button type="button" disabled={Boolean(result) || (!pick && !owner)} onClick={() => chooseRight(r.id)}
                  className={`flex min-h-14 w-full items-center justify-between gap-2 rounded-2xl px-3 py-2 text-left ring-2 ring-ink ${owner ? 'bg-paper-deep' : 'bg-white/70'}`}>
                  <span className="min-w-0 break-words">{r.text}</span>
                  {owner && <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-ink text-xs text-paper">{num(owner)}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      {!result && <Submit onClick={() => send({ item: item.n, pairs: Object.entries(pairs) })} disabled={!done} busy={busy} />}
      {result && <Feedback result={result} onNext={onNext} last={last} lang={lang} />}
    </div>
  );
}

// --- Mandarin tones ---------------------------------------------------------------------------------------------------------
export function Tones({ item, lang, submit, onNext, last }: ExerciseProps) {
  const { t } = useT();
  const { result, busy, send } = useAnswer(submit);
  const syl = item.syllables as string[];
  const [tones, setTones] = useState<number[]>(syl.map(() => 0));
  const marks = ['ˉ', 'ˊ', 'ˇ', 'ˋ', '·'];
  const names = [t('prTone1'), t('prTone2'), t('prTone3'), t('prTone4'), t('prTone5')];
  return (
    <div>
      <Title>{t('prTonesTitle')}</Title>
      <Prompt><p lang="zh" className="cjk text-6xl font-extrabold">{item.text}</p></Prompt>
      <div className="mt-4 space-y-3">
        {syl.map((s, i) => (
          <fieldset key={i} className="panel p-3">
            <legend className="px-1 text-xl font-bold">{s}</legend>
            <div className="grid grid-cols-5 gap-2">
              {marks.map((m, k) => (
                <button key={k} type="button" disabled={Boolean(result)} aria-label={names[k]} aria-pressed={tones[i] === k + 1}
                  onClick={() => setTones(tones.map((x, j) => (j === i ? k + 1 : x)))}
                  className={`btn min-h-12 px-0 text-xl ring-2 ring-ink ${tones[i] === k + 1 ? 'bg-accent' : 'bg-white/70'}`}>{k < 4 ? k + 1 : '0'}<span className="ml-0.5 text-base" aria-hidden="true">{m}</span></button>
              ))}
            </div>
          </fieldset>
        ))}
      </div>
      {!result && <Submit onClick={() => send({ item: item.n, tones: tones.map((x) => x) })} disabled={tones.some((x) => !x)} busy={busy} />}
      {result && <Feedback result={{ ...result, expected: result.expected.replace(/5/g, '0') }} onNext={onNext} last={last} lang={lang} />}
    </div>
  );
}

// --- characters (look-alike homophones) ----------------------------------------------------------------------------------------
export function Characters({ item, lang, submit, onNext, last }: ExerciseProps) {
  const { t } = useT();
  const { result, busy, send } = useAnswer(submit);
  const [chosen, setChosen] = useState<string | null>(null);
  return (
    <div>
      <Title>{t('prCharTitle')}</Title>
      <Prompt>
        <p className="text-3xl font-extrabold">{item.pinyin}</p>
        <p className="mt-1 text-white/80">{item.gloss}{item.pos ? <> · <PosLabel pos={item.pos} /></> : null}</p>
      </Prompt>
      <p className="mb-2 mt-3 text-sm text-ink-soft">{t('prCharHelp')}</p>
      <div className="grid grid-cols-2 gap-2">
        {(item.options as string[]).map((o) => (
          <button key={o} type="button" lang="zh" disabled={Boolean(result) || busy} aria-pressed={chosen === o}
            onClick={() => { setChosen(o); void send({ item: item.n, answer: o }); }}
            className={`btn-ghost cjk min-h-20 text-4xl ${result && o === result.expected ? 'bg-good/20' : chosen === o && result ? 'bg-bad/20' : ''}`}>{o}</button>
        ))}
      </div>
      {result && <Feedback result={result} onNext={onNext} last={last} lang={lang} />}
    </div>
  );
}

// --- listening / dictation (browser speech synthesis) -----------------------------------------------------------------------------
export function Listen({ item, lang, submit, onNext, last }: ExerciseProps) {
  const { t } = useT();
  const { has } = useVoice(lang);
  const { result, busy, send } = useAnswer(submit);
  const [text, setText] = useState('');
  const [shown, setShown] = useState(false);
  const [pending, setPending] = useState(false);
  const dictation = item.kind === 'dictation';
  return (
    <div>
      <Title>{dictation ? t('prDictTitle') : t('prListenTitle')}</Title>
      <Prompt>
        {has ? <SpeakButton text={item.speak} lang={lang} /> : <p className="text-white/80">{t('prNoVoice')}</p>}
        {(shown || !has) && <p lang={lang} className={`${isCjk(lang) ? 'cjk' : ''} mt-3 text-4xl font-extrabold`}>{item.speak}</p>}
        {has && !shown && <button type="button" className="btn-quiet mt-2 text-white" onClick={() => setShown(true)}>{t('prShowText')}</button>}
      </Prompt>
      {dictation ? (
        <div className="mt-4">
          <AnswerField value={text} onChange={setText} onSubmit={() => !pending && text.trim() && send({ item: item.n, answer: text })} lang={lang} label={t('prTypeWord')} disabled={Boolean(result)} autoFocus={false} target onPending={setPending} />
          {!result && <Submit onClick={() => send({ item: item.n, answer: text })} disabled={!text.trim() || pending} busy={busy} />}
        </div>
      ) : (
        <div className="mt-4 grid gap-2">
          {(item.options as string[]).map((o) => (
            <button key={o} type="button" disabled={Boolean(result) || busy} onClick={() => void send({ item: item.n, answer: o })}
              className={`btn-ghost min-h-14 justify-start text-left text-lg ${result && o === result.expected ? 'bg-good/20' : ''}`}>{o}</button>
          ))}
        </div>
      )}
      {result && <Feedback result={result} onNext={onNext} last={last} lang={lang} />}
    </div>
  );
}

// --- generic grammar exercises ----------------------------------------------------------------------------------------------
// One component for article, gender, verb form, singular/plural and adjective agreement in every language: the server decides
// what to ask from shared/grammar.ts, this only draws it.
export function Grammar({ item, lang, submit, onNext, last }: ExerciseProps) {
  const { t, lang: ui } = useT();
  const { result, busy, send } = useAnswer(submit);
  const [text, setText] = useState('');
  const task = item.task as 'article' | 'gender' | 'conjugation' | 'plural' | 'agreement';
  const options = item.options as string[] | null;
  const genderKey = (g: string) => t(`prGender_${g}` as 'prGender_m');
  const title = task === 'article' ? t('prGrArticle') : task === 'gender' ? t('prGrGender') : task === 'plural' ? (item.from === 'sg' ? t('prGrPluralTo') : t('prGrPluralFrom')) : task === 'conjugation' ? t('prGrConj') : t('prGrAgree');
  const shown = task === 'plural' || task === 'agreement' ? (item.shown as string) : (item.lemma as string);
  const tense = item.tense as { en: string; sv: string } | undefined;
  const person = item.personLabel as { en: string; sv: string } | undefined;
  const ask = task === 'conjugation'
    ? `${tense?.[ui] ?? ''} · ${item.pronoun ?? person?.[ui] ?? ''}`
    : task === 'agreement' ? t(`prAgree_${item.target}` as 'prAgree_ms') : null;
  return (
    <div>
      <Title>{title}</Title>
      <Prompt>
        {item.pos && <p className="mb-1 text-xs uppercase tracking-wide text-white/60"><PosLabel pos={item.pos} /></p>}
        <p lang={lang} className="break-words text-5xl font-extrabold leading-tight">{shown}</p>
        {item.gloss && <p className="mt-1 text-white/80">{item.gloss}</p>}
        {ask && <p className="mt-3 rounded-full bg-white/10 px-3 py-1 text-lg font-semibold">{ask}</p>}
      </Prompt>
      {options ? (
        <div className="mt-4 grid grid-cols-2 gap-2">
          {options.map((o) => (
            <button key={o} type="button" lang={task === 'article' ? lang : undefined} disabled={Boolean(result) || busy}
              onClick={() => { setText(o); void send({ item: item.n, answer: o }); }}
              className={`btn-ghost min-h-16 text-2xl ${result && o === result.expected ? 'bg-good/20' : result && o === text ? 'bg-bad/20' : ''}`}>{task === 'gender' ? genderKey(o) : o}</button>
          ))}
        </div>
      ) : (
        <div className="mt-4">
          <AnswerField value={text} onChange={setText} onSubmit={() => text.trim() && send({ item: item.n, answer: text })} lang={lang} label={t('prGrTypeAnswer')} disabled={Boolean(result)} />
          {!result && <Submit onClick={() => send({ item: item.n, answer: text })} disabled={!text.trim()} busy={busy} />}
        </div>
      )}
      {result && <Feedback result={{ ...result, expected: task === 'gender' ? genderKey(result.expected) : result.expected }} onNext={onNext} last={last} lang={lang} />}
    </div>
  );
}
