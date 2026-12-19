'use server';

import { randomBytes } from 'node:crypto';
import { refresh } from 'next/cache';
import { z } from 'zod';
import { prisma } from '@slinga/db';
import { publish } from '@slinga/db/events';
import { atTime } from '@slinga/db/time';
import { getGeocoder, getRouter, normalize } from '@slinga/geo';
import { getCurrentUser } from '@/lib/auth';

export interface OrderFormState {
  ok?: boolean;
  error?: string;
  fieldErrors?: Partial<Record<'customerName' | 'phone' | 'address' | 'parcels' | 'window', string>>;
  values?: Record<string, string>;
}

const toSeconds = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 3600 + m * 60;
};

const schema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  customerName: z.string().trim().min(2, 'Skriv kundens namn.').max(80),
  phone: z
    .string()
    .trim()
    .max(20)
    .regex(/^[+\d\s-]*$/, 'Bara siffror, mellanslag, + och -.'),
  address: z.string().trim().min(3, 'Välj en adress.'),
  // Tomma när inget förslag valts. Obs: z.coerce.number('') blir 0, inte saknat.
  lat: z.string().optional().transform((v) => (v ? Number(v) : undefined)),
  lon: z.string().optional().transform((v) => (v ? Number(v) : undefined)),
  parcels: z.coerce.number({ error: 'Ange antal kolli.' }).int().min(1, 'Minst 1 kolli.').max(50, 'Högst 50 kolli per order.'),
  windowStart: z.string().regex(/^\d{2}:\d{2}$/),
  windowEnd: z.string().regex(/^\d{2}:\d{2}$/),
  note: z.string().trim().max(200).optional(),
});

async function requireDispatcher() {
  const user = await getCurrentUser();
  if (!user || user.role !== 'DISPATCHER') throw new Error('Inte behörig.');
}

export async function createOrder(_prev: OrderFormState, form: FormData): Promise<OrderFormState> {
  await requireDispatcher();
  const values = Object.fromEntries([...form.entries()].map(([k, v]) => [k, String(v)]));
  const parsed = schema.safeParse(values);
  if (!parsed.success) {
    const fieldErrors: OrderFormState['fieldErrors'] = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path[0] as keyof NonNullable<OrderFormState['fieldErrors']>;
      if (['customerName', 'phone', 'address', 'parcels'].includes(key)) fieldErrors[key] ??= issue.message;
    }
    return { error: 'Rätta fälten som är markerade.', fieldErrors, values };
  }
  const d = parsed.data;

  const start = toSeconds(d.windowStart);
  const end = toSeconds(d.windowEnd);
  if (end - start < 30 * 60) return { error: 'Rätta fälten som är markerade.', fieldErrors: { window: 'Tidsfönstret måste vara minst 30 minuter.' }, values };

  // Adressen måste finnas i registret och gå att nå med bil.
  let lat = d.lat;
  let lon = d.lon;
  let address = d.address;
  if (lat === undefined || lon === undefined || Number.isNaN(lat) || Number.isNaN(lon)) {
    // Utan valt förslag godtas bara en träff som börjar med det som skrevs, så att en
    // felstavad eller påhittad adress inte tyst byts mot en annan.
    const match = getGeocoder().search(d.address, 1)[0];
    const typed = normalize(d.address.split(',')[0]);
    if (!match || !normalize(match.label).startsWith(typed)) return { error: 'Rätta fälten som är markerade.', fieldErrors: { address: 'Hittar inte adressen i Göteborgsområdet.' }, values };
    ({ lat, lon } = match);
    address = match.label;
  }
  if (!getRouter().snap({ lat, lon }, 300)) {
    return { error: 'Rätta fälten som är markerade.', fieldErrors: { address: 'Adressen ligger för långt från en bilväg.' }, values };
  }

  await prisma.order.create({
    data: {
      date: d.date,
      customerName: d.customerName,
      customerPhone: d.phone || null,
      address,
      lat,
      lon,
      parcels: d.parcels,
      serviceMinutes: 3 + Math.min(5, Math.floor(d.parcels / 4)),
      windowStart: atTime(d.date, start),
      windowEnd: atTime(d.date, end),
      note: d.note || null,
      trackingToken: randomBytes(12).toString('base64url'),
    },
  });
  await publish({ type: 'orders', date: d.date });
  refresh();
  return { ok: true };
}

/** Avbryter en order som inte har lastats ut ännu. Den tas bort ur ett utkast vid nästa optimering. */
export async function cancelOrder(orderId: string): Promise<{ error?: string }> {
  await requireDispatcher();
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) return { error: 'Ordern finns inte.' };
  if (order.status !== 'NEW' && order.status !== 'PLANNED') return { error: 'Ordern är redan ute för leverans.' };
  const inPublished = await prisma.stop.count({ where: { orderId, route: { plan: { status: 'PUBLISHED' }, status: { not: 'PLANNED' } } } });
  if (inPublished) return { error: 'Bilen med ordern har redan kört.' };
  await prisma.order.update({ where: { id: orderId }, data: { status: 'CANCELLED' } });
  await publish({ type: 'orders', date: order.date });
  refresh();
  return {};
}
