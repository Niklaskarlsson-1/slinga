import { prisma } from '@slinga/db';
import { sseResponse } from '@/lib/live';
import { trackingVisibility } from '@/lib/tracking';

/**
 * Händelser för en kunds spårningssida: bilens position, men bara när bilen är på
 * väg mot kunden, och en signal om att sidan ska uppdateras. Inget om andra kunders
 * leveranser skickas, så rutten går inte att följa hela dagen.
 */
export async function GET(request: Request, ctx: RouteContext<'/api/spara/[token]/live'>) {
  const { token } = await ctx.params;
  const order = await prisma.order.findUnique({ where: { trackingToken: token }, select: { id: true } });
  if (!order) return new Response('Finns inte', { status: 404 });

  let visibility = await trackingVisibility(order.id);
  const refresh = async () => {
    visibility = await trackingVisibility(order.id);
  };

  return sseResponse(request, (event) => {
    if (!visibility) return null;
    if (event.type === 'position' && event.vehicleId === visibility.vehicleId) {
      return visibility.showVehicle ? { type: 'position', lat: event.lat, lon: event.lon, heading: event.heading } : null;
    }
    if ((event.type === 'stop' || event.type === 'eta' || event.type === 'route') && event.routeId === visibility.routeId) {
      void refresh();
      return { type: 'refresh' };
    }
    return null;
  });
}
