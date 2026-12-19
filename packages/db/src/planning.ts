/**
 * Planeringen: från dagens order till rutter, och från förarnas händelser till
 * uppdaterade ankomsttider. Används av workern och av webbappens API.
 */
import { getRouter, type LatLon } from '@slinga/geo';
import { solve, validate, type Problem, type Progress } from '@slinga/optimizer';
import { publish } from './events.ts';
import { Prisma, prisma, type Stop } from './index.ts';
import { atTime, secondsOf } from './time.ts';

/** Order som ska planeras: inte levererade, inte avbrutna. */
const PLANNABLE = ['NEW', 'PLANNED'] as const;

/**
 * Optimerar en plan som står i kö. Skriver rutter och stopp och sätter planen
 * till READY, eller FAILED med ett felmeddelande.
 */
export async function optimizePlan(planId: string, onProgress?: (p: Progress) => void): Promise<void> {
  const plan = await prisma.plan.update({ where: { id: planId }, data: { status: 'OPTIMIZING', startedAt: new Date() } });
  await publish({ type: 'plan', planId, date: plan.date, status: 'OPTIMIZING' });

  try {
    const [orders, vehicles, drivers] = await Promise.all([
      prisma.order.findMany({ where: { date: plan.date, status: { in: [...PLANNABLE] } }, orderBy: { number: 'asc' } }),
      prisma.vehicle.findMany({ include: { depot: true }, orderBy: { name: 'asc' } }),
      prisma.user.findMany({ where: { role: 'DRIVER' }, orderBy: { name: 'asc' } }),
    ]);
    if (vehicles.length === 0) throw new Error('Det finns inga bilar att planera med.');

    // Platser: först depåerna, sedan orderna.
    const depots = [...new Map(vehicles.map((v) => [v.depotId, v.depot])).values()];
    const points: LatLon[] = [...depots.map((d) => ({ lat: d.lat, lon: d.lon })), ...orders.map((o) => ({ lat: o.lat, lon: o.lon }))];
    const router = getRouter();
    const durations = router.matrix(points);

    const problem: Problem = {
      durations,
      vehicles: vehicles.map((v) => ({
        id: v.id,
        depot: depots.findIndex((d) => d.id === v.depotId),
        capacity: v.capacity,
        shiftStart: plan.shiftStart,
        shiftEnd: plan.shiftEnd,
      })),
      stops: orders.map((o, i) => ({
        id: o.id,
        location: depots.length + i,
        demand: o.parcels,
        service: o.serviceMinutes * 60,
        windowStart: Math.max(0, secondsOf(plan.date, o.windowStart)),
        windowEnd: secondsOf(plan.date, o.windowEnd),
      })),
    };

    const history: { ms: number; cost: number }[] = [];
    let lastReport = 0;
    const solution = solve(problem, {
      timeLimitMs: plan.timeLimit * 1000,
      seed: 1,
      onProgress: (p) => {
        onProgress?.(p);
        history.push({ ms: p.elapsedMs, cost: Math.round(p.bestCost) });
        // Skicka framsteg till webbläsarna högst var 300:e millisekund.
        if (p.elapsedMs - lastReport > 300) {
          lastReport = p.elapsedMs;
          void publish({ type: 'plan', planId, date: plan.date, status: 'OPTIMIZING', progress: p });
        }
      },
    });
    const errors = validate(problem, solution);
    if (errors.length) throw new Error(`Optimeringen gav en ogiltig lösning: ${errors.slice(0, 3).join('; ')}`);

    const orderById = new Map(orders.map((o) => [o.id, o]));
    const locationOf = new Map(problem.stops.map((s) => [s.id, s.location]));
    const vehicleById = new Map(vehicles.map((v) => [v.id, v]));

    await prisma.$transaction(async (tx) => {
      await tx.route.deleteMany({ where: { planId } });
      for (const [i, r] of solution.routes.entries()) {
        const vehicle = vehicleById.get(r.vehicleId)!;
        const depot = { lat: vehicle.depot.lat, lon: vehicle.depot.lon };
        let prev: LatLon = depot;
        let prevLocation = problem.vehicles.find((v) => v.id === r.vehicleId)!.depot;
        let meters = 0;
        const stops: Prisma.StopCreateManyRouteInput[] = r.stops.map((s, k) => {
          const order = orderById.get(s.stopId)!;
          const leg = router.route(prev, order);
          const location = locationOf.get(order.id)!;
          const legSeconds = Math.round(durations[prevLocation][location]);
          prev = order;
          prevLocation = location;
          meters += leg?.meters ?? 0;
          return {
            orderId: order.id,
            sequence: k + 1,
            plannedArrival: atTime(plan.date, s.arrival),
            eta: atTime(plan.date, s.arrival),
            legSeconds,
            legMeters: Math.round(leg?.meters ?? 0),
            legGeometry: leg?.coordinates ?? [],
            legSteps: (leg?.steps ?? []).map((st) => ({ name: st.name, meters: Math.round(st.meters), seconds: Math.round(st.seconds) })),
          };
        });
        const back = router.route(prev, depot);
        meters += back?.meters ?? 0;
        await tx.route.create({
          data: {
            planId,
            vehicleId: r.vehicleId,
            driverId: drivers[i]?.id ?? null,
            departure: atTime(plan.date, r.departure),
            returnAt: atTime(plan.date, r.returnAt),
            driveSeconds: Math.round(r.driveTime),
            meters: Math.round(meters),
            returnGeometry: back?.coordinates ?? [],
            stops: { createMany: { data: stops } },
          },
        });
      }
      await tx.plan.update({
        where: { id: planId },
        data: {
          status: 'READY',
          finishedAt: new Date(),
          unassigned: solution.unassigned,
          stats: {
            iterations: solution.iterations,
            cost: Math.round(solution.cost),
            orders: orders.length,
            vehicles: solution.routes.length,
            history: thin(history, 60),
          },
        },
      });
    });
    await publish({ type: 'plan', planId, date: plan.date, status: 'READY' });
  } catch (e) {
    await prisma.plan.update({ where: { id: planId }, data: { status: 'FAILED', finishedAt: new Date(), error: (e as Error).message } });
    await publish({ type: 'plan', planId, date: plan.date, status: 'FAILED' });
    throw e;
  }
}

