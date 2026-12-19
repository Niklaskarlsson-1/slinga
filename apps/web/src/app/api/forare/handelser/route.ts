import { z } from 'zod';
import { now } from '@slinga/db/clock';
import { applyDriverEvent } from '@slinga/db/planning';
import { getCurrentUser } from '@/lib/auth';

/**
 * Tar emot förarappens köade händelser. Appen skickar om allt som inte bekräftats,
 * så varje händelse har ett id från appen och dubbletter ignoreras.
 */

const base = { id: z.string().min(8).max(80), routeId: z.string().min(1).max(40), occurredAt: z.string().max(40) };
const stopBase = { ...base, stopId: z.string().min(1).max(40) };
const eventSchema = z.discriminatedUnion('type', [
  z.object({ ...base, type: z.literal('start') }),
  z.object({ ...base, type: z.literal('finish') }),
  z.object({ ...stopBase, type: z.literal('arrive') }),
  z.object({
    ...stopBase,
    type: z.literal('deliver'),
    receivedBy: z.string().trim().max(80).optional(),
    photoKey: z.string().max(200).optional(),
    note: z.string().trim().max(300).optional(),
  }),
  z.object({ ...stopBase, type: z.literal('fail'), reason: z.string().trim().min(1).max(120), note: z.string().trim().max(300).optional() }),
]);
const bodySchema = z.object({ events: z.array(eventSchema).max(100) });

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user || user.role !== 'DRIVER') return Response.json({ error: 'Inte inloggad' }, { status: 401 });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Ogiltiga händelser' }, { status: 400 });

  // I demoläget går appens klocka inte i takt med den simulerade, så då gäller serverns tid.
  const clock = await now();
  const useClientTime = !clock.simulated;
  const results: { id: string; ok: boolean; error?: string }[] = [];
  for (const event of parsed.data.events) {
    try {
      await applyDriverEvent(user.id, event, { now: clock.now, useClientTime });
      results.push({ id: event.id, ok: true });
    } catch (e) {
      // Felet beror på händelsen, inte på nätet; appen ska inte skicka den igen.
      results.push({ id: event.id, ok: false, error: (e as Error).message });
    }
  }
  return Response.json({ results });
}
