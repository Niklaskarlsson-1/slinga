/**
 * Förarappens utkorg. Allt föraren gör sparas först i IndexedDB och skickas sedan
 * i ordning till servern. Utan täckning ligger händelserna kvar tills nätet är
 * tillbaka, även om appen stängs. Leveransfoton sparas som Blob i samma post.
 */

export type DriverEvent =
  | { id: string; routeId: string; type: 'start' | 'finish'; occurredAt: string }
  | { id: string; routeId: string; stopId: string; type: 'arrive'; occurredAt: string }
  | { id: string; routeId: string; stopId: string; type: 'deliver'; occurredAt: string; receivedBy?: string; photoKey?: string; note?: string }
  | { id: string; routeId: string; stopId: string; type: 'fail'; occurredAt: string; reason: string; note?: string };

export interface OutboxItem {
  id: string;
  seq: number;
  event: DriverEvent;
  photo?: Blob;
}

const DB_NAME = 'slinga-forare';
const STORE = 'outbox';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

let dbPromise: Promise<IDBDatabase> | null = null;
const db = () => (dbPromise ??= open());

function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return db().then(
    (d) =>
      new Promise((resolve, reject) => {
        const t = d.transaction(STORE, mode);
        const req = run(t.objectStore(STORE));
        t.oncomplete = () => resolve(req ? req.result : undefined);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      }),
  );
}

export async function listOutbox(): Promise<OutboxItem[]> {
  const items = ((await tx('readonly', (s) => s.getAll())) ?? []) as OutboxItem[];
  return items.sort((a, b) => a.seq - b.seq);
}

export async function enqueue(event: DriverEvent, photo?: Blob): Promise<void> {
  // Tidsstämpel plus räknare, så att ordningen håller även för tryck i samma millisekund.
  const seq = Date.now() * 1000 + (counter++ % 1000);
  await tx('readwrite', (s) => s.put({ id: event.id, seq, event, photo } satisfies OutboxItem));
}
let counter = 0;

async function remove(id: string) {
  await tx('readwrite', (s) => s.delete(id));
}

async function save(item: OutboxItem) {
  await tx('readwrite', (s) => s.put(item));
}

export interface FlushResult {
  sent: number;
  pending: number;
  /** Händelser som servern inte godtog, t.ex. för en rutt som inte längre gäller. */
  rejected: { id: string; error: string }[];
  offline: boolean;
}

let flushing: Promise<FlushResult> | null = null;

/** Skickar allt i utkorgen. Säkert att anropa ofta; bara en sändning pågår åt gången. */
export function flush(): Promise<FlushResult> {
  flushing ??= doFlush().finally(() => {
    flushing = null;
  });
  return flushing;
}

async function doFlush(): Promise<FlushResult> {
  const result: FlushResult = { sent: 0, pending: 0, rejected: [], offline: false };
  let items = await listOutbox();
  try {
    // Foton först, så att leveranshändelsen kan peka på den uppladdade filen.
    for (const item of items) {
      if (item.event.type !== 'deliver' || !item.photo || item.event.photoKey) continue;
      const body = new FormData();
      body.set('file', item.photo, 'leverans.jpg');
      body.set('stopId', item.event.stopId);
      body.set('eventId', item.event.id);
      const res = await fetch('/api/forare/foto', { method: 'POST', body });
      if (res.status >= 500) throw new Error('server');
      if (res.ok) {
        const { key } = (await res.json()) as { key: string };
        item.event = { ...item.event, photoKey: key };
      }
      // Ett avvisat foto (för stort, fel format) ska inte stoppa leveransen.
      delete item.photo;
      await save(item);
    }
    items = await listOutbox();
    if (items.length) {
      const res = await fetch('/api/forare/handelser', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events: items.map((i) => i.event) }),
      });
      if (res.status === 401) throw Object.assign(new Error('utloggad'), { status: 401 });
      if (!res.ok) throw new Error('server');
      const { results } = (await res.json()) as { results: { id: string; ok: boolean; error?: string }[] };
      for (const r of results) {
        await remove(r.id);
        if (r.ok) result.sent++;
        else result.rejected.push({ id: r.id, error: r.error ?? 'Okänt fel' });
      }
    }
  } catch {
    result.offline = true;
  }
  result.pending = (await listOutbox()).length;
  return result;
}

/** Skalar ner kamerabilden innan den sparas, så att den går fort att skicka på dålig täckning. */
export async function compressPhoto(file: File, maxSide = 1280): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.75));
    return blob ?? file;
  } catch {
    return file;
  }
}
