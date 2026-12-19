import { useT } from '../lib/i18n';
import { useApi } from '../lib/session';
import { Mascot } from '../components/art';
import { ErrorNote, PageTitle, Shell, Spinner } from '../components/ui';
import { StatsBlock, type Stats } from '../components/StatsBlock';
import { PracticeStats } from '../components/practice/PracticeStats';

export default function Progress() {
  const { t } = useT();
  const { data, error, reload } = useApi<Stats>('/stats');
  return (
    <Shell>
      <PageTitle art={<Mascot mood="happy" size={72} />}>{t('progress')}</PageTitle>
      {error && <ErrorNote code={error.code} onRetry={reload} />}
      {!data && !error && <Spinner />}
      {data && <StatsBlock s={data} />}
      {data && <PracticeStats />}
    </Shell>
  );
}
