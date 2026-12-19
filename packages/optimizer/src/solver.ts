/**
 * Ruttoptimering för flera bilar med kapacitet, tidsfönster och arbetspass (VRPTW).
 *
 * Metoden är Adaptive Large Neighborhood Search (Ropke & Pisinger 2006):
 * 1. En startlösning byggs med regret-insättning.
 * 2. Varje iteration river ett "destroy"-steg ut en del stopp och ett "repair"-steg
 *    sätter tillbaka dem där de gör minst skada.
 * 3. Nya lösningar accepteras med simulerad nedkylning, så att sökningen kan ta sig
 *    ur lokala minimum.
 * 4. Stegen som ofta ger bra lösningar väljs oftare (de adaptiva vikterna).
 *
 * Att kontrollera om ett stopp får plats någonstans görs i konstant tid med hjälp
 * av "senaste möjliga starttid" för varje stopp i rutten.
 */
import { Random } from './random.ts';
import type { Options, Problem, Route, Solution } from './types.ts';

const UNASSIGNED_PENALTY = 1_000_000;

interface Plan {
  /** Stoppindex per bil. */
  routes: number[][];
  unassigned: Set<number>;
}

/** Förberäknade tider för en rutt, så att insättningar kan prövas i konstant tid. */
interface RouteTiming {
  /** Starttid för leveransen vid varje position. */
  start: Float64Array;
  /** Senaste starttid vid varje position som fortfarande håller resten av rutten. */
  latest: Float64Array;
  load: number;
  drive: number;
}

interface Insertion {
  route: number;
  position: number;
  delta: number;
}

type Destroy = (plan: Plan, count: number) => void;
type Repair = (plan: Plan) => void;

export function solve(problem: Problem, options: Options = {}): Solution {
  return new Solver(problem, options).run();
}

class Solver {
  private readonly rand: Random;
  private readonly t: ArrayLike<ArrayLike<number>>;
  private readonly timeLimit: number;
  private readonly maxIterations: number;
  private readonly vehicleCost: number;
  /** Största restid i matrisen, för att normalisera "släktskap" mellan stopp. */
  private readonly maxTravel: number;
  private readonly destroys: Destroy[];
  private readonly repairs: Repair[];
  private timing: RouteTiming[] = [];

  constructor(
    private readonly problem: Problem,
    private readonly options: Options,
  ) {
    this.rand = new Random(options.seed ?? 1);
    this.t = problem.durations;
    this.timeLimit = options.timeLimitMs ?? 2_000;
    this.maxIterations = options.maxIterations ?? Number.POSITIVE_INFINITY;
    this.vehicleCost = options.vehicleCost ?? 600;
    let max = 1;
    for (const s of problem.stops) for (const o of problem.stops) max = Math.max(max, this.t[s.location][o.location]);
    this.maxTravel = max;
    this.destroys = [
      (p, q) => this.randomRemoval(p, q),
      (p, q) => this.worstRemoval(p, q),
      (p, q) => this.relatedRemoval(p, q),
      (p, q) => this.routeRemoval(p, q),
    ];
    this.repairs = [(p) => this.greedyInsert(p), (p) => this.regretInsert(p, 2), (p) => this.regretInsert(p, 3)];
  }

