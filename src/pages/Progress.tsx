import { useNavigate, useSearchParams } from 'react-router';
import { useT } from '../lib/i18n';
import { useApi } from '../lib/session';
import { ErrorNote, Shell, Spinner } from '../components/ui';
import { DuelStats, Overview, type Stats } from '../components/StatsBlock';
import { PracticeStats } from '../components/practice/PracticeStats';
import { TabBar } from '../components/groups/shared';

type Tab = 'overview' | 'practice' | 'duels';

/** Three short views instead of one long page. Reached from Profile, the week on Today, and the sidebar. */
export default function Progress() {
  const { t } = useT();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const tab = (['overview', 'practice', 'duels'] as const).find((x) => x === params.get('tab')) ?? 'overview';
  const { data, error, reload } = useApi<Stats>('/stats');
  return (
    <Shell title={t('progress')} width="wide">
      <TabBar<Tab> label={t('progress')} value={tab} onChange={(v) => nav(v === 'overview' ? '/progress' : `/progress?tab=${v}`, { replace: true })}
        tabs={[{ value: 'overview', label: t('pgOverview') }, { value: 'practice', label: t('pgPractice') }, { value: 'duels', label: t('pgDuels') }]} />
      <div role="tabpanel" aria-label={t(({ overview: 'pgOverview', practice: 'pgPractice', duels: 'pgDuels' } as const)[tab])}>
        {tab === 'practice' ? <PracticeStats /> : error && !data ? <ErrorNote code={error.code} onRetry={reload} /> : !data ? <Spinner /> : tab === 'overview' ? <Overview s={data} /> : <DuelStats s={data} />}
      </div>
    </Shell>
  );
}
