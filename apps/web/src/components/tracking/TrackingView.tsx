'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatClock, formatWindow } from '@slinga/db/time';
import type { TrackingData } from '@/lib/tracking';
import { RouteMap, type MapVehicle } from '../map/RouteMap';

const DAY = new Intl.DateTimeFormat('sv-SE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

function dayLabel(date: string, today: string) {
  if (date === today) return 'idag';
  const d = new Date(`${date}T12:00:00Z`);
  const t = new Date(`${today}T12:00:00Z`);
  if (d.getTime() - t.getTime() === 86_400_000) return 'i morgon';
  return DAY.format(d);
}

const STEPS = ['Mottagen', 'Planerad', 'På väg', 'Levererad'] as const;

function stepIndex(status: TrackingData['status']) {
  switch (status) {
    case 'NEW':
      return 0;
    case 'PLANNED':
      return 1;
    case 'OUT_FOR_DELIVERY':
      return 2;
    case 'DELIVERED':
      return 3;
    default:
      return -1;
  }
}

export function TrackingView({ data }: { data: TrackingData }) {
  const router = useRouter();
  const [vehicle, setVehicle] = useState<MapVehicle | null>(data.vehicle && { ...data.vehicle, label: data.vehicle.name });
  const [lastData, setLastData] = useState(data);
  if (lastData !== data) {
    setLastData(data);
    setVehicle(data.vehicle && { ...data.vehicle, label: data.vehicle.name });
  }
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const open = data.status === 'PLANNED' || data.status === 'OUT_FOR_DELIVERY' || data.status === 'NEW';

  useEffect(() => {
    if (!open) return;
    const source = new EventSource(`/api/spara/${data.token}/live`);
    source.onmessage = (msg) => {
      const event = JSON.parse(msg.data) as { type: 'position'; lat: number; lon: number; heading: number | null } | { type: 'refresh' };
      if (event.type === 'position') {
        setVehicle((v) => (v ? { ...v, lat: event.lat, lon: event.lon, heading: event.heading } : v));
        // Bilen dök upp först nu (kunden blev en av de närmaste): hämta hela läget.
        if (!data.vehicle) router.refresh();
      } else if (!refreshTimer.current) {
        refreshTimer.current = setTimeout(() => {
          refreshTimer.current = null;
          router.refresh();
        }, 800);
      }
    };
    return () => {
      source.close();
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    };
  }, [open, data.token, data.vehicle, router]);

  const day = dayLabel(data.date, data.today);
  const step = stepIndex(data.status);

  const headline = useMemo(() => {
    switch (data.status) {
      case 'DELIVERED':
        return `Levererat ${data.completedAt ? `kl ${formatClock(data.completedAt)}` : ''}`;
      case 'FAILED':
        return 'Vi kom inte fram';
      case 'CANCELLED':
        return 'Leveransen är avbokad';
      default:
        if (data.expected) return `Kommer ${day} ${formatClock(data.expected.from)}–${formatClock(data.expected.to)}`;
        return `Kommer ${day} ${formatWindow(data.windowStart, data.windowEnd)}`;
    }
  }, [data, day]);

  const mapStops = useMemo(
    () => [{ id: 'dest', routeId: data.approach ? 'approach' : null, lat: data.lat, lon: data.lon, color: '#1b1b18', label: '', state: 'unassigned' }],
    [data.lat, data.lon, data.approach],
  );
  const mapRoutes = useMemo(() => (data.approach ? [{ id: 'approach', color: vehicle?.color ?? '#1b1b18', geometry: data.approach }] : []), [data.approach, vehicle?.color]);
  const vehicles = useMemo(() => (vehicle ? [vehicle] : []), [vehicle]);

  return (
    <main className="mx-auto min-h-dvh max-w-xl px-4 py-6 sm:py-10">
      <p className="font-mono text-sm font-medium tracking-tight">slinga</p>

      <section aria-labelledby="headline" className="mt-6">
        <p className="text-sm text-muted">
          Hej {data.firstName}, här är din leverans · order {data.orderNumber}
        </p>
        <h1 id="headline" className="mt-1 text-3xl leading-tight font-semibold tracking-tight" aria-live="polite">
          {headline}
        </h1>
        {open && data.stopsBefore !== null && (
          <p className="mt-2 text-base">
            {data.stopsBefore === 0 ? 'Du är nästa stopp. Bilen är på väg till dig nu.' : `${data.stopsBefore} stopp före dig.`}
          </p>
        )}
        {open && !data.expected && <p className="mt-2 text-sm text-muted">Du får en exaktare tid när dagens körplan är klar.</p>}
        {data.status === 'FAILED' && (
          <p className="mt-2 text-base">
            Föraren kunde inte lämna paketet ({data.failureReason?.toLowerCase() ?? 'okänd orsak'}). Vi hör av oss om en ny leveranstid.
          </p>
        )}
        {data.status === 'DELIVERED' && (
          <p className="mt-2 text-base">
            {data.receivedBy ? `Mottaget av ${data.receivedBy}.` : 'Paketet lämnades vid dörren.'}{' '}
            {data.hasPhoto && (
              <a href={`/spara/${data.token}/foto`} target="_blank" rel="noreferrer" className="text-info underline underline-offset-2">
                Se foto från leveransen
              </a>
            )}
          </p>
        )}
      </section>

      {step >= 0 && (
        <ol className="mt-8 grid grid-cols-4 gap-1.5" aria-label="Leveransens steg">
          {STEPS.map((label, i) => (
            <li key={label} aria-current={i === step ? 'step' : undefined}>
              <span className={`block h-1 rounded-full ${i <= step ? 'bg-ink' : 'bg-line'}`} aria-hidden />
              <span className={`mt-1.5 block text-xs ${i === step ? 'font-medium text-ink' : i < step ? 'text-muted' : 'text-faint'}`}>
                {label}
                {i < step && <span className="sr-only"> (klart)</span>}
              </span>
            </li>
          ))}
        </ol>
      )}

      {(vehicle || data.status === 'OUT_FOR_DELIVERY' || data.status === 'PLANNED') && data.status !== 'DELIVERED' && (
        <div className="mt-8">
          <RouteMap
            className="panel h-72 overflow-hidden sm:h-80"
            label={vehicle ? 'Karta med bilen och din adress' : 'Karta med din adress'}
            routes={mapRoutes}
            stops={mapStops}
            vehicles={vehicles}
            fitKey={vehicle ? `vehicle:${data.stopsBefore}` : 'dest'}
            fitVehicles
          />
          {!vehicle && <p className="mt-2 text-sm text-muted">Bilen visas på kartan när den har några få stopp kvar till dig.</p>}
        </div>
      )}

      <dl className="mt-8 divide-y divide-line border-y border-line text-sm">
        <div className="flex justify-between gap-4 py-2.5">
          <dt className="text-muted">Adress</dt>
          <dd className="text-right">{data.address}</dd>
        </div>
        <div className="flex justify-between gap-4 py-2.5">
          <dt className="text-muted">Ditt tidsfönster</dt>
          <dd className="font-mono tabular">
            {day}, {formatWindow(data.windowStart, data.windowEnd)}
          </dd>
        </div>
        <div className="flex justify-between gap-4 py-2.5">
          <dt className="text-muted">Antal kolli</dt>
          <dd className="font-mono tabular">{data.parcels}</dd>
        </div>
      </dl>

      <p className="mt-8 text-xs text-faint">Sidan uppdateras av sig själv. Länken är personlig, så dela den bara med den som ska ta emot paketet.</p>
    </main>
  );
}
