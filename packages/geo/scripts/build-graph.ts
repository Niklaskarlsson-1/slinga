/**
 * Bygger vägnätsgrafen och adresslistan från OpenStreetMap-data.
 *
 * Indata (hämtas med `npm run fetch -w @slinga/geo`): data/raw/roads.json och data/raw/addresses.json.
 * Utdata (ligger i repot): data/goteborg.graph.gz och data/goteborg.addresses.json.gz.
 *
 * Kör: npm run geo:build
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { haversine } from '../src/distance.ts';
import { serializeGraph, type Graph } from '../src/graph.ts';
import type { Address } from '../src/geocoder.ts';

const DATA = path.join(import.meta.dirname, '../data');

interface OsmNode {
  type: 'node';
  id: number;
  lat: number;
  lon: number;
}
interface OsmWay {
  type: 'way';
  id: number;
  nodes: number[];
  tags: Record<string, string>;
}

/** Hastighet när vägen saknar skyltad hastighet, i km/h. */
const DEFAULT_SPEED: Record<string, number> = {
  motorway: 100,
  motorway_link: 60,
  trunk: 70,
  trunk_link: 50,
  primary: 50,
  primary_link: 40,
  secondary: 50,
  secondary_link: 40,
  tertiary: 50,
  tertiary_link: 30,
  unclassified: 40,
  residential: 30,
  living_street: 10,
};

/** Hur stor del av den skyltade hastigheten man i snitt håller, med korsningar, ljus och trafik. */
function realisticSpeed(signed: number): number {
  if (signed <= 30) return signed * 0.7;
  if (signed <= 50) return signed * 0.72;
  if (signed <= 70) return signed * 0.82;
  return signed * 0.9;
}

function speedOf(tags: Record<string, string>): number {
  const raw = tags.maxspeed;
  let signed = Number.parseInt(raw ?? '', 10);
  if (raw === 'walk') signed = 7;
  if (!Number.isFinite(signed) || signed <= 0) signed = DEFAULT_SPEED[tags.highway] ?? 30;
  return realisticSpeed(signed);
}

/** 1 = bara i ritningsriktningen, -1 = bara baklänges, 0 = båda hållen. */
function onewayOf(tags: Record<string, string>): 1 | -1 | 0 {
  const v = tags.oneway;
  if (v === '-1' || v === 'reverse') return -1;
  if (v === 'yes' || v === '1' || v === 'true') return 1;
  if (v === 'no') return 0;
  if (tags.highway === 'motorway' || tags.junction === 'roundabout' || tags.junction === 'circular') return 1;
  return 0;
}

