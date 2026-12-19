import { describe, expect, it } from 'vitest';
import { Random, solve, validate, type Problem, type Stop, type Vehicle } from '../src/index.ts';

const H = 3600;

/** Slumpar fram ett problem med punkter i ett plan där restiden är avståndet. */
function makeProblem(opts: {
  seed: number;
  stops: number;
  vehicles: number;
  capacity?: number;
  windows?: boolean;
  shift?: [number, number];
}): Problem {
  const rand = new Random(opts.seed);
  const points = Array.from({ length: opts.stops + 1 }, (_, i) =>
    i === 0 ? [0, 0] : [rand.next() * 2400 - 1200, rand.next() * 2400 - 1200],
  );
  const durations = points.map(([x1, y1]) => points.map(([x2, y2]) => Math.round(Math.hypot(x1 - x2, y1 - y2))));
  const [shiftStart, shiftEnd] = opts.shift ?? [8 * H, 17 * H];
  const stops: Stop[] = points.slice(1).map((_, i) => {
    const windowStart = opts.windows ? shiftStart + rand.int(6) * H : shiftStart;
    return {
      id: `s${i}`,
      location: i + 1,
      demand: 1 + rand.int(3),
      service: 120,
      windowStart,
      windowEnd: opts.windows ? windowStart + 2 * H : shiftEnd,
    };
  });
  const vehicles: Vehicle[] = Array.from({ length: opts.vehicles }, (_, i) => ({
    id: `v${i}`,
    depot: 0,
    capacity: opts.capacity ?? 1000,
    shiftStart,
    shiftEnd,
  }));
  return { durations, stops, vehicles };
}

/** Kostnaden för en rutt, eller null om den bryter mot något villkor. */
function routeCost(p: Problem, v: Vehicle, order: Stop[], vehicleCost: number): number | null {
  if (order.length === 0) return 0;
  let time = v.shiftStart;
  let prev = v.depot;
  let drive = 0;
  let load = 0;
  for (const s of order) {
    const travel = p.durations[prev][s.location];
    drive += travel;
    const start = Math.max(time + travel, s.windowStart);
    if (start > s.windowEnd) return null;
    time = start + s.service;
    prev = s.location;
    load += s.demand;
  }
  if (load > v.capacity) return null;
  drive += p.durations[prev][v.depot];
  if (time + p.durations[prev][v.depot] > v.shiftEnd) return null;
  return drive + vehicleCost;
}

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((x, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [x, ...rest]));
}

/** Bästa möjliga kostnad för två bilar, genom att pröva alla ordningar och uppdelningar. */
function bruteForceTwoVehicles(p: Problem, vehicleCost: number): number {
  let best = Number.POSITIVE_INFINITY;
  for (const perm of permutations(p.stops)) {
    for (let k = 0; k <= perm.length; k++) {
      const a = routeCost(p, p.vehicles[0], perm.slice(0, k), vehicleCost);
      if (a === null) continue;
      const b = routeCost(p, p.vehicles[1], perm.slice(k), vehicleCost);
      if (b === null) continue;
      best = Math.min(best, a + b);
    }
  }
  return best;
}

describe('ruttoptimering', () => {
  it.each([1, 2, 3, 4, 5, 6])('hittar optimum för ett litet problem med tidsfönster (frö %i)', (seed) => {
    const problem = makeProblem({ seed, stops: 7, vehicles: 2, capacity: 9, windows: true });
    const optimum = bruteForceTwoVehicles(problem, 600);
    const solution = solve(problem, { seed, maxIterations: 3000, timeLimitMs: 20_000, vehicleCost: 600 });
    expect(validate(problem, solution)).toEqual([]);
    expect(solution.unassigned).toEqual([]);
    expect(solution.cost).toBeCloseTo(optimum, 6);
  });

  it('håller kapaciteten och fördelar stoppen på flera bilar', () => {
    const problem = makeProblem({ seed: 11, stops: 60, vehicles: 8, capacity: 25 });
    const solution = solve(problem, { seed: 1, maxIterations: 1500 });
    expect(validate(problem, solution)).toEqual([]);
    expect(solution.unassigned).toEqual([]);
    expect(solution.routes.length).toBeGreaterThan(1);
    for (const r of solution.routes) expect(r.load).toBeLessThanOrEqual(25);
  });

  it('löser 150 stopp med tidsfönster utan att bryta mot något villkor', () => {
    const problem = makeProblem({ seed: 21, stops: 150, vehicles: 14, capacity: 40, windows: true });
    const solution = solve(problem, { seed: 3, maxIterations: 800 });
    expect(validate(problem, solution)).toEqual([]);
    expect(solution.unassigned).toEqual([]);
  });

  it('lämnar stopp som inte går att nå i tid oplanerade', () => {
    const problem = makeProblem({ seed: 5, stops: 5, vehicles: 2 });
    // Tidsfönstret slutar innan bilen hinner fram.
    problem.stops[2] = { ...problem.stops[2], windowStart: 8 * H, windowEnd: 8 * H + 1 };
    // För tungt för alla bilar.
    problem.stops[3] = { ...problem.stops[3], demand: 5000 };
    const solution = solve(problem, { maxIterations: 200 });
    expect(validate(problem, solution)).toEqual([]);
    expect(solution.unassigned.sort()).toEqual(['s2', 's3']);
  });

  it('väntar in tidsfönstret och åker så sent som möjligt', () => {
    const problem: Problem = {
      durations: [
        [0, 600],
        [600, 0],
      ],
      vehicles: [{ id: 'v', depot: 0, capacity: 10, shiftStart: 8 * H, shiftEnd: 17 * H }],
      stops: [{ id: 'a', location: 1, demand: 1, service: 300, windowStart: 10 * H, windowEnd: 11 * H }],
    };
    const solution = solve(problem);
    expect(validate(problem, solution)).toEqual([]);
    const [route] = solution.routes;
    expect(route.departure).toBe(10 * H - 600);
    expect(route.stops[0]).toMatchObject({ arrival: 10 * H, start: 10 * H, departure: 10 * H + 300 });
    expect(route.returnAt).toBe(10 * H + 900);
  });

  it('ger samma lösning med samma frö', () => {
    const problem = makeProblem({ seed: 8, stops: 40, vehicles: 5, capacity: 20, windows: true });
    const a = solve(problem, { seed: 42, maxIterations: 400, timeLimitMs: 60_000 });
    const b = solve(problem, { seed: 42, maxIterations: 400, timeLimitMs: 60_000 });
    expect(a).toEqual(b);
  });

  it('föredrar färre bilar när det inte kostar mycket körtid', () => {
    const problem = makeProblem({ seed: 9, stops: 12, vehicles: 6 });
    const solution = solve(problem, { maxIterations: 1000, vehicleCost: 10 * H });
    expect(validate(problem, solution)).toEqual([]);
    expect(solution.routes.length).toBe(1);
  });
});