  run(): Solution {
    const began = Date.now();
    const stopCount = this.problem.stops.length;

    let current: Plan = { routes: this.problem.vehicles.map(() => []), unassigned: new Set(this.problem.stops.keys()) };
    this.regretInsert(current, 3);
    let currentCost = this.cost(current);
    let best = clone(current);
    let bestCost = currentCost;

    const dWeights = this.destroys.map(() => 1);
    const rWeights = this.repairs.map(() => 1);
    const dScores = this.destroys.map(() => 0);
    const rScores = this.repairs.map(() => 0);
    const dUses = this.destroys.map(() => 0);
    const rUses = this.repairs.map(() => 0);

    // Starttemperaturen gör att en lösning som är 5 % sämre accepteras hälften av gångerna.
    const routeCost = Math.max(1, currentCost % UNASSIGNED_PENALTY);
    const t0 = (0.05 * routeCost) / Math.LN2;
    const tEnd = t0 / 1000;

    let iteration = 0;
    if (stopCount > 1) {
      while (iteration < this.maxIterations) {
        const elapsed = Date.now() - began;
        if (elapsed >= this.timeLimit) break;
        iteration++;

        const progress = Math.max(elapsed / this.timeLimit, Number.isFinite(this.maxIterations) ? iteration / this.maxIterations : 0);
        const temperature = t0 * Math.pow(tEnd / t0, progress);

        const di = this.rand.weighted(dWeights);
        const ri = this.rand.weighted(rWeights);
        const candidate = clone(current);
        const assigned = stopCount - candidate.unassigned.size;
        // Riv ut 10–40 % av stoppen, men minst fyra så att små rutter kan ordnas om helt.
        const low = Math.min(assigned, Math.max(1, Math.round(stopCount * 0.1)));
        const high = Math.min(assigned, Math.max(low, 4, Math.min(40, Math.round(stopCount * 0.4))));
        this.destroys[di](candidate, low + this.rand.int(high - low + 1));
        this.repairs[ri](candidate);
        const cost = this.cost(candidate);

        let score = 0;
        if (cost < bestCost - 1e-6) {
          best = clone(candidate);
          bestCost = cost;
          current = candidate;
          currentCost = cost;
          score = 33;
        } else if (cost < currentCost - 1e-6) {
          current = candidate;
          currentCost = cost;
          score = 9;
        } else if (this.rand.next() < Math.exp((currentCost - cost) / temperature)) {
          current = candidate;
          currentCost = cost;
          score = 13;
        }
        dScores[di] += score;
        rScores[ri] += score;
        dUses[di]++;
        rUses[ri]++;

        if (iteration % 100 === 0) {
          updateWeights(dWeights, dScores, dUses);
          updateWeights(rWeights, rScores, rUses);
          this.options.onProgress?.({ iteration, elapsedMs: Date.now() - began, bestCost, unassigned: best.unassigned.size });
        }
      }
    }
    return this.toSolution(best, bestCost, iteration);
  }

  // ---------------------------------------------------------------- tider och kostnad

  private cost(plan: Plan): number {
    let cost = plan.unassigned.size * UNASSIGNED_PENALTY;
    plan.routes.forEach((route, v) => {
      if (route.length === 0) return;
      cost += this.vehicleCost + this.driveTime(route, v);
    });
    return cost;
  }

  private driveTime(route: number[], v: number): number {
    const depot = this.problem.vehicles[v].depot;
    let prev = depot;
    let drive = 0;
    for (const s of route) {
      const loc = this.problem.stops[s].location;
      drive += this.t[prev][loc];
      prev = loc;
    }
    return drive + this.t[prev][depot];
  }

  private computeTiming(plan: Plan): void {
    this.timing = plan.routes.map((route, v) => this.routeTiming(route, v));
  }

  private routeTiming(route: number[], v: number): RouteTiming {
    const vehicle = this.problem.vehicles[v];
    const stops = this.problem.stops;
    const start = new Float64Array(route.length);
    const latest = new Float64Array(route.length);
    let time = vehicle.shiftStart;
    let prev = vehicle.depot;
    let load = 0;
    let drive = 0;
    for (let k = 0; k < route.length; k++) {
      const s = stops[route[k]];
      drive += this.t[prev][s.location];
      start[k] = Math.max(time + this.t[prev][s.location], s.windowStart);
      time = start[k] + s.service;
      prev = s.location;
      load += s.demand;
    }
    drive += this.t[prev][vehicle.depot];
    let next = vehicle.shiftEnd;
    let nextLoc = vehicle.depot;
    for (let k = route.length - 1; k >= 0; k--) {
      const s = stops[route[k]];
      latest[k] = Math.min(s.windowEnd, next - this.t[s.location][nextLoc] - s.service);
      next = latest[k];
      nextLoc = s.location;
    }
    return { start, latest, load, drive };
  }