/** Behåller högst `max` punkter jämnt fördelade, för en liten graf i gränssnittet. */
function thin<T>(items: T[], max: number): T[] {
  if (items.length <= max) return items;
  return Array.from({ length: max }, (_, i) => items[Math.round((i * (items.length - 1)) / (max - 1))]);
}

/**
 * Publicerar en färdig plan till förarna. Tidigare planer för samma dag arkiveras,
 * och orderna i planen markeras som planerade.
 */
export async function publishPlan(planId: string): Promise<void> {
  const plan = await prisma.plan.findUniqueOrThrow({ where: { id: planId }, include: { routes: { include: { stops: true } } } });
  if (plan.status !== 'READY') throw new Error('Bara en färdig plan kan publiceras.');
  const started = await prisma.route.count({ where: { plan: { date: plan.date, status: 'PUBLISHED' }, status: { not: 'PLANNED' } } });
  if (started > 0) throw new Error('En förare har redan startat dagens rutt. Planen kan inte bytas ut.');

  const orderIds = plan.routes.flatMap((r) => r.stops.map((s) => s.orderId));
  await prisma.$transaction([
    prisma.plan.updateMany({ where: { date: plan.date, status: { in: ['PUBLISHED', 'READY'] }, id: { not: planId } }, data: { status: 'ARCHIVED' } }),
    prisma.plan.update({ where: { id: planId }, data: { status: 'PUBLISHED', publishedAt: new Date() } }),
    prisma.order.updateMany({ where: { date: plan.date, status: 'PLANNED', id: { notIn: orderIds } }, data: { status: 'NEW' } }),
    prisma.order.updateMany({ where: { id: { in: orderIds }, status: 'NEW' }, data: { status: 'PLANNED' } }),
  ]);
  await publish({ type: 'plan', planId, date: plan.date, status: 'PUBLISHED' });
  await publish({ type: 'orders', date: plan.date });
}

