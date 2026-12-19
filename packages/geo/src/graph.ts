/**
 * Vägnätet som en kompakt graf i CSR-form (compressed sparse row): för nod n ligger
 * dess utgående kanter på index `offsets[n]` till `offsets[n + 1]` i kantlistorna.
 *
 * Noderna är korsningar och vägslut. Raka vägsträckor mellan två korsningar är en
 * enda kant med sin form sparad som geometri, så att sökningen bara behöver besöka
 * korsningar.
 */
import { gunzipSync, gzipSync } from 'node:zlib';

export interface Graph {
  nodeCount: number;
  edgeCount: number;
  /** Nodernas position i mikrograder. */
  lat: Int32Array;
  lon: Int32Array;
  offsets: Uint32Array;
  /** Kantens slutnod. */
  target: Uint32Array;
  /** Restid i tiondelar av sekunder. */
  time: Uint32Array;
  /** Längd i meter. */
  length: Float32Array;
  /** Index i `names`, eller 0 för en namnlös väg. */
  name: Uint32Array;
  /** Kantens form: punkterna `geomOffsets[e]` till `geomOffsets[e + 1]` i geomLat/geomLon, inklusive båda ändarna. */
  geomOffsets: Uint32Array;
  geomLat: Int32Array;
  geomLon: Int32Array;
  names: string[];
}

const ARRAYS = [
  ['lat', Int32Array],
  ['lon', Int32Array],
  ['offsets', Uint32Array],
  ['target', Uint32Array],
  ['time', Uint32Array],
  ['length', Float32Array],
  ['name', Uint32Array],
  ['geomOffsets', Uint32Array],
  ['geomLat', Int32Array],
  ['geomLon', Int32Array],
] as const;

type ArrayKey = (typeof ARRAYS)[number][0];

/** Sparar grafen som ett JSON-huvud följt av de binära listorna, gzippat. */
export function serializeGraph(g: Graph): Buffer {
  const header = {
    nodeCount: g.nodeCount,
    edgeCount: g.edgeCount,
    names: g.names,
    sizes: Object.fromEntries(ARRAYS.map(([k]) => [k, g[k].length])),
  };
  const head = Buffer.from(JSON.stringify(header));
  const len = Buffer.alloc(4);
  len.writeUInt32LE(head.length);
  const parts: Buffer[] = [len, head];
  let used = 4 + head.length;
  for (const [k] of ARRAYS) {
    // Varje lista börjar på en adress delbar med 4, så att den kan läsas utan kopiering.
    const pad = (4 - (used % 4)) % 4;
    parts.push(Buffer.alloc(pad));
    const arr = g[k];
    parts.push(Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength));
    used += pad + arr.byteLength;
  }
  return gzipSync(Buffer.concat(parts), { level: 9 });
}

export function deserializeGraph(data: Buffer): Graph {
  const raw = gunzipSync(data);
  const buf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
  const headLen = raw.readUInt32LE(0);
  const header = JSON.parse(raw.subarray(4, 4 + headLen).toString()) as {
    nodeCount: number;
    edgeCount: number;
    names: string[];
    sizes: Record<ArrayKey, number>;
  };
  let pos = 4 + headLen;
  const arrays = {} as Record<ArrayKey, Int32Array | Uint32Array | Float32Array>;
  for (const [k, Type] of ARRAYS) {
    pos += (4 - (pos % 4)) % 4;
    arrays[k] = new Type(buf, pos, header.sizes[k]);
    pos += header.sizes[k] * 4;
  }
  return { nodeCount: header.nodeCount, edgeCount: header.edgeCount, names: header.names, ...arrays } as Graph;
}
