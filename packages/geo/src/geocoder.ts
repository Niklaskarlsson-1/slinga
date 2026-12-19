/**
 * Adressökning på adresserna från OpenStreetMap. Tål små stavfel i början av
 * gatunamnet, saknade å/ä/ö och att man skriver numret före eller efter gatan.
 */
import { projector } from './distance.ts';

export interface Address {
  street: string;
  number: string;
  postcode: string;
  city: string;
  lat: number;
  lon: number;
}

export interface AddressMatch extends Address {
  /** Hela adressen som den ska visas, t.ex. "Kungsportsavenyen 10, Göteborg". */
  label: string;
}

/** Små bokstäver, utan accenter och å/ä/ö, så att "goteborg" hittar "Göteborg". */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/\bs:t\b/g, 'sankt')
    .replace(/\bs:ta\b/g, 'sankta')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatAddress(a: Address): string {
  const place = [a.postcode && `${a.postcode.slice(0, 3)} ${a.postcode.slice(3)}`, a.city].filter(Boolean).join(' ');
  return place ? `${a.street} ${a.number}, ${place}` : `${a.street} ${a.number}`;
}

/** Vardagsnamn på gator. */
const ALIASES: Record<string, string> = {
  avenyn: 'kungsportsavenyen',
  'st sigfridsgatan': 'sankt sigfridsgatan',
};

/** Jämför husnummer naturligt, så att 2 kommer före 10 och 10 före 10A. */
function compareNumbers(a: string, b: string): number {
  return Number.parseInt(a, 10) - Number.parseInt(b, 10) || a.localeCompare(b, 'sv');
}

export class Geocoder {
  private readonly byStreet = new Map<string, Address[]>();
  private readonly streets: { key: string; name: string }[];
  private readonly grid = new Map<string, Address[]>();
  private readonly proj;

  constructor(readonly addresses: Address[]) {
    for (const a of addresses) {
      const key = normalize(a.street);
      let list = this.byStreet.get(key);
      if (!list) this.byStreet.set(key, (list = []));
      list.push(a);
    }
    for (const list of this.byStreet.values()) list.sort((a, b) => compareNumbers(a.number, b.number));
    this.streets = [...this.byStreet.entries()].map(([key, list]) => ({ key, name: list[0].street }));
    this.proj = projector(57.7);
    for (const a of addresses) {
      const k = this.cell(a.lat, a.lon);
      let list = this.grid.get(k);
      if (!list) this.grid.set(k, (list = []));
      list.push(a);
    }
  }

  private cell(lat: number, lon: number, dx = 0, dy = 0): string {
    return `${Math.floor(this.proj.x(lon) / 200) + dx}:${Math.floor(this.proj.y(lat) / 200) + dy}`;
  }

  search(query: string, limit = 8): AddressMatch[] {
    const q = normalize(query);
    if (q.length < 2) return [];
    // Numret kan stå efter gatan ("Avenyn 10") eller före ("10 Avenyn").
    const parts = q.split(' ');
    const numberIndex = parts.findIndex((p, i) => /^\d+[a-z]?$/.test(p) && (i === parts.length - 1 || i === 0 || /^\d/.test(p)));
    const number = numberIndex === -1 ? '' : parts[numberIndex];
    const words = parts.filter((_, i) => i !== numberIndex);
    // Ord efter numret är oftast ort eller postnummer; de används inte för att hitta gatan.
    const streetWords = numberIndex > 0 ? words.slice(0, numberIndex) : words;
    const streetQuery = ALIASES[streetWords.join(' ')] ?? streetWords.join(' ');
    if (!streetQuery) return [];

    const ranked = this.streets
      .map((s) => ({ ...s, score: streetScore(s.key, streetQuery) }))
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score || a.key.length - b.key.length)
      .slice(0, limit);

    const results: AddressMatch[] = [];
    for (const s of ranked) {
      const list = this.byStreet.get(s.key)!;
      const hits = number ? list.filter((a) => normalize(a.number).startsWith(number)) : list.slice(0, 3);
      for (const a of hits.slice(0, number ? limit : 3)) {
        results.push({ ...a, label: formatAddress(a) });
        if (results.length >= limit) return results;
      }
    }
    return results;
  }

  /** Närmaste adress till en punkt, t.ex. där man klickar på kartan. */
  nearest(lat: number, lon: number, maxMeters = 150): AddressMatch | null {
    let best: { a: Address; d: number } | null = null;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const a of this.grid.get(this.cell(lat, lon, dx, dy)) ?? []) {
          const d = Math.hypot(this.proj.x(a.lon) - this.proj.x(lon), this.proj.y(a.lat) - this.proj.y(lat));
          if (!best || d < best.d) best = { a, d };
        }
      }
    }
    return best && best.d <= maxMeters ? { ...best.a, label: formatAddress(best.a) } : null;
  }
}

/** Hur väl ett gatunamn passar sökningen. 0 betyder ingen träff. */
function streetScore(street: string, query: string): number {
  if (street === query) return 100;
  if (street.startsWith(query)) return 80 - Math.min(20, street.length - query.length);
  // Varje ord i sökningen ska börja något ord i gatunamnet ("aven kungs" hittar "kungsportsavenyen").
  const words = street.split(' ');
  if (query.split(' ').every((w) => words.some((sw) => sw.startsWith(w)) || street.includes(w))) return 50;
  // Ett stavfel i de första bokstäverna.
  if (query.length >= 4 && editDistance(street.slice(0, query.length), query) <= 1) return 30;
  return 0;
}

function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}
