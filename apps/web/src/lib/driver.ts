import 'server-only';
import { prisma } from '@slinga/db';
import { now as clockNow } from '@slinga/db/clock';

export interface DriverStop {
  id: string;
  sequence: number;
  orderNumber: number;
  customer: string;
  phone: string | null;
  address: string;
  lat: number;
  lon: number;
  parcels: number;
  note: string | null;
  windowStart: string;
  windowEnd: string;
  eta: string;
  status: 'PENDING' | 'ARRIVED' | 'DELIVERED' | 'FAILED';
  arrivedAt: string | null;
  completedAt: string | null;
  receivedBy: string | null;
  failureReason: string | null;
  legSeconds: number;
  legMeters: number;
  legGeometry: [number, number][];
  legSteps: { name: string; meters: number; seconds: number }[];
}

export interface DriverRoute {
  id: string;
  date: string;
  status: 'PLANNED' | 'STARTED' | 'DONE';
  startedAt: string | null;
  finishedAt: string | null;
  departure: string;
  returnAt: string;
  meters: number;
  driveSeconds: number;
  vehicle: { name: string; registration: string; color: string; capacity: number };
  depot: { name: string; address: string; lat: number; lon: number };
  returnGeometry: [number, number][];
  stops: DriverStop[];
}

export interface DriverData {
  driverName: string;
  clock: { now: string; date: string; simulated: boolean; speed: number };
  route: DriverRoute | null;
}

/** Förarens rutt för dagen ur den publicerade planen. */
export async function getDriverData(driverId: string, driverName: string): Promise<DriverData> {
  const clock = await clockNow();
  const route = await prisma.route.findFirst({
    where: { driverId, plan: { date: clock.date, status: 'PUBLISHED' } },
    include: {
      plan: { select: { date: true } },
      vehicle: { include: { depot: true } },
      stops: { orderBy: { sequence: 'asc' }, include: { order: true } },
    },
  });
  return {
    driverName,
    clock: { now: clock.now.toISOString(), date: clock.date, simulated: clock.simulated, speed: clock.speed },
    route: route && {
      id: route.id,
      date: route.plan.date,
      status: route.status,
      startedAt: route.startedAt?.toISOString() ?? null,
      finishedAt: route.finishedAt?.toISOString() ?? null,
      departure: route.departure.toISOString(),
      returnAt: route.returnAt.toISOString(),
      meters: route.meters,
      driveSeconds: route.driveSeconds,
      vehicle: { name: route.vehicle.name, registration: route.vehicle.registration, color: route.vehicle.color, capacity: route.vehicle.capacity },
      depot: { name: route.vehicle.depot.name, address: route.vehicle.depot.address, lat: route.vehicle.depot.lat, lon: route.vehicle.depot.lon },
      returnGeometry: route.returnGeometry as [number, number][],
      stops: route.stops
        .filter((s) => s.order.status !== 'CANCELLED')
        .map((s) => ({
          id: s.id,
          sequence: s.sequence,
          orderNumber: s.order.number,
          customer: s.order.customerName,
          phone: s.order.customerPhone,
          address: s.order.address,
          lat: s.order.lat,
          lon: s.order.lon,
          parcels: s.order.parcels,
          note: s.order.note,
          windowStart: s.order.windowStart.toISOString(),
          windowEnd: s.order.windowEnd.toISOString(),
          eta: s.eta.toISOString(),
          status: s.status,
          arrivedAt: s.arrivedAt?.toISOString() ?? null,
          completedAt: s.completedAt?.toISOString() ?? null,
          receivedBy: s.receivedBy,
          failureReason: s.failureReason,
          legSeconds: s.legSeconds,
          legMeters: s.legMeters,
          legGeometry: s.legGeometry as [number, number][],
          legSteps: s.legSteps as DriverStop['legSteps'],
        })),
    },
  };
}