  /** Billigaste tillåtna platsen för stoppet i rutten, eller null om det inte får plats. */
  private bestInRoute(plan: Plan, stopIndex: number, v: number): Insertion | null {
    const vehicle = this.problem.vehicles[v];
    const stop = this.problem.stops[stopIndex];
    const timing = this.timing[v];
    const route = plan.routes[v];
    if (timing.load + stop.demand > vehicle.capacity) return null;

    let best: Insertion | null = null;
    for (let p = 0; p <= route.length; p++) {
      const prevLoc = p === 0 ? vehicle.depot : this.problem.stops[route[p - 1]].location;
      const prevDeparture = p === 0 ? vehicle.shiftStart : timing.start[p - 1] + this.problem.stops[route[p - 1]].service;
      const begin = Math.max(prevDeparture + this.t[prevLoc][stop.location], stop.windowStart);
      if (begin > stop.windowEnd) continue;
      const leave = begin + stop.service;
      let delta: number;
      if (p === route.length) {
        if (leave + this.t[stop.location][vehicle.depot] > vehicle.shiftEnd) continue;
        delta = this.t[prevLoc][stop.location] + this.t[stop.location][vehicle.depot] - this.t[prevLoc][vehicle.depot];
      } else {
        const next = this.problem.stops[route[p]];
        const nextBegin = Math.max(leave + this.t[stop.location][next.location], next.windowStart);
        if (nextBegin > timing.latest[p]) continue;
        delta = this.t[prevLoc][stop.location] + this.t[stop.location][next.location] - this.t[prevLoc][next.location];
      }
      if (route.length === 0) delta += this.vehicleCost;
      if (!best || delta < best.delta) best = { route: v, position: p, delta };
    }
    return best;
  }

  private insert(plan: Plan, stopIndex: number, at: Insertion): void {
    plan.routes[at.route].splice(at.position, 0, stopIndex);
    plan.unassigned.delete(stopIndex);
    this.timing[at.route] = this.routeTiming(plan.routes[at.route], at.route);
  }

  // ---------------------------------------------------------------- repair

  private greedyInsert(plan: Plan): void {
    this.computeTiming(plan);
    for (;;) {
      let chosen: { stop: number; at: Insertion } | null = null;
      for (const s of plan.unassigned) {
        for (let v = 0; v < plan.routes.length; v++) {
          const at = this.bestInRoute(plan, s, v);
          if (at && (!chosen || at.delta < chosen.at.delta)) chosen = { stop: s, at };
        }
      }
      if (!chosen) return;
      this.insert(plan, chosen.stop, chosen.at);
    }
  }

  /**
   * Sätter först in stoppet som förlorar mest på att inte få sin bästa plats,
   * mätt mot de k bästa bilarna. Stopp med få möjliga bilar prioriteras.
   */
  private regretInsert(plan: Plan, k: number): void {
    this.computeTiming(plan);
    for (;;) {
      let chosen: { stop: number; at: Insertion; regret: number } | null = null;
      for (const s of plan.unassigned) {
        const options: Insertion[] = [];
        for (let v = 0; v < plan.routes.length; v++) {
          const at = this.bestInRoute(plan, s, v);
          if (at) options.push(at);
        }
        if (options.length === 0) continue;
        options.sort((a, b) => a.delta - b.delta);
        let regret = 0;
        for (let i = 1; i < k; i++) regret += (options[i]?.delta ?? options[0].delta + 1e7) - options[0].delta;
        if (
          !chosen ||
          regret > chosen.regret + 1e-9 ||
          (Math.abs(regret - chosen.regret) <= 1e-9 && options[0].delta < chosen.at.delta)
        ) {
          chosen = { stop: s, at: options[0], regret };
        }
      }
      if (!chosen) return;
      this.insert(plan, chosen.stop, chosen.at);
    }
  }

  // ---------------------------------------------------------------- destroy

  private assignedStops(plan: Plan): number[] {
    return plan.routes.flat();
  }

  private remove(plan: Plan, stopIndex: number): void {
    for (const route of plan.routes) {
      const i = route.indexOf(stopIndex);
      if (i !== -1) {
        route.splice(i, 1);
        plan.unassigned.add(stopIndex);
        return;
      }
    }
  }

  private randomRemoval(plan: Plan, count: number): void {
    for (const s of this.rand.shuffle(this.assignedStops(plan)).slice(0, count)) this.remove(plan, s);
  }

