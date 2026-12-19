import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useT } from '../lib/i18n';
import { api, ApiError } from '../lib/api';
import { Mascot } from '../components/art';
import { PageTitle, Shell } from '../components/ui';
import { Home } from '../components/practice/Home';
import type { Preset } from '../components/practice/Setup';
import { Session } from '../components/practice/Session';
import { Summary } from '../components/practice/Summary';
import type { FinishData, Mode, Options, SessionData, Source } from '../components/practice/types';
import { SOURCE_LIST } from '../components/practice/sources';

type Phase = { name: 'setup' } | { name: 'run'; session: SessionData; options: Options } | { name: 'done'; data: FinishData; options: Options };

/** /practice — Öva. Query: ?words=id,id (practise selected words), ?source=due|difficult|favorites|…, ?mode=flashcards|… */
export default function Practice() {
  const { t } = useT();
  const [params, setParams] = useSearchParams();
  const [phase, setPhase] = useState<Phase>({ name: 'setup' });
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [setupKey, setSetupKey] = useState(0);

  const preset = useMemo<Preset>(() => {
    const ids = (params.get('words') ?? '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 100);
    const source = params.get('source') as Source | null;
    const mode = params.get('mode') as Mode | null;
    return {
      vocabIds: ids.length ? ids : undefined, lang: ids[0]?.split(':')[0],
      source: source && SOURCE_LIST.includes(source) ? source : undefined, mode: mode ?? undefined,
    };
  }, [params]);

  const start = useCallback(async (o: Options) => {
    setStarting(true);
    setError(null);
    try {
      const session = await api<SessionData>('/practice/sessions', {
        body: { lang: o.lang, mode: o.mode, source: o.source, size: o.size, direction: o.direction, replay: o.replay === true, filters: { level: o.level, pos: o.pos, collectionId: o.collectionId, vocabIds: o.vocabIds } },
      });
      setPhase({ name: 'run', session, options: o });
      window.scrollTo({ top: 0 });
    } catch (e) {
      setError(e instanceof ApiError ? e.code : 'server_error');
    } finally {
      setStarting(false);
    }
  }, []);

  const toSetup = useCallback(() => { setPhase({ name: 'setup' }); setSetupKey((k) => k + 1); }, []);

  const running = phase.name === 'run';
  const repeatMistakes = (data: FinishData, o: Options) => void start({ ...o, lang: data.lang, source: 'words', vocabIds: data.mistakeIds, mode: o.mode === 'review' ? 'flashcards' : o.mode, size: Math.min(30, Math.max(5, data.mistakeIds.length)), replay: true });

  return (
    <Shell immersive={running}>
      {!running && <PageTitle art={<Mascot mood="happy" size={72} />}>{t('prTitle')}</PageTitle>}
      {phase.name === 'setup' && (
        <Home key={setupKey} preset={preset} starting={starting} error={error} onStart={start} onClearPreset={() => setParams({}, { replace: true })} />
      )}
      {phase.name === 'run' && <Session session={phase.session} onQuit={toSetup} onFinished={(data) => { setPhase({ name: 'done', data, options: phase.options }); window.scrollTo({ top: 0 }); }} />}
      {phase.name === 'done' && (
        <Summary
          data={phase.data} onEnd={toSetup}
          onRepeatMistakes={() => repeatMistakes(phase.data, phase.options)}
          onMore={() => void start({ lang: phase.data.lang, mode: 'flashcards', source: 'level', size: 10, direction: 'target_meaning' })}
        />
      )}
    </Shell>
  );
}