/**
 * Räknar om ankomsttiderna för de stopp som är kvar i rutten, utifrån var bilen är
 * nu. Bilen antas lämna senaste avklarade stoppet nu (eller när leveransen där är klar).
 */
export async function updateEtas(routeId: string, now = new Date(), options: { onlyIfOverdue?: boolean } = {}): Promise<boolean> {
  const route = await prisma.route.findUniqueOrThrow({
    where: { id: routeId },
    include: { stops: { orderBy: { sequence: 'asc' }, include: { order: true } } },
  });
  if (route.status !== 'STARTED') return false;
  const remaining = route.stops.filter((s) => s.status === 'PENDING' || s.status === 'ARRIVED');
  if (remaining.length === 0) return false;

  // Mellan händelserna: räkna bara om när bilen borde ha varit framme vid nästa stopp
  // men inte är det. Då är den försenad, och ankomsten flyttas till om en minut.
  let firstArrival: number | null = null;
  if (options.onlyIfOverdue) {
    const next = remaining[0];
    if (next.status !== 'PENDING' || next.eta.getTime() > now.getTime()) return false;
    firstArrival = now.getTime() + 60_000;
  }

  let time = now.getTime();
  const updates: { id: string; eta: Date }[] = [];
  for (const s of remaining) {
    const arrival =
      s.status === 'ARRIVED' && s.arrivedAt
        ? s.arrivedAt.getTime()
        : firstArrival !== null && s === remaining[0]
          ? firstArrival
          : time + s.legSeconds * 1000;
    const start = Math.max(arrival, s.order.windowStart.getTime());
    updates.push({ id: s.id, eta: new Date(arrival) });
    time = Math.max(start, now.getTime()) + s.order.serviceMinutes * 60_000;
  }
  await prisma.$transaction(updates.map((u) => prisma.stop.update({ where: { id: u.id }, data: { eta: u.eta } })));
  await publish({ type: 'eta', routeId });
  return true;
}

/** Flyttar fram tiderna för pågående rutter där bilen är sen till nästa stopp. Körs regelbundet av workern. */
export async function refreshOverdueEtas(date: string, now = new Date()): Promise<number> {
  const routes = await prisma.route.findMany({ where: { status: 'STARTED', plan: { date, status: 'PUBLISHED' } }, select: { id: true } });
  let changed = 0;
  for (const r of routes) if (await updateEtas(r.id, now, { onlyIfOverdue: true })) changed++;
  return changed;
}

export type DriverEventInput =
  | { id: string; routeId: string; type: 'start'; occurredAt: string }
  | { id: string; routeId: string; type: 'finish'; occurredAt: string }
  | { id: string; routeId: string; stopId: string; type: 'arrive'; occurredAt: string }
  | { id: string; routeId: string; stopId: string; type: 'deliver'; occurredAt: string; receivedBy?: string; photoKey?: string; note?: string }
  | { id: string; routeId: string; stopId: string; type: 'fail'; occurredAt: string; reason: string; note?: string };

/**
 * Tar emot en händelse från förarappen. Samma händelse kan komma flera gånger
 * (appen skickar om när den varit offline); dubbletter ignoreras.
 * Returnerar false om händelsen redan var mottagen.
 */
