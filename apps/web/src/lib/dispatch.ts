import 'server-only';
import { prisma, type OrderStatus, type PlanStatus, type RouteStatus, type StopStatus } from '@slinga/db';
import { now as clockNow } from '@slinga/db/clock';

/** Allt planeringsvyn behöver, i en form som kan skickas till webbläsaren. */

export interface StopDto {
  id: string;
  sequence: number;
  orderId: string;
  orderNumber: number;
  customer: string;
  address: string;
  lat: number;
  lon: number;
  parcels: number;
  windowStart: string;
  windowEnd: string;
  plannedArrival: string;
  eta: string;
  status: StopStatus;
  arrivedAt: string | null;
  completedAt: string | null;
  failureReason: string | null;
  receivedBy: string | null;
  hasPhoto: boolean;
  trackingToken: string;
  /** Leveransen blev, eller väntas bli, sen. */
  late: boolean;
}

export interface RouteDto {
  id: string;
  vehicle: { id: string; name: string; color: string; capacity: number; registration: string };
  driver: string | null;
  status: RouteStatus;
  departure: string;
  returnAt: string;
  driveSeconds: number;
  meters: number;
  load: number;
  stops: StopDto[];
  /** Hela rutten som [lon, lat], från depån och tillbaka. */
  geometry: [number, number][];
  /** Hur många minuter efter planen nästa leverans väntas ske (negativt = före). */
  delayMinutes: number;
}

export interface OrderSummary {
  id: string;
  number: number;
  customer: string;
  address: string;
  lat: number;
  lon: number;
  parcels: number;
  windowStart: string;
  windowEnd: string;
  status: OrderStatus;
}

export interface PlanDto {
  id: string;
  status: PlanStatus;
  createdAt: string;
  finishedAt: string | null;
  publishedAt: string | null;
  timeLimit: number;
  stats: { iterations: number; cost: number; orders: number; vehicles: number; history: { ms: number; cost: number }[] } | null;
  error: string | null;
  unassigned: OrderSummary[];
}

export interface DispatchData {
  date: string;
  now: string;
  simulated: boolean;
  speed: number;
  depot: { name: string; address: string; lat: number; lon: number } | null;
  plan: PlanDto | null;
  /** Det finns en publicerad plan, även om den som visas är ett nyare utkast. */
  hasPublished: boolean;
  routes: RouteDto[];
  orders: { total: number; open: number; byStatus: Partial<Record<OrderStatus, number>> };
  vehicles: { id: string; name: string; color: string }[];
  positions: { vehicleId: string; lat: number; lon: number; heading: number | null; at: string }[];
}

export async function getClock() {
  return clockNow();
}

