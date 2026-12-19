import { prisma } from '@slinga/db';
import { fileUrl } from '@slinga/db/storage';

/** Leveransfotot för kunden. Spårningslänken är nyckeln, precis som för sidan. */
export async function GET(_request: Request, ctx: RouteContext<'/spara/[token]/foto'>) {
  const { token } = await ctx.params;
  const stop = await prisma.stop.findFirst({
    where: { order: { trackingToken: token }, status: 'DELIVERED', photoKey: { not: null } },
    select: { photoKey: true },
  });
  if (!stop?.photoKey) return new Response('Inget foto', { status: 404 });
  return Response.redirect(await fileUrl(stop.photoKey, 300), 302);
}