export async function applyDriverEvent(
  driverId: string,
  event: DriverEventInput,
  options: { now?: Date; useClientTime?: boolean } = {},
): Promise<boolean> {
  const route = await prisma.route.findUnique({ where: { id: event.routeId } });
  if (!route || route.driverId !== driverId) throw new Error('Rutten finns inte eller tillhör en annan förare.');
  const current = options.now ?? new Date();
  const at = new Date(event.occurredAt);
  // Klockan i telefonen kan gå fel; händelser i framtiden räknas som nu. I demoläget
  // går appens klocka inte i takt med telefonens, så då gäller serverns tid.
  const when = options.useClientTime === false || Number.isNaN(at.getTime()) || at > current ? current : at;
  const stopId = 'stopId' in event ? event.stopId : null;

  try {
    await prisma.driverEvent.create({
      data: { id: event.id, routeId: event.routeId, stopId, type: event.type, payload: event as object, occurredAt: when },
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return false;
    throw e;
  }

  let stop: Stop | null = null;
  if (stopId) {
    stop = await prisma.stop.findUnique({ where: { id: stopId } });
    if (!stop || stop.routeId !== route.id) throw new Error('Stoppet hör inte till rutten.');
  }

  switch (event.type) {
    case 'start': {
      if (route.status !== 'PLANNED') break;
      const stops = await prisma.stop.findMany({ where: { routeId: route.id }, select: { orderId: true } });
      await prisma.$transaction([
        prisma.route.update({ where: { id: route.id }, data: { status: 'STARTED', startedAt: when } }),
        prisma.order.updateMany({ where: { id: { in: stops.map((s) => s.orderId) }, status: 'PLANNED' }, data: { status: 'OUT_FOR_DELIVERY' } }),
      ]);
      await publish({ type: 'route', routeId: route.id, status: 'STARTED' });
      break;
    }
    case 'arrive': {
      if (stop!.status !== 'PENDING') break;
      await prisma.stop.update({ where: { id: stop!.id }, data: { status: 'ARRIVED', arrivedAt: when } });
      await publish({ type: 'stop', routeId: route.id, stopId: stop!.id, orderId: stop!.orderId, status: 'ARRIVED', at: when.toISOString() });
      break;
    }
    case 'deliver':
    case 'fail': {
      if (stop!.status === 'DELIVERED' || stop!.status === 'FAILED') break;
      const delivered = event.type === 'deliver';
      await prisma.$transaction([
        prisma.stop.update({
          where: { id: stop!.id },
          data: {
            status: delivered ? 'DELIVERED' : 'FAILED',
            arrivedAt: stop!.arrivedAt ?? when,
            completedAt: when,
            receivedBy: delivered ? (event.receivedBy ?? null) : null,
            photoKey: delivered ? (event.photoKey ?? null) : null,
            failureReason: delivered ? null : event.reason,
            driverNote: event.note ?? null,
          },
        }),
        prisma.order.update({ where: { id: stop!.orderId }, data: { status: delivered ? 'DELIVERED' : 'FAILED' } }),
      ]);
      await publish({
        type: 'stop',
        routeId: route.id,
        stopId: stop!.id,
        orderId: stop!.orderId,
        status: delivered ? 'DELIVERED' : 'FAILED',
        at: when.toISOString(),
      });
      break;
    }
    case 'finish': {
      if (route.status === 'DONE') break;
      await prisma.route.update({ where: { id: route.id }, data: { status: 'DONE', finishedAt: when } });
      await publish({ type: 'route', routeId: route.id, status: 'DONE' });
      break;
    }
  }
  if (event.type !== 'finish') await updateEtas(route.id, when);
  return true;
}

/** Sparar bilens position och skickar den till kartorna. */
export async function recordPosition(input: {
  vehicleId: string;
  routeId: string | null;
  lat: number;
  lon: number;
  heading?: number | null;
  speed?: number | null;
  at?: Date;
}): Promise<void> {
  const at = input.at ?? new Date();
  await prisma.position.create({
    data: {
      vehicleId: input.vehicleId,
      routeId: input.routeId,
      lat: input.lat,
      lon: input.lon,
      heading: input.heading ?? null,
      speed: input.speed ?? null,
      recordedAt: at,
    },
  });
  await publish({
    type: 'position',
    vehicleId: input.vehicleId,
    routeId: input.routeId,
    lat: input.lat,
    lon: input.lon,
    heading: input.heading ?? null,
    speed: input.speed ?? null,
    at: at.toISOString(),
  });
}