function buildGraph(): Graph {
  const osm = JSON.parse(readFileSync(path.join(DATA, 'raw/roads.json'), 'utf8')) as { elements: (OsmNode | OsmWay)[] };
  const coords = new Map<number, [number, number]>();
  const ways: OsmWay[] = [];
  for (const e of osm.elements) {
    if (e.type === 'node') coords.set(e.id, [e.lat, e.lon]);
    else if (e.type === 'way' && e.tags?.highway) ways.push(e);
  }

  // Noder som delas av flera vägar, eller är ändpunkter, blir noder i grafen.
  const uses = new Map<number, number>();
  for (const w of ways) {
    w.nodes.forEach((id, i) => {
      const end = i === 0 || i === w.nodes.length - 1;
      uses.set(id, (uses.get(id) ?? 0) + (end ? 2 : 1));
    });
  }

  const names = [''];
  const nameIndex = new Map<string, number>([['', 0]]);
  const nodeIndex = new Map<number, number>();
  const nodeIdOf = (osmId: number) => {
    let i = nodeIndex.get(osmId);
    if (i === undefined) nodeIndex.set(osmId, (i = nodeIndex.size));
    return i;
  };

  interface RawEdge {
    from: number;
    to: number;
    time: number;
    length: number;
    name: number;
    geom: [number, number][];
  }
  const edges: RawEdge[] = [];

  for (const w of ways) {
    const pts = w.nodes.filter((id) => coords.has(id));
    if (pts.length < 2) continue;
    const speed = speedOf(w.tags) / 3.6;
    const oneway = onewayOf(w.tags);
    const label = w.tags.name ?? w.tags.ref ?? '';
    let name = nameIndex.get(label);
    if (name === undefined) {
      name = names.length;
      names.push(label);
      nameIndex.set(label, name);
    }

    let start = 0;
    let length = 0;
    for (let i = 1; i < pts.length; i++) {
      const [aLat, aLon] = coords.get(pts[i - 1])!;
      const [bLat, bLon] = coords.get(pts[i])!;
      length += haversine(aLat, aLon, bLat, bLon);
      const isNode = i === pts.length - 1 || (uses.get(pts[i]) ?? 0) >= 2;
      if (!isNode) continue;
      const geom = pts.slice(start, i + 1).map((id) => coords.get(id)!);
      const from = nodeIdOf(pts[start]);
      const to = nodeIdOf(pts[i]);
      const time = length / speed;
      if (from !== to && length > 0) {
        if (oneway !== -1) edges.push({ from, to, time, length, name, geom });
        if (oneway !== 1) edges.push({ from: to, to: from, time, length, name, geom: [...geom].reverse() });
      }
      start = i;
      length = 0;
    }
  }

  // Behåll bara den största starkt sammanhängande komponenten, så att alla punkter
  // går att nå från alla andra (öar och avstängda områden tas bort).
  const keep = largestStronglyConnected(nodeIndex.size, edges);
  const remap = new Int32Array(nodeIndex.size).fill(-1);
  let nodeCount = 0;
  for (let i = 0; i < keep.length; i++) if (keep[i]) remap[i] = nodeCount++;
  const kept = edges.filter((e) => keep[e.from] && keep[e.to]);
  kept.sort((a, b) => remap[a.from] - remap[b.from]);

  const lat = new Int32Array(nodeCount);
  const lon = new Int32Array(nodeCount);
  for (const [osmId, i] of nodeIndex) {
    if (remap[i] < 0) continue;
    const [la, lo] = coords.get(osmId)!;
    lat[remap[i]] = Math.round(la * 1e6);
    lon[remap[i]] = Math.round(lo * 1e6);
  }

  const offsets = new Uint32Array(nodeCount + 1);
  for (const e of kept) offsets[remap[e.from] + 1]++;
  for (let i = 0; i < nodeCount; i++) offsets[i + 1] += offsets[i];

  const geomTotal = kept.reduce((n, e) => n + e.geom.length, 0);
  const g: Graph = {
    nodeCount,
    edgeCount: kept.length,
    lat,
    lon,
    offsets,
    target: new Uint32Array(kept.length),
    time: new Uint32Array(kept.length),
    length: new Float32Array(kept.length),
    name: new Uint32Array(kept.length),
    geomOffsets: new Uint32Array(kept.length + 1),
    geomLat: new Int32Array(geomTotal),
    geomLon: new Int32Array(geomTotal),
    names,
  };
  let gp = 0;
  kept.forEach((e, i) => {
    g.target[i] = remap[e.to];
    g.time[i] = Math.max(1, Math.round(e.time * 10));
    g.length[i] = e.length;
    g.name[i] = e.name;
    g.geomOffsets[i] = gp;
    for (const [la, lo] of e.geom) {
      g.geomLat[gp] = Math.round(la * 1e6);
      g.geomLon[gp] = Math.round(lo * 1e6);
      gp++;
    }
  });
  g.geomOffsets[kept.length] = gp;
  return g;
}

