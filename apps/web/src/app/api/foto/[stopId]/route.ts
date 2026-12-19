import { prisma } from '@slinga/db';
import { fileUrl } from '@slinga/db/storage';
import { getCurrentUser } from '@/lib/auth';

/** Leveransfotot för trafikledaren, via en kortlivad signerad länk. */
export async function GET(_request: Request, ctx: RouteContext<'/api/foto/[stopId]'>) {
  const user = await getCurrentUser();
  if (!user || user.role !== 'DISPATCHER') return new Response('Inte behörig', { status: 401 });
  const { stopId } = await ctx.params;
  const stop = await prisma.stop.findUnique({ where: { id: stopId }, select: { photoKey: true } });
  if (!stop?.photoKey) return new Response('Inget foto', { status: 404 });
  return Response.redirect(await fileUrl(stop.photoKey, 300), 302);
}
