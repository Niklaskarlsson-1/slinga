/**
 * Vägvisning på vägnätsgrafen med Dijkstras algoritm.
 *
 * Punkter (adresser, bilar) knyts först till närmaste vägsträcka ("snap"). Sökningen
 * kan då starta mitt på en väg och åka åt de håll vägen tillåter, och sluta mitt på
 * en annan väg, så att restiderna blir rätt även för långa vägsträckor och enkelriktat.
 */
import { haversine, projector } from './distance.ts';
import type { Graph } from './graph.ts';
import { MinHeap } from './heap.ts';

export interface LatLon {
  lat: number;
  lon: number;
}

export interface Snap {
  /** Kanten punkten ligger på, och kanten åt andra hållet om vägen är dubbelriktad. */
  edge: number;
  reverse: number;
  /** Hur långt längs `edge` punkten ligger, 0–1. */
  fraction: number;
  /** Punkten på vägen. */
  lat: number;
  lon: number;
  /** Avstånd från den ursprungliga punkten till vägen, i meter. */
  offset: number;
}

export interface RouteStep {
  /** Gatans namn, eller tom sträng. */
  name: string;
  meters: number;
  seconds: number;
}

export interface RouteResult {
  seconds: number;
  meters: number;
  /** Vägens form som [lon, lat], i GeoJSON-ordning. */
  coordinates: [number, number][];
  steps: RouteStep[];
}

const CELL = 250;

/** Ett sätt att lämna eller nå en punkt: via en nod, en kant och en del av kanten. */
interface Endpoint {
  node: number;
  edge: number;
  /** Den del av kanten som ingår, mätt i andel av kanten. */
  from: number;
  to: number;
  cost: number;
}

export class Router {
  private readonly proj;
  private readonly grid = new Map<number, number[]>();
  private readonly dist: Float64Array;
  private readonly prevEdge: Int32Array;
  private readonly settled: Uint8Array;
  private readonly touched: number[] = [];
  private readonly heap = new MinHeap(4096);
  /** Kantens källnod, som CSR-formen annars inte ger direkt. */
  private readonly source: Uint32Array;

  constructor(readonly graph: Graph) {
    const midLat = graph.lat.reduce((a, b) => a + b, 0) / graph.nodeCount / 1e6;
    this.proj = projector(midLat);
    this.dist = new Float64Array(graph.nodeCount).fill(Infinity);
    this.prevEdge = new Int32Array(graph.nodeCount).fill(-1);
    this.settled = new Uint8Array(graph.nodeCount);
    this.source = new Uint32Array(graph.edgeCount);
    for (let n = 0; n < graph.nodeCount; n++) {
      for (let e = graph.offsets[n]; e < graph.offsets[n + 1]; e++) this.source[e] = n;
    }
    this.buildGrid();
  }

  // ---------------------------------------------------------------- snap

  private cellKey(cx: number, cy: number): number {
    return cx * 100_003 + cy;
  }

