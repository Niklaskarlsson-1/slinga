import { prisma } from '@slinga/db';
import { putFile } from '@slinga/db/storage';
import { getCurrentUser } from '@/lib/auth';

const MAX_BYTES = 4 * 1024 * 1024;
const TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/**
 * Laddar upp ett leveransfoto. Nyckeln bestäms av stoppet och händelsens id, så
 * en omsändning skriver över samma fil i stället för att skapa en ny.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user || user.role !== 'DRIVER') return Response.json({ error: 'Inte inloggad' }, { status: 401 });

  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  const stopId = String(form?.get('stopId') ?? '');
  const eventId = String(form?.get('eventId') ?? '');
  if (!(file instanceof File) || !stopId || !/^[\w-]{8,80}$/.test(eventId)) return Response.json({ error: 'Saknar bild' }, { status: 400 });
  const ext = TYPES[file.type];
  if (!ext) return Response.json({ error: 'Bilden måste vara JPEG, PNG eller WebP' }, { status: 415 });
  if (file.size > MAX_BYTES) return Response.json({ error: 'Bilden är för stor' }, { status: 413 });

  const stop = await prisma.stop.findUnique({ where: { id: stopId }, select: { route: { select: { driverId: true } } } });
  if (!stop || stop.route.driverId !== user.id) return Response.json({ error: 'Stoppet tillhör inte dig' }, { status: 403 });

  const key = `leveranser/${stopId}/${eventId}.${ext}`;
  await putFile(key, new Uint8Array(await file.arrayBuffer()), file.type);
  return Response.json({ key });
}
