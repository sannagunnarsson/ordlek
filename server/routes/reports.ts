import { Hono } from 'hono';
import { requireAuth, rateLimit, type AppEnv, type AuthUser } from '../auth.ts';
import { bad, forbidden, oneOf, readJson, str } from '../http.ts';
import { isLang } from '../../shared/languages.ts';
import { REPORT_CATEGORIES, REPORT_STATUSES, type ReportCategory } from '../../shared/reports.ts';
import { isSiteAdmin } from '../services/groups.ts';
import { createReport, decideReport, listCorrections, listReports, removeCorrection } from '../services/reports.ts';

export const reports = new Hono<AppEnv>();
reports.use('/content-reports', requireAuth);
reports.use('/evaluation-reports', requireAuth);
reports.use('/admin/content/*', requireAuth);

async function submit(user: AuthUser, b: Record<string, unknown>, category: ReportCategory) {
  await rateLimit(`report:${user.id}`, 20, 3600);
  await createReport(user, {
    category, vocabId: str(b, 'vocabId', { max: 120, optional: true }), sentenceId: str(b, 'sentenceId', { max: 60, optional: true }), lang: str(b, 'lang', { max: 5, optional: true }),
    exercise: str(b, 'exercise', { max: 40, optional: true }), answer: str(b, 'answer', { max: 300, optional: true }), verdict: str(b, 'verdict', { max: 40, optional: true }), comment: str(b, 'comment', { max: 500, optional: true }) || null,
  });
}
reports.post('/content-reports', async (c) => {
  const b = await readJson(c.req.raw);
  await submit(c.get('user'), b, oneOf(b, 'category', REPORT_CATEGORIES)!);
  return c.json({ ok: true });
});
// The address used by app versions that are still open in someone's browser.
reports.post('/evaluation-reports', async (c) => {
  await submit(c.get('user'), await readJson(c.req.raw), 'answer');
  return c.json({ ok: true });
});

// Review: usernames in ORDLEK_ADMINS only, checked on every request.
const admin = (user: AuthUser) => { if (!isSiteAdmin(user.username)) throw forbidden('not_site_admin'); };
reports.get('/admin/content/reports', async (c) => {
  admin(c.get('user'));
  const status = c.req.query('status') ?? 'open', lang = c.req.query('lang') || undefined, category = c.req.query('category') || undefined;
  if (status !== 'all' && !REPORT_STATUSES.includes(status as 'open')) throw bad('invalid_field', { field: 'status' });
  if (lang && !isLang(lang)) throw bad('invalid_field', { field: 'lang' });
  if (category && !REPORT_CATEGORIES.includes(category as ReportCategory)) throw bad('invalid_field', { field: 'category' });
  return c.json(await listReports({ status: status as 'open' | 'all', lang, category: category as ReportCategory | undefined }));
});
reports.post('/admin/content/reports/:id', async (c) => {
  const user = c.get('user');
  admin(user);
  const b = await readJson(c.req.raw);
  const action = oneOf(b, 'action', ['accept', 'primary', 'reject', 'resolve'] as const)!;
  await decideReport(user, c.req.param('id'), action === 'accept' || action === 'primary' ? { action, value: str(b, 'value', { max: 80 }) } : { action });
  return c.json({ ok: true });
});
reports.get('/admin/content/corrections', async (c) => { admin(c.get('user')); return c.json({ corrections: await listCorrections() }); });
reports.delete('/admin/content/corrections/:id', async (c) => { admin(c.get('user')); await removeCorrection(c.req.param('id')); return c.json({ ok: true }); });
