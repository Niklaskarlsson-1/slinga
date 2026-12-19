import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

const ACCOUNTS = { trafikledare: 'Trafikledare', forare: 'Förare (Bil 1)' } as const;

/** Loggar in med ett av demokontona från seed-skriptet. */
export async function logIn(page: Page, who: keyof typeof ACCOUNTS) {
  await page.goto('/logga-in');
  await page.getByRole('button', { name: ACCOUNTS[who] }).click();
  await page.waitForURL(who === 'trafikledare' ? /\/planering/ : /\/forare/);
}

/** Datumet i svensk tid, som appen räknar med. */
export function swedishDate(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(d);
}

/** Inga WCAG A/AA-fel enligt axe. Kartans canvas undantas; den har en textbeskrivning. */
export async function expectAccessible(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).exclude('.maplibregl-canvas').analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}