export async function getDispatchData(date: string): Promise<DispatchData> {
  const clock = await clockNow();
  const [depot, vehicles, plan, published, statusCounts] = await Promise.all([
    prisma.depot.findFirst(),
    prisma.vehicle.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true, color: true } }),
    prisma.plan.findFirst({ where: { date, status: { not: 'ARCHIVED' } }, orderBy: { createdAt: 'desc' } }),
    prisma.plan.count({ where: { date, status: 'PUBLISHED' } }),
    prisma.order.groupBy({ by: ['status'], where: { date }, _count: true }),
  ]);

  const routes = plan
    ? await prisma.route.findMany({
        where: { planId: plan.id },
        include: {
          vehicle: true,
          driver: { select: { name: true } },
          stops: { orderBy: { sequence: 'asc' }, include: { order: true } },
        },
      })
    : [];
  routes.sort((a, b) => a.vehicle.name.localeCompare(b.vehicle.name, 'sv', { numeric: true }));

  const unassigned = plan?.unassigned.length
    ? await prisma.order.findMany({ where: { id: { in: plan.unassigned } }, orderBy: { number: 'asc' } })
    : [];

  const positions = await prisma.$queryRaw<{ vehicleId: string; lat: number; lon: number; heading: number | null; recordedAt: Date }[]>`
    SELECT DISTINCT ON ("vehicleId") "vehicleId", lat, lon, heading, "recordedAt"
    FROM "Position" ORDER BY "vehicleId", "recordedAt" DESC`;

  const byStatus = Object.fromEntries(statusCounts.map((s) => [s.status, s._count])) as Partial<Record<OrderStatus, number>>;
  const total = statusCounts.reduce((n, s) => n + s._count, 0);

  return {
    date,
    now: clock.now.toISOString(),
    simulated: clock.simulated,
    speed: clock.speed,
    depot: depot && { name: depot.name, address: depot.address, lat: depot.lat, lon: depot.lon },
    hasPublished: published > 0,
    plan: plan && {
      id: plan.id,
      status: plan.status,
      createdAt: plan.createdAt.toISOString(),
      finishedAt: plan.finishedAt?.toISOString() ?? null,
      publishedAt: plan.publishedAt?.toISOString() ?? null,
      timeLimit: plan.timeLimit,
      stats: plan.stats as PlanDto['stats'],
      error: plan.error,
      unassigned: unassigned.map(orderSummary),
    },
    routes: routes.map((r) => {
      const stops: StopDto[] = r.stops.map((s) => {
        const open = s.status === 'PENDING' || s.status === 'ARRIVED';
        const at = open ? s.eta : (s.arrivedAt ?? s.eta);
        return {
          id: s.id,
          sequence: s.sequence,
          orderId: s.orderId,
          orderNumber: s.order.number,
          customer: s.order.customerName,
          address: s.order.address,
          lat: s.order.lat,
          lon: s.order.lon,
          parcels: s.order.parcels,
          windowStart: s.order.windowStart.toISOString(),
          windowEnd: s.order.windowEnd.toISOString(),
          plannedArrival: s.plannedArrival.toISOString(),
          eta: s.eta.toISOString(),
          status: s.status,
          arrivedAt: s.arrivedAt?.toISOString() ?? null,
          completedAt: s.completedAt?.toISOString() ?? null,
          failureReason: s.failureReason,
          receivedBy: s.receivedBy,
          hasPhoto: Boolean(s.photoKey),
          trackingToken: s.order.trackingToken,
          late: at > s.order.windowEnd,
        };
      });
      const next = r.stops.find((s) => s.status === 'PENDING' || s.status === 'ARRIVED');
      const geometry: [number, number][] = [];
      for (const s of r.stops) for (const c of s.legGeometry as [number, number][]) geometry.push(c);
      for (const c of r.returnGeometry as [number, number][]) geometry.push(c);
      return {
        id: r.id,
        vehicle: { id: r.vehicle.id, name: r.vehicle.name, color: r.vehicle.color, capacity: r.vehicle.capacity, registration: r.vehicle.registration },
        driver: r.driver?.name ?? null,
        status: r.status,
        departure: r.departure.toISOString(),
        returnAt: r.returnAt.toISOString(),
        driveSeconds: r.driveSeconds,
        meters: r.meters,
        load: r.stops.reduce((n, s) => n + s.order.parcels, 0),
        stops,
        geometry,
        delayMinutes: next && r.status === 'STARTED' ? Math.round((next.eta.getTime() - next.plannedArrival.getTime()) / 60_000) : 0,
      };
    }),
    orders: { total, open: (byStatus.NEW ?? 0) + (byStatus.PLANNED ?? 0) + (byStatus.OUT_FOR_DELIVERY ?? 0), byStatus },
    vehicles,
    positions: positions.map((p) => ({ vehicleId: p.vehicleId, lat: p.lat, lon: p.lon, heading: p.heading, at: p.recordedAt.toISOString() })),
  };
}

function orderSummary(o: {
  id: string;
  number: number;
  customerName: string;
  address: string;
  lat: number;
  lon: number;
  parcels: number;
  windowStart: Date;
  windowEnd: Date;
  status: OrderStatus;
}): OrderSummary {
  return {
    id: o.id,
    number: o.number,
    customer: o.customerName,
    address: o.address,
    lat: o.lat,
    lon: o.lon,
    parcels: o.parcels,
    windowStart: o.windowStart.toISOString(),
    windowEnd: o.windowEnd.toISOString(),
    status: o.status,
  };
}