  /** Tar bort stoppen som kostar mest körtid där de ligger, med lite slump. */
  private worstRemoval(plan: Plan, count: number): void {
    for (let n = 0; n < count; n++) {
      const savings: { stop: number; saving: number }[] = [];
      plan.routes.forEach((route, v) => {
        const depot = this.problem.vehicles[v].depot;
        route.forEach((s, i) => {
          const prev = i === 0 ? depot : this.problem.stops[route[i - 1]].location;
          const next = i === route.length - 1 ? depot : this.problem.stops[route[i + 1]].location;
          const loc = this.problem.stops[s].location;
          savings.push({ stop: s, saving: this.t[prev][loc] + this.t[loc][next] - this.t[prev][next] });
        });
      });
      if (savings.length === 0) return;
      savings.sort((a, b) => b.saving - a.saving);
      this.remove(plan, savings[Math.floor(Math.pow(this.rand.next(), 4) * savings.length)].stop);
    }
  }

  /** Tar bort stopp som liknar varandra i plats och tid, så att de kan byta plats med varandra. */
  private relatedRemoval(plan: Plan, count: number): void {
    const assigned = this.assignedStops(plan);
    if (assigned.length === 0) return;
    const seed = this.rand.pick(assigned);
    const a = this.problem.stops[seed];
    const relatedness = (s: number) => {
      const b = this.problem.stops[s];
      const travel = (this.t[a.location][b.location] + this.t[b.location][a.location]) / (2 * this.maxTravel);
      const window = Math.abs(a.windowStart - b.windowStart) / 86_400;
      return travel + window;
    };
    const ranked = assigned.filter((s) => s !== seed).sort((x, y) => relatedness(x) - relatedness(y));
    this.remove(plan, seed);
    for (let n = 1; n < count && ranked.length > 0; n++) {
      const i = Math.floor(Math.pow(this.rand.next(), 6) * ranked.length);
      this.remove(plan, ranked.splice(i, 1)[0]);
    }
  }

  /** Tömmer en hel rutt, så att lösningar med färre bilar kan hittas. */
  private routeRemoval(plan: Plan, count: number): void {
    const used = plan.routes.map((r, v) => ({ r, v })).filter((x) => x.r.length > 0);
    if (used.length === 0) return;
    used.sort((a, b) => a.r.length - b.r.length);
    // Oftast en kort rutt, ibland vilken som helst.
    const pick = this.rand.next() < 0.7 ? used[0] : this.rand.pick(used);
    for (const s of [...pick.r]) this.remove(plan, s);
    if (pick.r.length < count) this.randomRemoval(plan, count - pick.r.length);
  }

  // ---------------------------------------------------------------- resultat

  private toSolution(plan: Plan, cost: number, iterations: number): Solution {
    const routes: Route[] = [];
    plan.routes.forEach((route, v) => {
      if (route.length === 0) return;
      const vehicle = this.problem.vehicles[v];
      const timing = this.routeTiming(route, v);
      const first = this.problem.stops[route[0]];
      // Bilen åker så sent som möjligt utan att någon leverans blir senare.
      const departure = Math.max(vehicle.shiftStart, timing.start[0] - this.t[vehicle.depot][first.location]);
      // Tiderna räknas om från den senare avgången, så att väntan fördelas rätt.
      let time = departure;
      let prev = vehicle.depot;
      const stops = route.map((s) => {
        const stop = this.problem.stops[s];
        const arrival = time + this.t[prev][stop.location];
        const start = Math.max(arrival, stop.windowStart);
        time = start + stop.service;
        prev = stop.location;
        return { stopId: stop.id, arrival, start, departure: time };
      });
      routes.push({
        vehicleId: vehicle.id,
        stops,
        departure,
        returnAt: time + this.t[prev][vehicle.depot],
        load: timing.load,
        driveTime: timing.drive,
      });
    });
    const unassigned = [...plan.unassigned].map((s) => this.problem.stops[s].id);
    return { routes, unassigned, cost, iterations };
  }
}

function clone(plan: Plan): Plan {
  return { routes: plan.routes.map((r) => [...r]), unassigned: new Set(plan.unassigned) };
}

function updateWeights(weights: number[], scores: number[], uses: number[]): void {
  const reaction = 0.15;
  for (let i = 0; i < weights.length; i++) {
    if (uses[i] > 0) weights[i] = Math.max(0.05, weights[i] * (1 - reaction) + (reaction * scores[i]) / uses[i]);
    scores[i] = 0;
    uses[i] = 0;
  }
}
