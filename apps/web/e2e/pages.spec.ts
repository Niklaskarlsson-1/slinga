import { expect, test } from '@playwright/test';
import { expectAccessible, logIn, swedishDate } from './helpers';

test('utloggade skickas till inloggningen', async ({ page }) => {
  await page.goto('/planering');
  await expect(page).toHaveURL(/\/logga-in\?till=%2Fplanering/);
  await expect(page.getByRole('heading', { name: 'Logga in' })).toBeVisible();
  await expectAccessible(page);
});

test('fel lösenord ger ett tydligt fel', async ({ page }) => {
  await page.goto('/logga-in');
  await page.getByLabel('E-post').fill('planerare@slinga.test');
  await page.getByLabel('Lösenord').fill('fel-lösenord');
  await page.getByRole('button', { name: 'Logga in' }).click();
  await expect(page.getByText('Fel e-post eller lösenord.')).toBeVisible();
});

test('trafikledaren ser dagens plan, rutter och karta', async ({ page }) => {
  await logIn(page, 'trafikledare');
  await expect(page.getByRole('heading', { name: 'Körplan' })).toBeVisible();
  await expect(page.getByText('Publicerad')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Karta över dagens rutter' })).toBeVisible();
  const routes = page.getByRole('complementary', { name: 'Plan och rutter' }).getByRole('button', { name: /^Bil \d/ });
  await expect(routes.first()).toBeVisible();

  // En rutt öppnas med sina stopp i ordning.
  await routes.first().click();
  await expect(page.getByRole('list', { name: /Stopp för Bil/ }).getByRole('listitem').first()).toBeVisible();
  await expectAccessible(page);
});

test('förare kommer inte åt planeringen', async ({ page }) => {
  await logIn(page, 'forare');
  await page.goto('/planering');
  await expect(page).toHaveURL(/\/forare/);
});

test('trafikledaren lägger till en order med adressförslag', async ({ page }) => {
  await logIn(page, 'trafikledare');
  await page.goto(`/order?datum=${swedishDate(2)}`);
  await page.getByRole('button', { name: 'Ny order' }).click();
  await page.getByLabel('Kund').fill('E2E Testsson');
  await page.getByRole('combobox', { name: 'Adress' }).fill('avenyn 10');
  await page.getByRole('option', { name: /Kungsportsavenyen 10/ }).click();
  await page.getByLabel('Kolli').fill('2');
  await page.getByRole('button', { name: 'Lägg till order' }).click();
  await expect(page.getByText('Ordern är tillagd.')).toBeVisible();
  await expect(page.getByRole('cell', { name: 'E2E Testsson' }).first()).toBeVisible();
  await expectAccessible(page);
});

test('ordern kräver en adress som finns', async ({ page }) => {
  await logIn(page, 'trafikledare');
  await page.goto(`/order?datum=${swedishDate(2)}`);
  await page.getByRole('button', { name: 'Ny order' }).click();
  await page.getByLabel('Kund').fill('E2E Felsson');
  await page.getByRole('combobox', { name: 'Adress' }).fill('Påhittadgatan 99999');
  await page.getByRole('button', { name: 'Lägg till order' }).click();
  await expect(page.getByText('Hittar inte adressen i Göteborgsområdet.')).toBeVisible();
});
