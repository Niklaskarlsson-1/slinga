import { z } from 'zod';
import { prisma } from '@slinga/db';
import { now } from '@slinga/db/clock';
import { recordPosition } from '@slinga/db/planning';
import { getCurrentUser } from '@/lib/auth';

const schema = z.object({
  routeId: z.string().min(1).max(40),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  heading: z.number().min(0).max(360).nullable().optional(),
  speed: z.number().min(0).max(300).nullable().optional(),
});

/** Bilens position från förarens telefon, bara medan rutten pågår. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user || user.role !== 'DRIVER') return Response.json({ error: 'Inte inloggad' }, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Ogiltig position' }, { status: 400 });
  const route = await prisma.route.findUnique({ where: { id: parsed.data.routeId }, select: { driverId: true, vehicleId: true, status: true } });
  if (!route || route.driverId !== user.id) return Response.json({ error: 'Fel rutt' }, { status: 403 });
  if (route.status !== 'STARTED') return new Response(null, { status: 204 });
  await recordPosition({ vehicleId: route.vehicleId, ...parsed.data, at: (await now()).now });
  return new Response(null, { status: 204 });
}
