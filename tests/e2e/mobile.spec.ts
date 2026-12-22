// The parts that depend on the device: the install suggestion and guide, push status, near-miss feedback and reports.
// A simulated phone in Chrome: it shows that the pages behave, not that a real iPhone or Android phone does.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { address, testUser } from './fixtures';

const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  instagram: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 335.0.0.0',
  android: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
};
async function phone(browser: Browser, userAgent: string | undefined, name: string, size = { width: 375, height: 812 }) {
  const ctx = await browser.newContext({ userAgent, viewport: size, isMobile: Boolean(userAgent), hasTouch: Boolean(userAgent), locale: 'en-GB', baseURL: 'http://localhost:4173' });
  // Fails the test if a page asks for permission by itself.
  await ctx.addInitScript(() => { const w = window as unknown as { asked: number }; w.asked = 0; if ('Notification' in window) Notification.requestPermission = async () => { w.asked++; return 'denied'; }; });
  const page = await ctx.newPage();
  const u = testUser(`${name}_${Date.now().toString(36)}`.slice(0, 24));
  const ip = address();
  const post = (path: string, data: unknown, method = 'POST') => page.request.fetch(path, { method, data: data as object, headers: { origin: 'http://localhost:4173', 'x-forwarded-for': ip } });
  expect((await post('/api/auth/register', { ...u, displayName: name, uiLang: 'en', translationLang: 'en', timezone: 'Europe/Stockholm' })).ok()).toBe(true);
  expect((await post('/api/me/languages/fr', { level: 'A1', setBy: 'manual' }, 'PUT')).ok()).toBe(true);
  expect((await post('/api/me', { onboarded: true, activeLang: 'fr' }, 'PATCH')).ok()).toBe(true);
  return { ctx, page };
}
const banner = (p: Page) => p.getByRole('heading', { name: 'Get Ordlek on your phone' });
const start = (p: Page) => p.getByRole('link', { name: 'Start today’s lesson' });
const learned = (p: Page) => p.evaluate(() => localStorage.setItem('ordlek:learned', '1'));
const day = 86_400_000;

test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop', 'sets up its own devices'); });

test('iPhone: suggested after the first session, dismissed for 14 days, guide under Profile, nothing asked by itself', async ({ browser }) => {
  const { ctx, page } = await phone(browser, UA.iphone, 'ios');
  await page.goto('/today');
  await expect(start(page)).toBeVisible();
  await expect(banner(page)).toHaveCount(0); // nothing learned yet
  await learned(page);
  await page.reload();
  await expect(banner(page)).toBeVisible();
  await page.getByRole('button', { name: 'Maybe later' }).click();
  await expect(banner(page)).toHaveCount(0);
  await page.reload();
  await expect(start(page)).toBeVisible();
  await expect(banner(page)).toHaveCount(0);
  await page.evaluate((ms) => localStorage.setItem('ordlek:install-later', String(Date.now() - ms)), 15 * day);
  await page.reload();
  await expect(banner(page)).toBeVisible();
  await page.getByRole('button', { name: 'Add to Home Screen' }).click();
  await expect(page).toHaveURL(/\/me\/install$/);
  const steps = page.locator('main section ol > li');
  await expect(steps).toHaveCount(7);
  await expect(steps.nth(0)).toContainText('Safari');
  await expect(steps.nth(1)).toContainText('bottom of the screen');
  await expect(steps.nth(3)).toContainText('Open as Web App');
  await page.goto('/me#notifications'); // the address used before iteration 7, also in notifications already delivered
  await expect(page).toHaveURL(/\/me\/notifications$/);
  await expect(page.getByText('Installation needed')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { asked: number }).asked)).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await ctx.close();
});

test('inside another app: explains that Safari is needed first', async ({ browser }) => {
  const { ctx, page } = await phone(browser, UA.instagram, 'inapp');
  await page.goto('/me/install');
  await expect(page.getByText('You opened Ordlek inside another app')).toBeVisible();
  await ctx.close();
});

test('Android: the browser’s own question only after a tap; without it, the guide', async ({ browser }) => {
  const { ctx, page } = await phone(browser, UA.android, 'android');
  await page.goto('/today');
  await learned(page);
  await page.reload();
  await expect(banner(page)).toBeVisible();
  await page.evaluate(() => {
    const e = new Event('beforeinstallprompt', { cancelable: true }) as Event & { prompt: () => Promise<void>; userChoice: Promise<unknown> };
    e.prompt = async () => { (window as unknown as { prompted: number }).prompted = 1; }; e.userChoice = Promise.resolve({ outcome: 'accepted' });
    (window as unknown as { held: boolean }).held = !window.dispatchEvent(e);
  });
  expect(await page.evaluate(() => { const w = window as unknown as { held: boolean; prompted?: number }; return [w.held, w.prompted ?? 0]; })).toEqual([true, 0]);
  await page.getByRole('button', { name: 'Add to Home Screen' }).click();
  expect(await page.evaluate(() => (window as unknown as { prompted?: number }).prompted)).toBe(1);
  await page.evaluate(() => { window.dispatchEvent(new Event('appinstalled')); });
  await expect(banner(page)).toHaveCount(0);
  await page.goto('/me/install');
  await expect(page.locator('main section ol > li')).toHaveCount(5);
  await ctx.close();
});

test('computer: no banner, the guide is still there', async ({ browser }) => {
  const { ctx, page } = await phone(browser, undefined, 'desk', { width: 1280, height: 860 });
  await page.goto('/today');
  await learned(page);
  await page.reload();
  await expect(start(page)).toBeVisible();
  await expect(banner(page)).toHaveCount(0);
  await page.goto('/me/install');
  await expect(page.locator('main section ol > li').first()).toBeVisible();
  await ctx.close();
});

test('a wrong answer can be reported; a problem with a word too', async ({ browser }) => {
  const { ctx, page } = await phone(browser, UA.android, 'report');
  await page.goto('/today?step=learn');
  await page.getByLabel(/what does it mean/i).first().fill('zzzz');
  await page.getByRole('button', { name: 'Check' }).first().click();
  await page.getByRole('button', { name: 'My answer should be accepted' }).click();
  await page.getByRole('button', { name: /send/i }).click();
  await expect(page.getByRole('status').filter({ hasText: /thank/i })).toBeVisible();
  await page.getByText('More about the word').first().click();
  await page.getByRole('button', { name: 'Report a problem' }).click();
  await page.getByRole('radio', { name: 'Wrong difficulty level' }).check();
  await page.getByRole('button', { name: /send/i }).click();
  await expect(page.getByRole('status').filter({ hasText: /thank/i })).toHaveCount(2);
  await ctx.close();
});
