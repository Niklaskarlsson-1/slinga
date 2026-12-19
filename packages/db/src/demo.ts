/** Demodata som behövs både av seed-skriptet och av simulatorn när en ny dag börjar. */
import { randomBytes } from 'node:crypto';
import { getGeocoder, getRouter } from '@slinga/geo';
import { Random } from '@slinga/optimizer';
import { prisma } from './index.ts';
import { atTime } from './time.ts';

const FIRST = ['Anna', 'Erik', 'Maria', 'Lars', 'Karin', 'Johan', 'Eva', 'Anders', 'Sofia', 'Peter', 'Elin', 'Ali', 'Fatima', 'Oskar', 'Ida', 'Hassan', 'Maja', 'Nils', 'Emma', 'Gustav', 'Leila', 'David', 'Hanna', 'Mohammed'];
const LAST = ['Andersson', 'Johansson', 'Karlsson', 'Nilsson', 'Eriksson', 'Larsson', 'Olsson', 'Persson', 'Svensson', 'Gustafsson', 'Hassan', 'Pettersson', 'Jonsson', 'Lindberg', 'Ahmed', 'Bergström', 'Holm', 'Ekström'];
const NOTES = ['Portkod 1234', 'Lämna hos grannen om ingen är hemma', 'Ring 10 min innan', 'Ingång från gården', null, null, null, null];

/** Skapar order på slumpade adresser som ligger nära en väg. */
export async function seedOrders(date: string, count: number, seed: number): Promise<void> {
  if (await prisma.order.count({ where: { date } })) return;
  const rand = new Random(seed * 7919);
  const geocoder = getGeocoder();
  const router = getRouter();
  const used = new Set<string>();
  const H = 3600;
  const data = [];
  while (data.length < count) {
    const a = geocoder.addresses[rand.int(geocoder.addresses.length)];
    const label = `${a.street} ${a.number}`;
    if (used.has(label)) continue;
    const snap = router.snap(a);
    if (!snap || snap.offset > 80) continue;
    used.add(label);

    // Hälften kan levereras hela dagen, resten har ett tidsfönster.
    const kind = rand.next();
    let start = 8 * H;
    let end = 17 * H;
    if (kind > 0.8) [start, end] = rand.next() < 0.5 ? [8 * H, 12 * H] : [12 * H, 17 * H];
    else if (kind > 0.5) {
      start = (8 + rand.int(7)) * H;
      end = start + 2 * H;
    }
    const name = `${rand.pick(FIRST)} ${rand.pick(LAST)}`;
    data.push({
      date,
      customerName: name,
      customerPhone: `07${rand.int(10)}-${100 + rand.int(900)} ${10 + rand.int(90)} ${10 + rand.int(90)}`,
      address: [label, a.postcode && `${a.postcode.slice(0, 3)} ${a.postcode.slice(3)}`, a.city || 'Göteborg'].filter(Boolean).join(', '),
      lat: a.lat,
      lon: a.lon,
      parcels: 1 + Math.floor(Math.pow(rand.next(), 2) * 6),
      serviceMinutes: 3 + rand.int(4),
      windowStart: atTime(date, start),
      windowEnd: atTime(date, end),
      note: rand.pick(NOTES),
      trackingToken: randomBytes(12).toString('base64url'),
    });
  }
  await prisma.order.createMany({ data });
}

