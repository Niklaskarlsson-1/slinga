import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { Geocoder, type Address } from './geocoder.ts';
import { deserializeGraph } from './graph.ts';
import { Router } from './router.ts';

export { Router, type LatLon, type RouteResult, type RouteStep, type Snap } from './router.ts';
export { Geocoder, formatAddress, normalize, type Address, type AddressMatch } from './geocoder.ts';
export { haversine } from './distance.ts';
export { deserializeGraph, serializeGraph, type Graph } from './graph.ts';

/**
 * Mappen med vägnät och adresser. I Node ligger den bredvid källkoden. När Next
 * paketerar koden stämmer inte modulens egen sökväg, så då letas mappen upp från
 * arbetskatalogen. SLINGA_GEO_DATA går före båda.
 */
function dataDir(): string {
  const candidates: string[] = [];
  if (process.env.SLINGA_GEO_DATA) candidates.push(process.env.SLINGA_GEO_DATA);
  try {
    candidates.push(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data'));
  } catch {
    // Ingen filsökväg för modulen när den är paketerad.
  }
  for (let dir = process.cwd(), i = 0; i < 5; i++, dir = path.dirname(dir)) {
    candidates.push(path.join(dir, 'packages', 'geo', 'data'));
  }
  const found = candidates.find((dir) => existsSync(path.join(dir, 'goteborg.graph.gz')));
  if (!found) throw new Error('Hittar inte vägnätet (goteborg.graph.gz). Kör npm run geo:build.');
  return found;
}

let router: Router | undefined;
let geocoder: Geocoder | undefined;

/** Routern för Göteborg. Laddas första gången den behövs, sedan återanvänds den. */
export function getRouter(): Router {
  router ??= new Router(deserializeGraph(readFileSync(path.join(dataDir(), 'goteborg.graph.gz'))));
  return router;
}

export function getGeocoder(): Geocoder {
  geocoder ??= new Geocoder(JSON.parse(gunzipSync(readFileSync(path.join(dataDir(), 'goteborg.addresses.json.gz'))).toString()) as Address[]);
  return geocoder;
}
