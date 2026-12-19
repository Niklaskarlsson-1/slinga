import 'server-only';
import { prisma } from '@slinga/db';
import { now as clockNow } from '@slinga/db/clock';

/** Bilen visas för kunden först när den har så här få stopp kvar före kundens. */
export const SHOW_VEHICLE_WITHIN = 5;

export interface Visibility {
  routeId: string;
  vehicleId: string;
  stopId: string;
  /** Antal leveranser som är kvar före kundens. */
  stopsBefore: number;
  showVehicle: boolean;
}

/** Var kundens leverans ligger i den publicerade rutten, och om bilen får visas. */
export async function trackingVisibility(orderId: string): Promise<Visibility | null> {
  const stop = await prisma.stop.findFirst({
    where: { orderId, route: { plan: { status: 'PUBLISHED' } } },
    include: { route: { select: { id: true, vehicleId: true, status: true } } },
  });
  if (!stop) return null;
  const stopsBefore = await prisma.stop.count({
    where: { routeId: stop.routeId, sequence: { lt: stop.sequence }, status: { in: ['PENDING', 'ARRIVED'] } },
  });
  const open = stop.status === 'PENDING' || stop.status === 'ARRIVED';
  return {
    routeId: stop.routeId,
    vehicleId: stop.route.vehicleId,
    stopId: stop.id,
    stopsBefore,
    showVehicle: stop.route.status === 'STARTED' && open && stopsBefore < SHOW_VEHICLE_WITHIN,
  };
}

export interface TrackingData {
  token: string;
  orderNumber: number;
  firstName: string;
  address: string;
  lat: number;
  lon: number;
  parcels: number;
  date: string;
  windowStart: string;
  windowEnd: string;
  status: 'NEW' | 'PLANNED' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'FAILED' | 'CANCELLED';
  /** Beräknat intervall för leveransen, bara när det finns en publicerad plan. */
  expected: { from: string; to: string } | null;
  completedAt: string | null;
  receivedBy: string | null;
  failureReason: string | null;
  hasPhoto: boolean;
  stopsBefore: number | null;
  vehicle: { id: string; name: string; color: string; lat: number; lon: number; heading: number | null } | null;
  /** Sista biten av bilens väg till kunden, när bilen är på väg dit. */
  approach: [number, number][] | null;
  now: string;
  /** Dagens datum i svensk tid (eller demoklockans). */
  today: string;
}

const FIVE_MIN = 5 * 60_000;

/** Allt kunden får se om sin leverans. Inget om andra kunder eller förarens namn. */
export async function getTracking(token: string): Promise<TrackingData | null> {
  const order = await prisma.order.findUnique({ where: { trackingToken: token } });
  if (!order) return null;
  const clock = await clockNow();
  const visibility = await trackingVisibility(order.id);
  const stop = visibility
    ? await prisma.stop.findUnique({ where: { id: visibility.stopId }, include: { route: { include: { vehicle: true } } } })
    : null;

  let expected: TrackingData['expected'] = null;
  if (stop && (stop.status === 'PENDING' || stop.status === 'ARRIVED')) {
    // Ett halvtimmesintervall runt den beräknade tiden, inom kundens tidsfönster.
    const eta = stop.eta.getTime();
    let from = Math.floor((eta - 15 * 60_000) / FIVE_MIN) * FIVE_MIN;
    let to = Math.ceil((eta + 15 * 60_000) / FIVE_MIN) * FIVE_MIN;
    from = Math.max(from, order.windowStart.getTime());
    to = Math.min(Math.max(to, from + 15 * 60_000), Math.max(order.windowEnd.getTime(), eta + FIVE_MIN));
    expected = { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
  }

  let vehicle: TrackingData['vehicle'] = null;
  let approach: TrackingData['approach'] = null;
  if (stop && visibility?.showVehicle) {
    const pos = await prisma.position.findFirst({ where: { vehicleId: stop.route.vehicleId }, orderBy: { recordedAt: 'desc' } });
    if (pos) vehicle = { id: stop.route.vehicleId, name: stop.route.vehicle.name, color: stop.route.vehicle.color, lat: pos.lat, lon: pos.lon, heading: pos.heading };
    if (visibility.stopsBefore === 0) approach = stop.legGeometry as [number, number][];
  }

  return {
    token,
    orderNumber: order.number,
    firstName: order.customerName.split(' ')[0],
    address: order.address,
    lat: order.lat,
    lon: order.lon,
    parcels: order.parcels,
    date: order.date,
    windowStart: order.windowStart.toISOString(),
    windowEnd: order.windowEnd.toISOString(),
    status: order.status,
    expected,
    completedAt: stop?.completedAt?.toISOString() ?? null,
    receivedBy: stop?.receivedBy ?? null,
    failureReason: stop?.failureReason ?? null,
    hasPhoto: Boolean(stop?.photoKey),
    // Antalet stopp före säger bara något när bilen har kört iväg.
    stopsBefore: visibility && stop && stop.route.status === 'STARTED' && (stop.status === 'PENDING' || stop.status === 'ARRIVED') ? visibility.stopsBefore : null,
    vehicle,
    approach,
    now: clock.now.toISOString(),
    today: clock.date,
  };
}
