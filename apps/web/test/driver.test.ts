import { describe, expect, it } from 'vitest';
import type { DriverRoute, DriverStop } from '../src/lib/driver';
import { applyLocal, pointAlong, tidySteps } from '../src/components/driver/logic';
import type { DriverEvent } from '../src/components/driver/outbox';

function stop(id: string, sequence: number): DriverStop {
  return {
    id, sequence, orderNumber: sequence, customer: 'Test Testsson', phone: null, address: 'Testgatan 1, Göteborg',
    lat: 57.7, lon: 11.97, parcels: 1, note: null,
    windowStart: '2026-12-19T07:00:00.000Z', windowEnd: '2026-12-19T16:00:00.000Z', eta: '2026-12-19T08:00:00.000Z',
    status: 'PENDING', arrivedAt: null, completedAt: null, receivedBy: null, failureReason: null,
    legSeconds: 300, legMeters: 2000, legGeometry: [], legSteps: [],
  };
}

function route(): DriverRoute {
  return {
    id: 'r1', date: '2026-12-19', status: 'PLANNED', startedAt: null, finishedAt: null,
    departure: '2026-12-19T07:00:00.000Z', returnAt: '2026-12-19T12:00:00.000Z', meters: 10000, driveSeconds: 1800,
    vehicle: { name: 'Bil 1', registration: 'SLG 101', color: '#000', capacity: 70 },
    depot: { name: 'Depå', address: 'Depågatan 1', lat: 57.7, lon: 11.9 },
    returnGeometry: [], stops: [stop('s1', 1), stop('s2', 2)],
  };
}

const at = '2026-12-19T08:05:00.000Z';
const ev = (e: Omit<DriverEvent, 'id' | 'routeId' | 'occurredAt'> & Partial<DriverEvent>) =>
  ({ id: Math.random().toString(36), routeId: 'r1', occurredAt: at, ...e }) as DriverEvent;

describe('förarappens lokala händelser', () => {
  it('följer samma ordning som servern', () => {
    let r = route();
    r = applyLocal(r, ev({ type: 'start' }));
    expect(r.status).toBe('STARTED');
    r = applyLocal(r, ev({ type: 'arrive', stopId: 's1' }));
    expect(r.stops[0].status).toBe('ARRIVED');
    r = applyLocal(r, ev({ type: 'deliver', stopId: 's1', receivedBy: 'Maja' }));
    expect(r.stops[0]).toMatchObject({ status: 'DELIVERED', receivedBy: 'Maja', completedAt: at, arrivedAt: at });
    r = applyLocal(r, ev({ type: 'fail', stopId: 's2', reason: 'Ingen hemma' }));
    expect(r.stops[1]).toMatchObject({ status: 'FAILED', failureReason: 'Ingen hemma' });
    r = applyLocal(r, ev({ type: 'finish' }));
    expect(r.status).toBe('DONE');
  });

  it('ignorerar upprepningar och händelser för andra rutter', () => {
    let r = applyLocal(route(), ev({ type: 'deliver', stopId: 's1' }));
    const once = r;
    r = applyLocal(r, ev({ type: 'fail', stopId: 's1', reason: 'x' }));
    r = applyLocal(r, ev({ type: 'arrive', stopId: 's1' }));
    expect(r.stops[0]).toEqual(once.stops[0]);
    expect(applyLocal(r, ev({ type: 'start', routeId: 'annan' }))).toBe(r);
  });
});

describe('vägbeskrivning', () => {
  it('slår ihop korta namnlösa bitar och samma gata i rad', () => {
    const steps = tidySteps([
      { name: 'Järnmalmsgatan', meters: 100, seconds: 10 },
      { name: '', meters: 10, seconds: 1 },
      { name: 'Ringögatan', meters: 400, seconds: 30 },
      { name: 'Ringögatan', meters: 60, seconds: 5 },
      { name: '', meters: 500, seconds: 40 },
    ]);
    expect(steps).toEqual([
      { name: 'Järnmalmsgatan', meters: 110, seconds: 11 },
      { name: 'Ringögatan', meters: 460, seconds: 35 },
      { name: '', meters: 500, seconds: 40 },
    ]);
  });

  it('en kort namnlös början läggs på nästa gata', () => {
    expect(tidySteps([{ name: '', meters: 20, seconds: 2 }, { name: 'Avenyn', meters: 300, seconds: 30 }])).toEqual([{ name: 'Avenyn', meters: 320, seconds: 32 }]);
  });
});

describe('punkt längs linje', () => {
  const line: [number, number][] = [[11.9, 57.7], [11.9, 57.71], [11.92, 57.71]];
  it('hittar början, slutet och mitten', () => {
    expect(pointAlong(line, 0)).toMatchObject({ lon: 11.9, lat: 57.7 });
    const end = pointAlong(line, 1)!;
    expect(end.lon).toBeCloseTo(11.92, 6);
    expect(end.lat).toBeCloseTo(57.71, 6);
    expect(pointAlong(line, 0.2)!.heading).toBeCloseTo(0, 0);
    expect(pointAlong(line, 0.9)!.heading).toBeCloseTo(90, 0);
  });
});
