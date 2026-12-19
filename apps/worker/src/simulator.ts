/**
 * Demosimulatorn. Kör dagens rutter på en snabbare klocka och skickar samma
 * händelser och positioner som riktiga förare skulle göra via appen.
 *
 * Varje varv räknas läget fram ur klockan: var bilen borde vara och vilka
 * leveranser som borde vara klara. Händelserna har fasta id:n, så simulatorn kan
 * startas om när som helst utan att något händer två gånger.
 *
 * Rutten för forare1@slinga.test lämnas orörd, så att den kan köras för hand i förarappen.
 */
import { prisma, type Route, type Stop, type Order, type Vehicle } from '@slinga/db';
import { simulatedNow } from '@slinga/db/clock';
import { seedOrders } from '@slinga/db/demo';
import { applyDriverEvent, optimizePlan, publishPlan, recordPosition } from '@slinga/db/planning';
import { atTime, formatClock, secondsOf, today } from '@slinga/db/time';
import { getGeocoder, getRouter, haversine } from '@slinga/geo';

const SPEED = Number(process.env.DEMO_SPEED ?? 12);
const DAY_START = 7 * 3600 + 45 * 60;
const DAY_END = 17 * 3600 + 45 * 60;
const TICK_MS = 2000;
const MANUAL_DRIVER = 'forare1@slinga.test';

type SimRoute = Route & { vehicle: Vehicle; driver: { email: string } | null; stops: (Stop & { order: Order })[] };

interface Visit {
  stop: Stop & { order: Order };
  /** Simulerade tider i sekunder efter midnatt. */
  depart: number;
  arrive: number;
  done: number;
  failed: boolean;
}

interface Timeline {
  start: number;
  visits: Visit[];
  returnDepart: number;
  returnArrive: number;
}

/** Ett tal mellan 0 och 1 som alltid blir detsamma för samma text. */
function hash01(text: string): number {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** Hur dagen faktiskt går för rutten: lite trafik här, en snabb leverans där. */
function timeline(route: SimRoute, date: string): Timeline {
  const start = secondsOf(date, route.departure);
  let t = start;
  const visits: Visit[] = route.stops.map((stop) => {
    const traffic = 0.85 + hash01(`${stop.id}:trafik`) * 0.5;
    const depart = t;
    const arrive = depart + stop.legSeconds * traffic;
    const begin = Math.max(arrive, secondsOf(date, stop.order.windowStart));
    const service = stop.order.serviceMinutes * 60 * (0.6 + hash01(`${stop.id}:tid`) * 0.8);
    t = begin + service;
    return { stop, depart, arrive, done: t, failed: hash01(`${stop.id}:hemma`) < 0.04 };
  });
  const last = route.stops.at(-1);
  // Restiden tillbaka enligt planen: från sista stoppets planerade avfärd till hemkomsten.
  const plannedLastDepart = last
    ? Math.max(secondsOf(date, last.plannedArrival), secondsOf(date, last.order.windowStart)) + last.order.serviceMinutes * 60
    : start;
  const back = Math.max(60, secondsOf(date, route.returnAt) - plannedLastDepart);
  return { start, visits, returnDepart: t, returnArrive: t + back };
}

/** Punkten en viss andel längs en linje, och färdriktningen där. */
function along(coords: [number, number][], fraction: number): { lat: number; lon: number; heading: number } | null {
  if (coords.length === 0) return null;
  if (coords.length === 1) return { lon: coords[0][0], lat: coords[0][1], heading: 0 };
  const lengths: number[] = [];
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    const d = haversine(coords[i - 1][1], coords[i - 1][0], coords[i][1], coords[i][0]);
    lengths.push(d);
    total += d;
  }
  let target = Math.min(1, Math.max(0, fraction)) * total;
  for (let i = 1; i < coords.length; i++) {
    const d = lengths[i - 1];
    if (target <= d || i === coords.length - 1) {
      const f = d === 0 ? 0 : Math.min(1, target / d);
      const [aLon, aLat] = coords[i - 1];
      const [bLon, bLat] = coords[i];
      const heading = (Math.atan2((bLon - aLon) * Math.cos((aLat * Math.PI) / 180), bLat - aLat) * 180) / Math.PI;
      return { lon: aLon + f * (bLon - aLon), lat: aLat + f * (bLat - aLat), heading: (heading + 360) % 360 };
    }
    target -= d;
  }
  return null;
}

/** Startar en ny simulerad dag: order, plan och nollställt läge. */
async function startDay(date: string): Promise<void> {
  console.log(`Ny simulerad dag ${date}`);
  if ((await prisma.order.count({ where: { date } })) === 0) {
    await seedOrders(date, 90, Number(date.replaceAll('-', '')) % 100_000);
  }
  let plan = await prisma.plan.findFirst({ where: { date, status: 'PUBLISHED' }, orderBy: { publishedAt: 'desc' } });
  if (!plan) {
    const created = await prisma.plan.create({ data: { date, timeLimit: 8 } });
    await optimizePlan(created.id);
    await publishPlan(created.id);
    plan = await prisma.plan.findUniqueOrThrow({ where: { id: created.id } });
  } else {
    // Samma dag spelas upp igen: allt tillbaka till hur det var på morgonen.
    const routes = await prisma.route.findMany({ where: { planId: plan.id }, select: { id: true } });
    const routeIds = routes.map((r) => r.id);
    const stops = await prisma.stop.findMany({ where: { routeId: { in: routeIds } }, select: { orderId: true } });
    await prisma.$transaction([
      prisma.driverEvent.deleteMany({ where: { routeId: { in: routeIds } } }),
      prisma.position.deleteMany({}),
      prisma.route.updateMany({ where: { id: { in: routeIds } }, data: { status: 'PLANNED', startedAt: null, finishedAt: null } }),
      prisma.$executeRaw`UPDATE "Stop" SET status = 'PENDING', eta = "plannedArrival", "arrivedAt" = NULL, "completedAt" = NULL,
        "photoKey" = NULL, "receivedBy" = NULL, "failureReason" = NULL, "driverNote" = NULL
        WHERE "routeId" = ANY(${routeIds})`,
      prisma.order.updateMany({ where: { id: { in: stops.map((s) => s.orderId) } }, data: { status: 'PLANNED' } }),
    ]);
  }
  await prisma.demoClock.upsert({
    where: { id: 1 },
    update: { date, startedAt: new Date(), simStart: DAY_START, speed: SPEED },
    create: { id: 1, date, startedAt: new Date(), simStart: DAY_START, speed: SPEED },
  });
}

