import { expect, test } from '@playwright/test';
import { address, testUser } from './fixtures';

test('sign up, onboard, answer a word and see it in the dictionary', async ({ page }, info) => {
  const u = testUser(`e2e_${info.project.name}_${Date.now().toString(36)}`.slice(0, 24));
  const cspViolations: string[] = [];
  page.on('console', (m) => {
    if (/Content Security Policy/i.test(m.text())) cspViolations.push(m.text());
  });
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': address() });
  await page.goto('/');
  await page.getByRole('link', { name: /create an account|skapa konto/i }).first().click();
  await page.getByLabel(/username|användarnamn/i).fill(u.username);
  await page.getByLabel(/email|e-post/i).fill(u.email);
  await page.getByLabel(/^password$|^lösenord$/i).fill(u.password);
  await page.getByRole('button', { name: /create account|skapa konto/i }).click();

  await expect(page).toHaveURL(/\/welcome/);
  await page.getByRole('button', { name: /swedish|svenska/i }).first().click();
  await page.getByRole('radio', { name: 'A1' }).check();
  await page.getByRole('button', { name: /start today|börja med dagens/i }).click();

  await expect(page).toHaveURL(/\/today/);
  await page.getByRole('link', { name: /start today’s lesson|börja dagens lektion/i }).click();
  const first = page.getByLabel(/what does it mean|vad betyder det/i).first();
  await expect(first).toBeVisible();
  // Before an attempt, no meaning is on the page.
  await expect(page.getByText(/^it means$|^det betyder$/i)).toHaveCount(0);
  await page.getByRole('button', { name: /show answer|visa svaret/i }).first().click();
  await expect(page.getByText(/^it means$|^det betyder$/i).first()).toBeVisible();

  // Refresh keeps the same words and progress.
  const lemma = await page.locator('.ticket h1').innerText();
  await page.reload();
  // The lesson opens on the next unanswered word; go back to the first one.
  await page.getByRole('button', { name: /^(word|ord) 1/i }).click();
  await expect(page.locator('.ticket h1')).toHaveText(lemma);
  await expect(page.getByText(/^here it is$|^så här är det$/i)).toBeVisible();

  await page.goto('/words');
  await expect(page.getByRole('button', { name: new RegExp(lemma.split('\n')[0]) }).first()).toBeVisible();
  expect(cspViolations).toEqual([]);
});

test('protected pages redirect to login; unknown invite shows an error', async ({ page }) => {
  await page.goto('/today');
  await expect(page).toHaveURL(/\/login\?next=%2Ftoday/);
  await page.goto('/groups/x?tab=duel'); // a link from a notification keeps its place through logging in
  await expect(page).toHaveURL(/\/login\?next=%2Fgroups%2Fx%3Ftab%3Dduel/);
  await page.goto('/join/NOPE1234');
  await expect(page.getByRole('alert')).toBeVisible();
});
