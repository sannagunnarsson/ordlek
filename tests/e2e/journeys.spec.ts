// Whole journeys through the interface, on a phone and on a computer: the day's lesson, a duel between two people, one
// language everywhere, and finding things again. Throwaway accounts on the throwaway database.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { address, testUser } from './fixtures';

const origin = 'http://localhost:4173';
let serial = 0;
async function player(browser: Browser, size: { width: number; height: number }, displayName: string, langs: Record<string, string> = { fr: 'A1' }) {
  const mobile = size.width < 800;
  const ctx = await browser.newContext({ viewport: size, isMobile: mobile, hasTouch: mobile, locale: 'en-GB', baseURL: origin, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  const call = async (method: string, path: string, data?: unknown, headers = {}) => {
    const r = await page.request.fetch(`/api${path}`, { method, data: data as object, headers: { origin, ...headers } });
    expect(r.ok(), `${method} ${path} ${r.status()}`).toBe(true);
    return r.json();
  };
  await call('POST', '/auth/register', { ...testUser(`j${serial++}${Math.random().toString(36).slice(2, 8)}_${displayName.toLowerCase()}`), timezone: 'Europe/Stockholm' }, { 'x-forwarded-for': address() });
  for (const [l, level] of Object.entries(langs)) await call('PUT', `/me/languages/${l}`, { level });
  await call('PATCH', '/me', { onboarded: true, displayName, uiLang: 'en', translationLang: 'en', activeLang: Object.keys(langs)[0] });
  return { ctx, page, call };
}
const noSideways = async (p: Page) => expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

/** The three words by revealing them, then a sentence. */
async function lesson(page: Page, sentence: string, meaning: string, send: RegExp) {
  await page.goto('/today');
  await page.getByRole('link', { name: 'Start today’s lesson' }).click();
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: 'Show answer' }).click();
    await expect(page.getByText('It means')).toBeVisible();
    await page.getByRole('button', { name: i < 2 ? 'Next word' : 'Write your sentence' }).click();
  }
  await expect(page.getByRole('heading', { name: 'Write a sentence' })).toBeVisible();
  await page.getByLabel('Your sentence', { exact: true }).fill(sentence);
  await page.getByLabel('What it means').fill(meaning);
  await page.getByRole('button', { name: send }).click();
  await expect(page.getByRole('heading', { name: 'You’re done for today' })).toBeVisible();
}

test('two people play a whole round and always see whose turn it is', async ({ browser }, info) => {
  const size = info.project.use.viewport!;
  const [a, b] = [await player(browser, size, 'Alma'), await player(browser, size, 'Anton')];
  const g = await a.call('POST', '/groups', { name: 'Round', visibility: 'private', lang: 'fr', wordMode: 'individual', allowMixedLanguages: false, allowMixedLevels: true, maxMembers: 5, timezone: 'Europe/Stockholm' });
  await b.call('POST', '/groups/join', { code: (await a.call('GET', `/groups/${g.id}`)).inviteCode });

  await lesson(a.page, 'Mon chat boit du café.', 'My cat drinks coffee.', /send to anton/i);
  await expect(a.page.getByText('Sentence sent to Anton')).toBeVisible();
  await expect(a.page.getByText('Waiting for Anton’s sentence')).toBeVisible();

  // Anton sees the waiting sentence before starting, and it is the main thing once the lesson is done.
  await b.page.goto('/today');
  await expect(b.page.getByRole('link', { name: /Alma wrote you a sentence/ })).toBeVisible();
  await lesson(b.page, 'Je mange le pain.', 'I eat the bread.', /send to alma/i);
  await b.page.getByRole('link', { name: 'Translate Alma’s sentence' }).click();
  await b.page.getByLabel('What does Alma mean?').fill('The cat likes coffee');
  await b.page.getByRole('button', { name: 'Send answer' }).click();
  await expect(b.page.getByText('Waiting for Alma to review your answer').first()).toBeVisible();
  await noSideways(b.page);

  // Back to Alma: translate first, then judge.
  await a.page.goto('/today');
  await a.page.getByRole('link', { name: 'Translate Anton’s sentence' }).click();
  await a.page.getByLabel('What does Anton mean?').fill('I eat the bread.');
  await a.page.getByRole('button', { name: 'Send answer' }).click();
  await expect(a.page.getByText('You got it')).toBeVisible(); // the same words as Anton's
  await a.page.goto('/today');
  await a.page.getByRole('link', { name: 'Review Anton’s answer' }).click();
  await a.page.getByRole('button', { name: 'No, not quite' }).click();
  await expect(a.page.getByText('You got it, Anton didn’t')).toBeVisible();

  await b.page.goto('/today');
  await b.page.getByRole('link', { name: 'See the results' }).click();
  await expect(b.page.getByText('You missed it')).toBeVisible();
  await expect(b.page.getByRole('button', { name: 'I don’t agree' }).first()).toBeVisible();
  await b.page.getByRole('tab', { name: 'Ranking' }).click();
  await expect(b.page.getByRole('link', { name: /Alma/ })).toBeVisible();
  await b.page.getByRole('tab', { name: 'Chat' }).click();
  await b.page.getByLabel('Say something…').fill('Well played');
  await b.page.getByRole('button', { name: 'Send' }).click();
  await expect(b.page.getByText('Well played')).toBeVisible();
  await a.page.goto('/groups');
  await expect(a.page.getByLabel('Unread messages: 1')).toBeVisible();
  await a.ctx.close();
  await b.ctx.close();
});

