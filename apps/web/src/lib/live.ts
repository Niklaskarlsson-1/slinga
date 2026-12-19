import 'server-only';
import { EventEmitter } from 'node:events';
import { Client } from 'pg';
import { CHANNEL, type LiveEvent } from '@slinga/db/events';

/**
 * En enda anslutning per server som lyssnar på Postgres-kanalen och fördelar
 * händelserna till alla öppna SSE-strömmar. Återansluter av sig själv.
 */
class Hub extends EventEmitter {
  private client: Client | null = null;
  private connecting: Promise<void> | null = null;

  constructor() {
    super();
    this.setMaxListeners(0);
  }

  ensure(): Promise<void> {
    this.connecting ??= this.connect();
    return this.connecting;
  }

  private async connect(): Promise<void> {
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    client.on('notification', (msg) => {
      if (msg.channel !== CHANNEL || !msg.payload) return;
      try {
        this.emit('event', JSON.parse(msg.payload) as LiveEvent);
      } catch {
        // Trasigt meddelande; hoppa över.
      }
    });
    const retry = () => {
      this.client = null;
      this.connecting = null;
      setTimeout(() => void this.ensure().catch(() => undefined), 2000);
    };
    client.on('error', retry);
    client.on('end', retry);
    await client.connect();
    await client.query(`LISTEN ${CHANNEL}`);
    this.client = client;
  }
}

const g = globalThis as unknown as { slingaHub?: Hub };
const hub = (g.slingaHub ??= new Hub());

export async function subscribe(listener: (event: LiveEvent) => void): Promise<() => void> {
  await hub.ensure();
  hub.on('event', listener);
  return () => hub.off('event', listener);
}

/** En SSE-ström som skickar det `pick` returnerar för varje händelse. */
export function sseResponse(request: Request, pick: (event: LiveEvent) => unknown | null): Response {
  const encoder = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (data: string) => {
        try {
          controller.enqueue(encoder.encode(data));
        } catch {
          cleanup();
        }
      };
      const unsubscribe = await subscribe((event) => {
        const out = pick(event);
        if (out) send(`data: ${JSON.stringify(out)}\n\n`);
      });
      // Håller anslutningen vid liv genom proxyer som stänger tysta anslutningar.
      const ping = setInterval(() => send(': ping\n\n'), 20_000);
      cleanup = () => {
        clearInterval(ping);
        unsubscribe();
      };
      request.signal.addEventListener('abort', () => {
        cleanup();
        try {
          controller.close();
        } catch {
          // Redan stängd.
        }
      });
      send('retry: 3000\n\n');
    },
    cancel() {
      cleanup();
    },
  });
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
