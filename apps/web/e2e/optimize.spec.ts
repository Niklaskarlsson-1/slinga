import { expect, test } from '@playwright/test';
import { logIn, swedishDate } from './helpers';

/** Morgondagens order optimeras av workern och publiceras till förarna. */
test('optimera och publicera en plan', async ({ page }) => {
  await logIn(page, 'trafikledare');
  await page.goto(`/planering?datum=${swedishDate(1)}`);
  await page.getByLabel('Söktid').selectOption('5');
  await page.getByRole('button', { name: /^Optimera/ }).click();

  // Framstegen visas medan workern söker, och sedan är utkastet klart.
  await expect(page.getByText('Utkast klart')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/Optimeringen prövade [\d\s ]+ varianter/)).toBeVisible();
  await page.getByRole('button', { name: 'Publicera till förarna' }).click();
  await expect(page.getByText('Publicerad')).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Plan och rutter' }).getByRole('button', { name: /^Bil \d/ }).first()).toBeVisible();
});