test('a sentence that is not sent yet is still there after leaving', async ({ browser }, info) => {
  const { ctx, page, call } = await player(browser, info.project.use.viewport!, 'Hugo');
  const day = await call('GET', '/today');
  for (const w of day.words) await call('POST', `/today/words/${w.slot}/reveal`, { lang: 'fr' });
  await page.goto('/today');
  await page.getByRole('link', { name: 'Write your sentence' }).click();
  await page.getByLabel('Your sentence', { exact: true }).fill('Une phrase pas finie');
  await page.getByRole('button', { name: 'Close the lesson' }).click();
  await expect(page.getByText('Your unfinished sentence is still here.')).toBeVisible();
  await page.goto('/groups');
  await page.goto('/today?step=write');
  await expect(page.getByLabel('Your sentence', { exact: true })).toHaveValue('Une phrase pas finie');
  await ctx.close();
});

test('one active language everywhere; a visit to another one changes nothing', async ({ browser }, info) => {
  const { ctx, page, call } = await player(browser, info.project.use.viewport!, 'Lin', { fr: 'A1', zh: 'HSK1' });
  // What this browser remembered from an old practice session used to decide the language of the Practice page.
  await page.addInitScript(() => localStorage.setItem('ordlek:practice-prefs:v1', JSON.stringify({ lang: 'zh' })));
  const lang = page.getByLabel('Learning language');
  for (const path of ['/today', '/practice', '/words']) { await page.goto(path); await expect(lang).toHaveValue('fr'); }
  await page.goto('/practice');
  await expect(page.getByText('Made for French')).toBeVisible();
  await lang.selectOption('zh');
  await expect(page.getByText('Made for Mandarin Chinese')).toBeVisible();
  await page.goto('/today');
  await expect(lang).toHaveValue('zh');
  await lang.selectOption('fr');
  await expect(page.locator('.ticket [lang="fr"]').first()).toBeVisible();
  const word = (await call('GET', '/today?lang=zh')).words[0].word.id;
  await page.goto(`/practice?words=${encodeURIComponent(word)}`);
  await expect(page.getByText(/These words are Mandarin Chinese/)).toBeVisible();
  expect((await call('GET', '/me')).activeLang).toBe('fr');
  await ctx.close();
});

test('practice starts with one press, and a learned word can be found again', async ({ browser }, info) => {
  const { ctx, page, call } = await player(browser, info.project.use.viewport!, 'Vera');
  const day = await call('GET', '/today');
  for (const w of day.words) await call('POST', `/today/words/${w.slot}/reveal`, { lang: 'fr' });
  await page.goto('/practice');
  await page.getByRole('button', { name: /^Start · / }).click();
  await expect(page.getByRole('heading', { name: /1/ }).first()).toBeVisible();
  await expect(page.getByRole('navigation')).toHaveCount(0); // nothing but the exercise
  await page.getByRole('button', { name: 'Leave the session' }).click();

  const lemma: string = day.words[0].word.lemma;
  await page.goto('/words');
  await page.getByRole('searchbox').fill(lemma);
  await page.getByRole('button', { name: new RegExp(`^${lemma.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) }).first().click();
  await expect(page.getByRole('link', { name: 'Practise', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/open=/);
  await noSideways(page);
  if (info.project.name === 'mobile') { await page.goBack(); await expect(page.getByRole('searchbox')).toBeVisible(); }
  // A word that has not been met: said so, and one press away in the whole dictionary.
  await page.goto('/words');
  await page.getByRole('searchbox').fill('fromage');
  await page.getByRole('button', { name: 'Look it up anyway' }).click();
  await expect(page.getByRole('button', { name: /fromage.*cheese/i })).toBeVisible();
  await ctx.close();
});

test('creating a group, settings on their own pages, and every tab in view on the narrowest phone', async ({ browser }, info) => {
  const { ctx, page } = await player(browser, info.project.name === 'mobile' ? { width: 320, height: 568 } : info.project.use.viewport!, 'Nora');
  await page.goto('/groups');
  await page.getByRole('link', { name: /New group/ }).click();
  await page.getByLabel('Group name').fill('Tisdagsklubben');
  await page.getByRole('button', { name: 'Create group' }).click();
  await expect(page.getByRole('heading', { name: 'Invite to Tisdagsklubben' })).toBeVisible();
  for (const name of ['Chat', 'Duel', 'Ranking', 'Members']) {
    const box = (await page.getByRole('tab', { name }).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    expect(box.y).toBe((await page.getByRole('tab', { name: 'Chat' }).boundingBox())!.y); // on one row
  }
  await page.getByRole('link', { name: 'Group settings' }).click();
  await expect(page.getByLabel('Group name').first()).toHaveValue('Tisdagsklubben');

  await page.goto('/me');
  await page.getByRole('link', { name: /^Notifications/ }).last().click();
  await page.getByRole('switch', { name: 'Daily reminder' }).click();
  await expect(page.getByRole('switch', { name: 'Daily reminder' })).toHaveAttribute('aria-checked', 'true');
  await page.goto('/me');
  await expect(page.getByText(/^Reminder at/)).toBeVisible();
  await page.getByRole('link', { name: /About Ordlek/ }).click();
  await expect(page.getByRole('link', { name: /Tatoeba/ }).first()).toBeVisible();
  await noSideways(page);
  await ctx.close();
});
