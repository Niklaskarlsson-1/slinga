/**
 * Händelser i realtid via Postgres LISTEN/NOTIFY. Den som ändrar något skickar en
 * notis på kanalen; webbservern lyssnar och skickar vidare till webbläsarna med SSE.
 * Det behövs alltså ingen separat meddelandetjänst.
 */
import { prisma } from './index.ts';

export const CHANNEL = 'slinga';

export type LiveEvent =
  | { type: 'position'; vehicleId: string; routeId: string | null; lat: number; lon: number; heading: number | null; speed: number | null; at: string }
  | { type: 'stop'; routeId: string; stopId: string; orderId: string; status: string; at: string }
  | { type: 'eta'; routeId: string }
  | { type: 'route'; routeId: string; status: string }
  | { type: 'plan'; planId: string; date: string; status: string; progress?: { iteration: number; bestCost: number; unassigned: number; elapsedMs: number } }
  | { type: 'orders'; date: string };

export async function publish(event: LiveEvent): Promise<void> {
  // NOTIFY har en gräns på 8000 byte per meddelande; händelserna är små.
  await prisma.$executeRaw`SELECT pg_notify(${CHANNEL}, ${JSON.stringify(event)})`;
}
