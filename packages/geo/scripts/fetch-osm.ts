/**
 * Hämtar vägnät och adresser för Göteborg från OpenStreetMap via Overpass API.
 * Behövs bara för att bygga om grafen; den byggda grafen ligger redan i repot.
 *
 * Kör: npm run fetch -w @slinga/geo && npm run geo:build
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const RAW = path.join(import.meta.dirname, '../data/raw');
const BBOX = '57.62,11.82,57.79,12.10';
const ROADS =
  'motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|unclassified|residential|living_street';

const QUERIES = {
  'roads.json': `[out:json][timeout:180];way["highway"~"^(${ROADS})$"](${BBOX});out body;>;out skel qt;`,
  'addresses.json': `[out:json][timeout:180];(node["addr:housenumber"]["addr:street"](${BBOX});way["addr:housenumber"]["addr:street"](${BBOX}););out tags center qt;`,
};

mkdirSync(RAW, { recursive: true });
for (const [file, query] of Object.entries(QUERIES)) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'slinga-portfolio/0.1' },
      body: new URLSearchParams({ data: query }),
    });
    if (res.ok) {
      writeFileSync(path.join(RAW, file), Buffer.from(await res.arrayBuffer()));
      console.log(`${file} hämtad`);
      break;
    }
    // Overpass svarar 429 eller 504 när servern är upptagen.
    if (attempt === 10) throw new Error(`Overpass svarade ${res.status}`);
    console.log(`Overpass svarade ${res.status}, försöker igen om en minut`);
    await new Promise((r) => setTimeout(r, 60_000));
  }
}
