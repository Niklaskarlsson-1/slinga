import type { OrderStatus, PlanStatus, RouteStatus, StopStatus } from '@slinga/db';

export const PLAN_LABEL: Record<PlanStatus, string> = {
  QUEUED: 'I kö',
  OPTIMIZING: 'Optimerar',
  READY: 'Utkast klart',
  PUBLISHED: 'Publicerad',
  FAILED: 'Misslyckades',
  ARCHIVED: 'Ersatt',
};

export const ROUTE_LABEL: Record<RouteStatus, string> = {
  PLANNED: 'Ej startad',
  STARTED: 'Kör',
  DONE: 'Klar',
};

export const STOP_LABEL: Record<StopStatus, string> = {
  PENDING: 'Väntar',
  ARRIVED: 'På plats',
  DELIVERED: 'Levererad',
  FAILED: 'Misslyckad',
};

export const ORDER_LABEL: Record<OrderStatus, string> = {
  NEW: 'Ny',
  PLANNED: 'Planerad',
  OUT_FOR_DELIVERY: 'Ute för leverans',
  DELIVERED: 'Levererad',
  FAILED: 'Misslyckad',
  CANCELLED: 'Avbruten',
};

/** Färgklasser för statusetiketter. */
export const TONE = {
  neutral: 'bg-sunk text-muted',
  info: 'bg-info-bg text-info',
  good: 'bg-good-bg text-good',
  warn: 'bg-warn-bg text-warn',
  bad: 'bg-bad-bg text-bad',
} as const;

export type Tone = keyof typeof TONE;

export function Chip({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return <span className={`inline-flex items-center rounded-[3px] px-1.5 py-0.5 text-xs font-medium whitespace-nowrap ${TONE[tone]}`}>{children}</span>;
}

export const stopTone = (s: StopStatus, late: boolean): Tone =>
  s === 'DELIVERED' ? (late ? 'warn' : 'good') : s === 'FAILED' ? 'bad' : s === 'ARRIVED' ? 'info' : late ? 'warn' : 'neutral';

export const orderTone = (s: OrderStatus): Tone =>
  s === 'DELIVERED' ? 'good' : s === 'FAILED' ? 'bad' : s === 'OUT_FOR_DELIVERY' ? 'info' : s === 'CANCELLED' ? 'neutral' : s === 'NEW' ? 'warn' : 'neutral';