  private buildGrid(): void {
    const g = this.graph;
    for (let e = 0; e < g.edgeCount; e++) {
      // Dubbelriktade vägar har två kanter med samma form; en räcker i rutnätet.
      const rev = this.findReverse(e);
      if (rev !== -1 && rev < e) continue;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (let p = g.geomOffsets[e]; p < g.geomOffsets[e + 1]; p++) {
        const x = this.proj.x(g.geomLon[p] / 1e6);
        const y = this.proj.y(g.geomLat[p] / 1e6);
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
      for (let cx = Math.floor(minX / CELL); cx <= Math.floor(maxX / CELL); cx++) {
        for (let cy = Math.floor(minY / CELL); cy <= Math.floor(maxY / CELL); cy++) {
          const key = this.cellKey(cx, cy);
          let list = this.grid.get(key);
          if (!list) this.grid.set(key, (list = []));
          list.push(e);
        }
      }
    }
  }

  /** Kanten som går tillbaka längs samma vägsträcka, eller -1 om vägen är enkelriktad. */
  private findReverse(e: number): number {
    const g = this.graph;
    const from = this.source[e];
    const to = g.target[e];
    for (let r = g.offsets[to]; r < g.offsets[to + 1]; r++) {
      if (g.target[r] === from && Math.abs(g.length[r] - g.length[e]) < 0.5) return r;
    }
    return -1;
  }

  /** Knyter en punkt till närmaste väg. Returnerar null om ingen väg finns inom `maxMeters`. */
  snap(point: LatLon, maxMeters = 1500): Snap | null {
    const g = this.graph;
    const px = this.proj.x(point.lon);
    const py = this.proj.y(point.lat);
    const cx = Math.floor(px / CELL);
    const cy = Math.floor(py / CELL);
    let best = null as { edge: number; dist: number; along: number; x: number; y: number } | null;

    for (let ring = 0; ring * CELL <= maxMeters + CELL; ring++) {
      for (let dx = -ring; dx <= ring; dx++) {
        for (let dy = -ring; dy <= ring; dy++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          for (const e of this.grid.get(this.cellKey(cx + dx, cy + dy)) ?? []) {
            let along = 0;
            for (let p = g.geomOffsets[e]; p < g.geomOffsets[e + 1] - 1; p++) {
              const ax = this.proj.x(g.geomLon[p] / 1e6);
              const ay = this.proj.y(g.geomLat[p] / 1e6);
              const bx = this.proj.x(g.geomLon[p + 1] / 1e6);
              const by = this.proj.y(g.geomLat[p + 1] / 1e6);
              const len = Math.hypot(bx - ax, by - ay);
              const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / (len * len)));
              const x = ax + t * (bx - ax);
              const y = ay + t * (by - ay);
              const d = Math.hypot(px - x, py - y);
              if (!best || d < best.dist) best = { edge: e, dist: d, along: along + t * len, x, y };
              along += len;
            }
          }
        }
      }
      // Allt i nästa ring ligger minst ring * CELL bort.
      if (best && best.dist <= ring * CELL) break;
    }
    if (!best || best.dist > maxMeters) return null;

