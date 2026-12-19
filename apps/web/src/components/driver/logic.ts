/** Förarappens rena logik, utan React, så att den kan testas för sig. */
import type { DriverRoute, DriverStop } from '@/lib/driver';
import type { DriverEvent } from './outbox';

/** Samma regler som servern, så att appen visar rätt läge även innan händelserna skickats. */
export function applyLocal(route: DriverRoute, e: DriverEvent): DriverRoute {
  if (e.routeId !== route.id) return route;
  switch (e.type) {
    case 'start':
      return route.status === 'PLANNED' ? { ...route, status: 'STARTED', startedAt: e.occurredAt } : route;
    case 'finish':
      return route.status !== 'DONE' ? { ...route, status: 'DONE', finishedAt: e.occurredAt } : route;
    default: {
      const stops = route.stops.map((s) => {
        if (s.id !== e.stopId) return s;
        if (e.type === 'arrive') return s.status === 'PENDING' ? { ...s, status: 'ARRIVED' as const, arrivedAt: e.occurredAt } : s;
        if (s.status === 'DELIVERED' || s.status === 'FAILED') return s;
        return e.type === 'deliver'
          ? { ...s, status: 'DELIVERED' as const, completedAt: e.occurredAt, arrivedAt: s.arrivedAt ?? e.occurredAt, receivedBy: e.receivedBy ?? null }
          : { ...s, status: 'FAILED' as const, completedAt: e.occurredAt, arrivedAt: s.arrivedAt ?? e.occurredAt, failureReason: e.reason };
      });
      return { ...route, stops };
    }
  }
}

/**
 * Gör vägbeskrivningen lättläst: korta namnlösa bitar (påfarter, korsningar) slås
 * ihop med grannen, och samma gata flera gånger i rad blir ett steg.
 */
export function tidySteps(steps: DriverStop['legSteps']): DriverStop['legSteps'] {
  const out: DriverStop['legSteps'] = [];
  for (const step of steps) {
    const prev = out.at(-1);
    if (prev && (!step.name && step.meters < 80 || step.name === prev.name)) {
      prev.meters += step.meters;
      prev.seconds += step.seconds;
    } else if (prev && !prev.name && prev.meters < 80) {
      out[out.length - 1] = { name: step.name, meters: prev.meters + step.meters, seconds: prev.seconds + step.seconds };
    } else {
      out.push({ ...step });
    }
  }
  return out;
}

export const isOpen = (s: DriverStop) => s.status === 'PENDING' || s.status === 'ARRIVED';

export function metersBetween(a: [number, number], b: [number, number]) {
  const toRad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * toRad;
  const dLon = (b[0] - a[0]) * toRad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * toRad) * Math.cos(b[1] * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

export function pointAlong(coords: [number, number][], fraction: number) {
  if (coords.length < 2) return coords[0] ? { lon: coords[0][0], lat: coords[0][1], heading: 0 } : null;
  const lengths = coords.slice(1).map((c, i) => metersBetween(coords[i], c));
  let target = lengths.reduce((a, b) => a + b, 0) * Math.max(0, Math.min(1, fraction));
  for (let i = 0; i < lengths.length; i++) {
    if (target <= lengths[i] || i === lengths.length - 1) {
      const f = lengths[i] ? Math.min(1, target / lengths[i]) : 0;
      const [a, b] = [coords[i], coords[i + 1]];
      const heading = (Math.atan2((b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180), b[1] - a[1]) * 180) / Math.PI;
      return { lon: a[0] + (b[0] - a[0]) * f, lat: a[1] + (b[1] - a[1]) * f, heading: (heading + 360) % 360 };
    }
    target -= lengths[i];
  }
  return null;
}