const done = new Set<string>();

async function emit(route: SimRoute, id: string, event: Record<string, unknown>, at: number, now: Date, date: string) {
  if (done.has(id)) return;
  await applyDriverEvent(route.driverId!, { id, routeId: route.id, occurredAt: atTime(date, at).toISOString(), ...event } as never, { now });
  done.add(id);
}

async function tick(): Promise<void> {
  let clock = await prisma.demoClock.findUnique({ where: { id: 1 } });
  const realDate = today();
  if (!clock || clock.date !== realDate || secondsOf(clock.date, simulatedNow(clock)) > DAY_END) {
    done.clear();
    await startDay(realDate);
    clock = await prisma.demoClock.findUniqueOrThrow({ where: { id: 1 } });
  }
  if (clock.speed !== SPEED) {
    // Ny takt: klockan fortsätter från samma simulerade tid.
    clock = await prisma.demoClock.update({
      where: { id: 1 },
      data: { startedAt: new Date(), simStart: secondsOf(clock.date, simulatedNow(clock)), speed: SPEED },
    });
  }
  const date = clock.date;
  const now = simulatedNow(clock);
  const t = secondsOf(date, now);

  const routes: SimRoute[] = await prisma.route.findMany({
    where: { plan: { date, status: 'PUBLISHED' }, status: { not: 'DONE' }, driverId: { not: null } },
    include: {
      vehicle: true,
      driver: { select: { email: true } },
      stops: { orderBy: { sequence: 'asc' }, include: { order: true } },
    },
  });

  for (const route of routes) {
    if (route.driver?.email === MANUAL_DRIVER) continue;
    const tl = timeline(route, date);
    if (t < tl.start) continue;

    await emit(route, `sim:${route.id}:start`, { type: 'start' }, tl.start, now, date);
    let position: { lat: number; lon: number; heading: number } | null = null;
    let speed = 0;

    for (const v of tl.visits) {
      if (t >= v.arrive) await emit(route, `sim:${v.stop.id}:arrive`, { type: 'arrive', stopId: v.stop.id }, v.arrive, now, date);
      if (t >= v.done) {
        const outcome = v.failed
          ? { type: 'fail', stopId: v.stop.id, reason: 'Ingen hemma' }
          : { type: 'deliver', stopId: v.stop.id, receivedBy: v.stop.order.customerName.split(' ')[0] };
        await emit(route, `sim:${v.stop.id}:done`, outcome, v.done, now, date);
      }
      if (t >= v.depart && t < v.arrive) {
        position = along(v.stop.legGeometry as [number, number][], (t - v.depart) / (v.arrive - v.depart));
        speed = (v.stop.legMeters / Math.max(1, v.arrive - v.depart)) * 3.6;
      } else if (t >= v.arrive && t < v.done) {
        position = { lat: v.stop.order.lat, lon: v.stop.order.lon, heading: 0 };
      }
    }
    if (t >= tl.returnDepart && t < tl.returnArrive) {
      position = along(route.returnGeometry as [number, number][], (t - tl.returnDepart) / (tl.returnArrive - tl.returnDepart));
      speed = 35;
    }
    if (t >= tl.returnArrive) {
      await emit(route, `sim:${route.id}:finish`, { type: 'finish' }, tl.returnArrive, now, date);
      continue;
    }
    if (position) {
      await recordPosition({ vehicleId: route.vehicleId, routeId: route.id, lat: position.lat, lon: position.lon, heading: position.heading, speed: Math.round(speed), at: now });
    }
  }

  // Positionshistoriken behövs bara för de senaste spåren på kartan.
  await prisma.position.deleteMany({ where: { recordedAt: { lt: new Date(now.getTime() - 3 * 3600_000) } } });
}

let stopping = false;
let lastLog = 0;

async function loop() {
  getRouter();
  getGeocoder();
  console.log(`Simulatorn kör i ${SPEED} gånger normal hastighet`);
  while (!stopping) {
    const began = Date.now();
    try {
      await tick();
      if (began - lastLog > 60_000) {
        lastLog = began;
        const clock = await prisma.demoClock.findUnique({ where: { id: 1 } });
        if (clock) console.log(`Simulerad tid ${formatClock(simulatedNow(clock))}`);
      }
    } catch (e) {
      console.error('Simulatorn:', (e as Error).message);
    }
    await new Promise((r) => setTimeout(r, Math.max(200, TICK_MS - (Date.now() - began))));
  }
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    stopping = true;
    void prisma.$disconnect().finally(() => process.exit(0));
  });
}

void loop();