    const total = this.geometryLength(best.edge);
    const fraction = total === 0 ? 0 : Math.min(1, Math.max(0, best.along / total));
    const [lon, lat] = this.pointAt(best.edge, fraction);
    return { edge: best.edge, reverse: this.findReverse(best.edge), fraction, lat, lon, offset: best.dist };
  }

  private geometryLength(e: number): number {
    const g = this.graph;
    let total = 0;
    for (let p = g.geomOffsets[e]; p < g.geomOffsets[e + 1] - 1; p++) {
      total += Math.hypot(
        this.proj.x(g.geomLon[p + 1] / 1e6) - this.proj.x(g.geomLon[p] / 1e6),
        this.proj.y(g.geomLat[p + 1] / 1e6) - this.proj.y(g.geomLat[p] / 1e6),
      );
    }
    return total;
  }

  /** Kantens form mellan två andelar av dess längd, som [lon, lat]. */
  private slice(e: number, from: number, to: number): [number, number][] {
    const g = this.graph;
    const total = this.geometryLength(e);
    const a = from * total;
    const b = to * total;
    const out: [number, number][] = [this.pointAt(e, from)];
    let along = 0;
    for (let p = g.geomOffsets[e]; p < g.geomOffsets[e + 1] - 1; p++) {
      const len = Math.hypot(
        this.proj.x(g.geomLon[p + 1] / 1e6) - this.proj.x(g.geomLon[p] / 1e6),
        this.proj.y(g.geomLat[p + 1] / 1e6) - this.proj.y(g.geomLat[p] / 1e6),
      );
      along += len;
      if (along > a && along < b) out.push([g.geomLon[p + 1] / 1e6, g.geomLat[p + 1] / 1e6]);
    }
    out.push(this.pointAt(e, to));
    return out;
  }

  private pointAt(e: number, fraction: number): [number, number] {
    const g = this.graph;
    const target = fraction * this.geometryLength(e);
    let along = 0;
    for (let p = g.geomOffsets[e]; p < g.geomOffsets[e + 1] - 1; p++) {
      const aLon = g.geomLon[p] / 1e6;
      const aLat = g.geomLat[p] / 1e6;
      const bLon = g.geomLon[p + 1] / 1e6;
      const bLat = g.geomLat[p + 1] / 1e6;
      const len = Math.hypot(this.proj.x(bLon) - this.proj.x(aLon), this.proj.y(bLat) - this.proj.y(aLat));
      if (along + len >= target && len > 0) {
        const t = (target - along) / len;
        return [aLon + t * (bLon - aLon), aLat + t * (bLat - aLat)];
      }
      along += len;
    }
    const last = g.geomOffsets[e + 1] - 1;
    return [g.geomLon[last] / 1e6, g.geomLat[last] / 1e6];
  }

  // ---------------------------------------------------------------- sökning

  /** Sätt att lämna punkten: framåt längs kanten och, om vägen är dubbelriktad, bakåt. */
  private departures(s: Snap): Endpoint[] {
    const g = this.graph;
    const out: Endpoint[] = [{ node: g.target[s.edge], edge: s.edge, from: s.fraction, to: 1, cost: (1 - s.fraction) * g.time[s.edge] }];
    if (s.reverse !== -1) {
      out.push({ node: g.target[s.reverse], edge: s.reverse, from: 1 - s.fraction, to: 1, cost: s.fraction * g.time[s.reverse] });
    }
    return out;
  }

  /** Sätt att nå punkten: från kantens början och, om vägen är dubbelriktad, från andra hållet. */
  private arrivals(s: Snap): Endpoint[] {
    const g = this.graph;
    const out: Endpoint[] = [{ node: this.source[s.edge], edge: s.edge, from: 0, to: s.fraction, cost: s.fraction * g.time[s.edge] }];
    if (s.reverse !== -1) {
      out.push({ node: this.source[s.reverse], edge: s.reverse, from: 0, to: 1 - s.fraction, cost: (1 - s.fraction) * g.time[s.reverse] });
    }
    return out;
  }

  /** Direkt väg längs samma kant, utan att passera någon nod. */
  private direct(from: Snap, to: Snap): Endpoint | null {
    const g = this.graph;
    if (from.edge === to.edge && to.fraction >= from.fraction) {
      return { node: -1, edge: from.edge, from: from.fraction, to: to.fraction, cost: (to.fraction - from.fraction) * g.time[from.edge] };
    }
    if (from.reverse !== -1 && from.reverse === to.reverse && to.fraction <= from.fraction) {
      return {
        node: -1,
        edge: from.reverse,
        from: 1 - from.fraction,
        to: 1 - to.fraction,
        cost: (from.fraction - to.fraction) * g.time[from.reverse],
      };
    }
    return null;
  }

  private reset(): void {
    for (const n of this.touched) {
      this.dist[n] = Infinity;
      this.prevEdge[n] = -1;
      this.settled[n] = 0;
    }
    this.touched.length = 0;
    this.heap.clear();
  }

  /** Dijkstra från startpunkterna tills alla `goals` är avgjorda. */
  private search(starts: Endpoint[], goals: Set<number>): void {
    const g = this.graph;
    this.reset();
    for (const s of starts) {
      if (s.cost < this.dist[s.node]) {
        if (this.dist[s.node] === Infinity) this.touched.push(s.node);
        this.dist[s.node] = s.cost;
        this.prevEdge[s.node] = -2 - starts.indexOf(s);
        this.heap.push(s.node, s.cost);
      }
    }
    let remaining = goals.size;
    while (this.heap.size > 0 && remaining > 0) {
      const d = this.heap.peekKey();
      const n = this.heap.pop();
      if (this.settled[n] || d > this.dist[n]) continue;
      this.settled[n] = 1;
      if (goals.has(n)) remaining--;
      for (let e = g.offsets[n]; e < g.offsets[n + 1]; e++) {
        const m = g.target[e];
        const nd = d + g.time[e];
        if (nd < this.dist[m]) {
          if (this.dist[m] === Infinity) this.touched.push(m);
          this.dist[m] = nd;
          this.prevEdge[m] = e;
          this.heap.push(m, nd);
        }
      }
    }
  }

  /**
   * Restider i sekunder mellan alla par av punkter. Punkter som inte ligger nära
   * någon väg får restiden Infinity.
   */
  matrix(points: LatLon[]): number[][] {
    const snaps = points.map((p) => this.snap(p));
    const goals = new Set<number>();
    for (const s of snaps) if (s) for (const a of this.arrivals(s)) goals.add(a.node);

    return snaps.map((from, i) => {
      const row = new Array<number>(points.length).fill(Infinity);
      if (!from) return row;
      this.search(this.departures(from), goals);
      snaps.forEach((to, j) => {
        if (i === j) {
          row[j] = 0;
          return;
        }
        if (!to) return;
        let best = this.direct(from, to)?.cost ?? Infinity;
        for (const a of this.arrivals(to)) best = Math.min(best, this.dist[a.node] + a.cost);
        row[j] = best / 10;
      });
      return row;
    });
  }

  /** Snabbaste vägen mellan två punkter, med form och gatunamn. */
  route(fromPoint: LatLon, toPoint: LatLon): RouteResult | null {
    const from = this.snap(fromPoint);
    const to = this.snap(toPoint);
    if (!from || !to) return null;
    const starts = this.departures(from);
    const ends = this.arrivals(to);
    this.search(starts, new Set(ends.map((e) => e.node)));

    const direct = this.direct(from, to);
    let best: { cost: number; end: Endpoint | null } = { cost: direct?.cost ?? Infinity, end: null };
    for (const end of ends) {
      const cost = this.dist[end.node] + end.cost;
      if (cost < best.cost) best = { cost, end };
    }
    if (!Number.isFinite(best.cost)) return null;

    // Delar av kanter i ordning: [kant, från andel, till andel].
    const pieces: [number, number, number][] = [];
    if (!best.end) {
      pieces.push([direct!.edge, direct!.from, direct!.to]);
    } else {
      pieces.push([best.end.edge, best.end.from, best.end.to]);
      let n = best.end.node;
      while (this.prevEdge[n] >= 0) {
        const e = this.prevEdge[n];
        pieces.push([e, 0, 1]);
        n = this.source[e];
      }
      const start = starts[-2 - this.prevEdge[n]];
      pieces.push([start.edge, start.from, start.to]);
      pieces.reverse();
    }

    const g = this.graph;
    const coordinates: [number, number][] = [];
    const steps: RouteStep[] = [];
    let meters = 0;
    for (const [e, a, b] of pieces) {
      if (b - a <= 0) continue;
      const part = this.slice(e, a, b);
      for (const c of coordinates.length ? part.slice(1) : part) coordinates.push(c);
      const m = g.length[e] * (b - a);
      const s = (g.time[e] * (b - a)) / 10;
      meters += m;
      const name = g.names[g.name[e]];
      const last = steps.at(-1);
      if (last && last.name === name) {
        last.meters += m;
        last.seconds += s;
      } else {
        steps.push({ name, meters: m, seconds: s });
      }
    }
    if (coordinates.length === 0) coordinates.push([from.lon, from.lat], [to.lon, to.lat]);
    return { seconds: best.cost / 10, meters, coordinates, steps };
  }

  /** Fågelvägen, för jämförelser och tester. */
  static crowFlies(a: LatLon, b: LatLon): number {
    return haversine(a.lat, a.lon, b.lat, b.lon);
  }
}