/** Kosarajus algoritm utan rekursion. Returnerar vilka noder som hör till den största komponenten. */
function largestStronglyConnected(n: number, edges: { from: number; to: number }[]): Uint8Array {
  const adjacency = (reverse: boolean) => {
    const off = new Uint32Array(n + 1);
    for (const e of edges) off[(reverse ? e.to : e.from) + 1]++;
    for (let i = 0; i < n; i++) off[i + 1] += off[i];
    const fill = off.slice(0, n);
    const to = new Uint32Array(edges.length);
    for (const e of edges) to[fill[reverse ? e.to : e.from]++] = reverse ? e.from : e.to;
    return { off, to };
  };
  const fwd = adjacency(false);
  const rev = adjacency(true);

  const visited = new Uint8Array(n);
  const order: number[] = [];
  const stack: number[] = [];
  const cursor = new Uint32Array(n);
  for (let s = 0; s < n; s++) {
    if (visited[s]) continue;
    stack.push(s);
    visited[s] = 1;
    cursor[s] = fwd.off[s];
    while (stack.length) {
      const v = stack[stack.length - 1];
      if (cursor[v] < fwd.off[v + 1]) {
        const w = fwd.to[cursor[v]++];
        if (!visited[w]) {
          visited[w] = 1;
          cursor[w] = fwd.off[w];
          stack.push(w);
        }
      } else {
        order.push(stack.pop()!);
      }
    }
  }

  const component = new Int32Array(n).fill(-1);
  const sizes: number[] = [];
  for (let i = order.length - 1; i >= 0; i--) {
    const s = order[i];
    if (component[s] !== -1) continue;
    const c = sizes.length;
    let size = 0;
    stack.push(s);
    component[s] = c;
    while (stack.length) {
      const v = stack.pop()!;
      size++;
      for (let k = rev.off[v]; k < rev.off[v + 1]; k++) {
        const w = rev.to[k];
        if (component[w] === -1) {
          component[w] = c;
          stack.push(w);
        }
      }
    }
    sizes.push(size);
  }
  const biggest = sizes.indexOf(Math.max(...sizes));
  const keep = new Uint8Array(n);
  for (let i = 0; i < n; i++) keep[i] = component[i] === biggest ? 1 : 0;
  return keep;
}

function buildAddresses(): Address[] {
  const osm = JSON.parse(readFileSync(path.join(DATA, 'raw/addresses.json'), 'utf8')) as {
    elements: { lat?: number; lon?: number; center?: { lat: number; lon: number }; tags: Record<string, string> }[];
  };
  const seen = new Set<string>();
  const out: Address[] = [];
  for (const e of osm.elements) {
    const lat = e.lat ?? e.center?.lat;
    const lon = e.lon ?? e.center?.lon;
    const street = e.tags['addr:street']?.trim();
    const number = e.tags['addr:housenumber']?.trim();
    if (lat === undefined || lon === undefined || !street || !number) continue;
    const key = `${street.toLowerCase()}|${number.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      street,
      number,
      postcode: e.tags['addr:postcode']?.replace(/\s/g, '') ?? '',
      city: e.tags['addr:city'] ?? '',
      lat: Math.round(lat * 1e6) / 1e6,
      lon: Math.round(lon * 1e6) / 1e6,
    });
  }
  return out;
}

const started = Date.now();
const graph = buildGraph();
const graphFile = serializeGraph(graph);
writeFileSync(path.join(DATA, 'goteborg.graph.gz'), graphFile);
console.log(
  `Graf: ${graph.nodeCount} noder, ${graph.edgeCount} kanter, ${graph.geomLat.length} formpunkter, ${(graphFile.length / 1e6).toFixed(1)} MB`,
);

const addresses = buildAddresses();
const addressFile = gzipSync(JSON.stringify(addresses), { level: 9 });
writeFileSync(path.join(DATA, 'goteborg.addresses.json.gz'), addressFile);
console.log(`Adresser: ${addresses.length}, ${(addressFile.length / 1e6).toFixed(1)} MB`);
console.log(`Klart på ${((Date.now() - started) / 1000).toFixed(1)} s`);
