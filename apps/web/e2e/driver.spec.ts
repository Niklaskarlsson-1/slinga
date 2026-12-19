import { expect, test } from '@playwright/test';
import { expectAccessible, logIn } from './helpers';

/** Föraren startar rutten och levererar ett stopp; trafikledaren och kunden ser resultatet. */
test('föraren levererar och kunden ser det', async ({ page, browser }) => {
  await logIn(page, 'forare');
  const start = page.getByRole('button', { name: 'Starta rutten' });
  const title = page.locator('#current-title');
  // Sidan strömmas in; vänta tills antingen startkortet eller första stoppet syns.
  await expect(start.or(title)).toBeVisible();
  if (await start.isVisible()) {
    await expectAccessible(page);
    // Ett klick innan sidan hydrerats gör ingenting, så klicka tills rutten startat.
    // Att starta två gånger är ofarligt: händelsen ignoreras när rutten redan kör.
    await expect(async () => {
      if (await start.isVisible()) await start.click();
      await expect(title).toBeVisible({ timeout: 2000 });
    }).toPass();
  }
  await expect(title).toBeVisible();
  const address = (await page.locator('#current-title').textContent())!;
  const counter = page.getByText(/\d+\/\d+ klara/);
  const before = Number((await counter.textContent())!.match(/(\d+)\//)![1]);

  const arrive = page.getByRole('button', { name: 'Framme' });
  if (await arrive.isVisible()) await arrive.click();
  await page.getByRole('button', { name: 'Levererad', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Mottagen av').fill('E2E');
  await dialog.getByRole('button', { name: 'Bekräfta leverans' }).click();

  await expect(page.locator('#current-title')).not.toHaveText(address);
  await expect(counter).toContainText(`${before + 1}/`);
  await expect(page.getByRole('status').filter({ hasText: 'Synkad' })).toBeVisible();
  await expectAccessible(page);

  // Trafikledaren ser leveransen i orderlistan, och kundens spårningssida visar den.
  const office = await (await browser.newContext()).newPage();
  await logIn(office, 'trafikledare');
  await office.goto('/order');
  await office.getByRole('searchbox', { name: 'Sök order' }).fill(address);
  const row = office.getByRole('row').filter({ hasText: 'Levererad' }).first();
  await expect(row).toBeVisible();
  const href = await row.getByRole('link', { name: 'Spårning' }).getAttribute('href');

  const customer = await (await browser.newContext()).newPage();
  await customer.goto(href!);
  await expect(customer.getByRole('heading', { name: /Levererat kl/ })).toBeVisible();
  await expect(customer.getByText('Mottaget av E2E.')).toBeVisible();
  await expectAccessible(customer);
});

test('okänd spårningslänk visar att sidan inte finns', async ({ page }) => {
  await page.goto('/spara/finns-inte-alls-123');
  await expect(page.getByRole('heading', { name: 'Sidan finns inte' })).toBeVisible();
});
