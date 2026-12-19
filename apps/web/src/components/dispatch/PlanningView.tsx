'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import type { LiveEvent } from '@slinga/db/events';
import { addDays, formatClock, formatDuration, formatWindow } from '@slinga/db/time';
import { publishToDrivers, requestOptimization } from '@/app/planering/actions';
import type { DispatchData, RouteDto, StopDto } from '@/lib/dispatch';
import { RouteMap, type MapStop, type MapVehicle } from '../map/RouteMap';
import { Chip, PLAN_LABEL, ROUTE_LABEL, STOP_LABEL, stopTone } from './labels';
import { Sparkline } from './Sparkline';

type Progress = { iteration: number; bestCost: number; unassigned: number; elapsedMs: number };

const DATE_FORMAT = new Intl.DateTimeFormat('sv-SE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

function formatDate(date: string) {
  const text = DATE_FORMAT.format(new Date(`${date}T12:00:00Z`));
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Lyssnar på serverns händelser och laddar om sidans data när något ändras. */
function useLiveUpdates(date: string, planId: string | null, onPosition: (e: Extract<LiveEvent, { type: 'position' }>) => void, onProgress: (p: Progress) => void) {
  const router = useRouter();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [connected, setConnected] = useState(false);
  const handlers = useRef({ onPosition, onProgress, planId });
  useEffect(() => {
    handlers.current = { onPosition, onProgress, planId };
  });

  useEffect(() => {
    const source = new EventSource('/api/live');
    const refreshSoon = () => {
      if (timer.current) return;
      timer.current = setTimeout(() => {
        timer.current = null;
        router.refresh();
      }, 500);
    };
    source.onopen = () => setConnected(true);
    source.onerror = () => setConnected(false);
    source.onmessage = (msg) => {
      const event = JSON.parse(msg.data) as LiveEvent;
      if (event.type === 'position') handlers.current.onPosition(event);
      else if (event.type === 'plan') {
        if (event.date !== date) return;
        if (event.progress && event.planId === handlers.current.planId) handlers.current.onProgress(event.progress);
        else refreshSoon();
      } else if (event.type === 'orders') {
        if (event.date === date) refreshSoon();
      } else refreshSoon();
    };
    return () => {
      source.close();
      if (timer.current) clearTimeout(timer.current);
    };
  }, [date, router]);
  return connected;
}

export function PlanningView({ data }: { data: DispatchData }) {
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [selectedStopId, setSelectedStopId] = useState<string | null>(null);
  const [positions, setPositions] = useState(() => new Map(data.positions.map((p) => [p.vehicleId, p])));
  const [progress, setProgress] = useState<Progress[]>([]);

  const onPosition = useCallback((e: Extract<LiveEvent, { type: 'position' }>) => {
    setPositions((prev) => new Map(prev).set(e.vehicleId, { vehicleId: e.vehicleId, lat: e.lat, lon: e.lon, heading: e.heading, at: e.at }));
  }, []);
  const onProgress = useCallback((p: Progress) => setProgress((prev) => [...prev, p]), []);
  const connected = useLiveUpdates(data.date, data.plan?.id ?? null, onPosition, onProgress);

  // Ny plan: börja om med framstegen.
  const planKey = `${data.plan?.id}:${data.plan?.status}`;
  const [lastPlanKey, setLastPlanKey] = useState(planKey);
  if (planKey !== lastPlanKey) {
    setLastPlanKey(planKey);
    if (data.plan?.status !== 'OPTIMIZING') setProgress([]);
  }

  const routes = data.routes;
  const selectedRoute = routes.find((r) => r.id === selectedRouteId) ?? null;
  const allStops = useMemo(() => routes.flatMap((r) => r.stops.map((s) => ({ stop: s, route: r }))), [routes]);
  const selectedStop = allStops.find((x) => x.stop.id === selectedStopId) ?? null;

  const mapRoutes = useMemo(() => routes.map((r) => ({ id: r.id, color: r.vehicle.color, geometry: r.geometry })), [routes]);
  const mapStops = useMemo<MapStop[]>(
    () => [
      ...allStops.map(({ stop, route }) => ({
        id: stop.id,
        routeId: route.id,
        lat: stop.lat,
        lon: stop.lon,
        color: route.vehicle.color,
        label: String(stop.sequence),
        state: stop.status.toLowerCase(),
      })),
      ...(data.plan?.unassigned ?? []).map((o) => ({
        id: `order:${o.id}`,
        routeId: null,
        lat: o.lat,
        lon: o.lon,
        color: '#1b1b18',
        label: '!',
        state: 'unassigned',
      })),
    ],
    [allStops, data.plan?.unassigned],
  );
  const mapVehicles = useMemo<MapVehicle[]>(
    () =>
      routes
        .filter((r) => r.status === 'STARTED')
        .flatMap((r) => {
          const p = positions.get(r.vehicle.id);
          return p ? [{ id: r.vehicle.id, color: r.vehicle.color, label: r.vehicle.name, lat: p.lat, lon: p.lon, heading: p.heading }] : [];
        }),
    [routes, positions],
  );

  function selectStop(id: string) {
    if (id.startsWith('order:')) return;
    const found = allStops.find((x) => x.stop.id === id);
    if (found) {
      setSelectedRouteId(found.route.id);
      setSelectedStopId(id);
    }
  }

  return (
    <div className="grid h-full grid-cols-1 lg:grid-cols-[400px_1fr]">
      <aside className="flex min-h-0 flex-col border-r border-line bg-panel" aria-label="Plan och rutter">
        <div className="flex items-center gap-2 border-b border-line px-4 py-3">
          <Link href={`/planering?datum=${addDays(data.date, -1)}`} className="btn-secondary h-8 px-2" aria-label="Föregående dag">
            ‹
          </Link>
          <h1 className="flex-1 text-center text-sm font-medium">{formatDate(data.date)}</h1>
          <Link href={`/planering?datum=${addDays(data.date, 1)}`} className="btn-secondary h-8 px-2" aria-label="Nästa dag">
            ›
          </Link>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <PlanCard data={data} progress={progress} />
          {routes.length > 0 && (
            <RouteList
              routes={routes}
              selectedRouteId={selectedRouteId}
              selectedStopId={selectedStopId}
              onSelectRoute={(id) => {
                setSelectedRouteId(id);
                setSelectedStopId(null);
              }}
              onSelectStop={selectStop}
            />
          )}
          {data.plan && data.plan.unassigned.length > 0 && (
            <section aria-labelledby="unassigned-title" className="border-t border-line px-4 py-3">
              <h2 id="unassigned-title" className="text-sm font-medium text-bad">
                Fick inte plats ({data.plan.unassigned.length})
              </h2>
              <p className="mt-0.5 text-xs text-muted">Tidsfönstret går inte att hinna, eller bilarna är fulla.</p>
              <ul className="mt-2 space-y-1.5 text-sm">
                {data.plan.unassigned.map((o) => (
                  <li key={o.id} className="flex justify-between gap-2">
                    <span className="truncate">
                      <span className="font-mono text-xs text-faint">#{o.number}</span> {o.address}
                    </span>
                    <span className="font-mono text-xs whitespace-nowrap text-muted">{formatWindow(o.windowStart, o.windowEnd)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        <p className="border-t border-line px-4 py-2 text-xs text-muted" aria-live="polite">
          <span className={`mr-1.5 inline-block size-2 rounded-full ${connected ? 'bg-good' : 'bg-faint'}`} aria-hidden />
          {connected ? 'Live' : 'Ansluter …'}
        </p>
      </aside>

      <div className="relative min-h-[420px]">
        <RouteMap
          className="absolute inset-0"
          label="Karta över dagens rutter"
          routes={mapRoutes}
          stops={mapStops}
          vehicles={mapVehicles}
          depot={data.depot}
          selectedRouteId={selectedRouteId}
          selectedStopId={selectedStopId}
          onSelectRoute={(id) => {
            setSelectedRouteId(id);
            setSelectedStopId(null);
          }}
          onSelectStop={selectStop}
          fitKey={`${data.date}:${data.plan?.id}`}
        />
        {selectedRoute && (
          <button type="button" className="btn-secondary absolute top-3 left-3 shadow-sm" onClick={() => (setSelectedRouteId(null), setSelectedStopId(null))}>
            Visa alla rutter
          </button>
        )}
        {selectedStop && <StopDetails stop={selectedStop.stop} route={selectedStop.route} onClose={() => setSelectedStopId(null)} />}
      </div>
    </div>
  );
}

function PlanCard({ data, progress }: { data: DispatchData; progress: Progress[] }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [limit, setLimit] = useState(10);
  const plan = data.plan;
  const busy = plan?.status === 'QUEUED' || plan?.status === 'OPTIMIZING';
  const anyStarted = data.routes.some((r) => r.status !== 'PLANNED') && plan?.status === 'PUBLISHED';
  const newOrders = data.orders.byStatus.NEW ?? 0;
  const drive = data.routes.reduce((n, r) => n + r.driveSeconds, 0);
  const km = data.routes.reduce((n, r) => n + r.meters, 0) / 1000;
  const last = progress.at(-1);

  const run = (fn: () => Promise<{ error?: string }>) =>
    start(async () => {
      setError(null);
      const res = await fn();
      if (res.error) setError(res.error);
    });

  return (
    <section aria-labelledby="plan-title" className="border-b border-line px-4 py-4">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="plan-title" className="text-sm font-medium">
          Körplan
        </h2>
        {plan && (
          <Chip tone={plan.status === 'PUBLISHED' ? 'good' : plan.status === 'FAILED' ? 'bad' : busy ? 'info' : 'warn'}>{PLAN_LABEL[plan.status]}</Chip>
        )}
      </div>

      <dl className="mt-3 grid grid-cols-4 gap-2 text-center">
        {[
          ['Order', String(data.orders.total)],
          ['Bilar', `${data.routes.length}/${data.vehicles.length}`],
          ['Körtid', drive ? formatDuration(drive) : '–'],
          ['Sträcka', km ? `${Math.round(km)} km` : '–'],
        ].map(([k, v]) => (
          <div key={k} className="rounded-[3px] bg-sunk px-1 py-2">
            <dt className="text-[11px] text-muted">{k}</dt>
            <dd className="mt-0.5 font-mono text-[13px] whitespace-nowrap tabular">{v}</dd>
          </div>
        ))}
      </dl>

      {busy && (
        <div className="mt-4" aria-live="polite">
          <div className="flex justify-between text-xs text-muted">
            <span>{plan.status === 'QUEUED' ? 'Väntar på en ledig worker …' : `Söker bättre rutter, ${last?.iteration.toLocaleString('sv-SE') ?? 0} försök`}</span>
            <span className="font-mono tabular">{last ? `${Math.round(last.elapsedMs / 1000)} / ${plan.timeLimit} s` : ''}</span>
          </div>
          <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-sunk">
            <div className="h-full bg-info transition-[width] duration-300" style={{ width: `${Math.min(100, ((last?.elapsedMs ?? 0) / (plan.timeLimit * 1000)) * 100)}%` }} />
          </div>
          {progress.length > 2 && <Sparkline values={progress.map((p) => p.bestCost)} className="mt-3 h-10 w-full" label="Bästa lösningens kostnad under sökningen" />}
        </div>
      )}

      {plan?.status === 'READY' && (
        <div className="mt-4 rounded-[3px] border border-line p-3 text-sm">
          <p>
            Optimeringen prövade <span className="font-mono tabular">{plan.stats?.iterations.toLocaleString('sv-SE')}</span> varianter
            {plan.unassigned.length ? `. ${plan.unassigned.length} order fick inte plats.` : ' och fick in alla order.'}
          </p>
          {plan.stats && plan.stats.history.length > 2 && (
            <Sparkline values={plan.stats.history.map((h) => h.cost)} className="mt-2 h-10 w-full" label="Kostnaden sjönk under sökningen" />
          )}
          {data.hasPublished && <p className="mt-2 text-xs text-warn">Publiceringen ersätter planen förarna har nu.</p>}
        </div>
      )}
      {plan?.status === 'FAILED' && <p className="mt-3 text-sm text-bad">{plan.error}</p>}
      {plan?.status === 'PUBLISHED' && newOrders > 0 && !anyStarted && (
        <p className="mt-3 text-sm text-warn">{newOrders} nya order ingår inte i planen. Optimera igen för att få med dem.</p>
      )}
      {!plan && data.orders.total > 0 && <p className="mt-3 text-sm text-muted">Ingen plan ännu för dagen.</p>}
      {data.orders.total === 0 && (
        <p className="mt-3 text-sm text-muted">
          Inga order för dagen. <Link href={`/order?datum=${data.date}`} className="text-info underline">Lägg till order</Link>
        </p>
      )}

      {!anyStarted && data.orders.total > 0 && (
        <div className="mt-4 flex flex-wrap items-end gap-2">
          <div>
            <label htmlFor="time-limit" className="label">
              Söktid
            </label>
            <select id="time-limit" className="input w-24" value={limit} onChange={(e) => setLimit(Number(e.target.value))} disabled={busy}>
              {[5, 10, 30, 60].map((s) => (
                <option key={s} value={s}>
                  {s} s
                </option>
              ))}
            </select>
          </div>
          <button type="button" className={plan?.status === 'READY' ? 'btn-secondary' : 'btn-primary'} disabled={pending || busy} onClick={() => run(() => requestOptimization(data.date, limit))}>
            {plan ? 'Optimera igen' : 'Optimera'}
          </button>
          {plan?.status === 'READY' && (
            <button type="button" className="btn-primary" disabled={pending} onClick={() => run(() => publishToDrivers(plan.id))}>
              Publicera till förarna
            </button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-bad">
          {error}
        </p>
      )}
    </section>
  );
}

function RouteList({
  routes,
  selectedRouteId,
  selectedStopId,
  onSelectRoute,
  onSelectStop,
}: {
  routes: RouteDto[];
  selectedRouteId: string | null;
  selectedStopId: string | null;
  onSelectRoute: (id: string | null) => void;
  onSelectStop: (id: string) => void;
}) {
  return (
    <section aria-labelledby="routes-title">
      <h2 id="routes-title" className="px-4 pt-3 pb-1 text-sm font-medium">
        Rutter
      </h2>
      <ul>
        {routes.map((r) => {
          const done = r.stops.filter((s) => s.status === 'DELIVERED' || s.status === 'FAILED').length;
          const lateCount = r.stops.filter((s) => s.late).length;
          const open = r.id === selectedRouteId;
          return (
            <li key={r.id} className={`border-t border-line ${open ? 'bg-[#fafaf8]' : ''}`}>
              <button
                type="button"
                className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-[#fafaf8]"
                aria-expanded={open}
                onClick={() => onSelectRoute(open ? null : r.id)}
              >
                <span className="mt-1 h-8 w-1 shrink-0 rounded-full" style={{ background: r.vehicle.color }} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-sm font-medium">
                      {r.vehicle.name} <span className="font-normal text-muted">· {r.driver ?? 'Ingen förare'}</span>
                    </span>
                    <span className="flex shrink-0 gap-1">
                      {r.status === 'STARTED' && Math.abs(r.delayMinutes) >= 5 && (
                        <Chip tone={r.delayMinutes > 0 ? 'warn' : 'info'}>{r.delayMinutes > 0 ? `+${r.delayMinutes}` : r.delayMinutes} min</Chip>
                      )}
                      <Chip tone={r.status === 'DONE' ? 'good' : r.status === 'STARTED' ? 'info' : 'neutral'}>{ROUTE_LABEL[r.status]}</Chip>
                    </span>
                  </span>
                  <span className="mt-1 block font-mono text-xs text-muted tabular">
                    {done}/{r.stops.length} stopp · {r.load}/{r.vehicle.capacity} kolli · {formatClock(r.departure)}–{formatClock(r.returnAt)}
                  </span>
                  <span className="mt-1.5 flex h-1 overflow-hidden rounded-full bg-sunk" aria-hidden>
                    <span style={{ width: `${(done / Math.max(1, r.stops.length)) * 100}%`, background: r.vehicle.color }} />
                  </span>
                  {lateCount > 0 && <span className="mt-1 block text-xs text-warn">{lateCount} {lateCount === 1 ? 'leverans' : 'leveranser'} utanför tidsfönstret</span>}
                </span>
              </button>
              {open && <StopList route={r} selectedStopId={selectedStopId} onSelectStop={onSelectStop} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function StopList({ route, selectedStopId, onSelectStop }: { route: RouteDto; selectedStopId: string | null; onSelectStop: (id: string) => void }) {
  return (
    <ol className="pb-2" aria-label={`Stopp för ${route.vehicle.name}`}>
      {route.stops.map((s) => {
        const finished = s.status === 'DELIVERED' || s.status === 'FAILED';
        const time = finished ? s.completedAt! : s.eta;
        return (
          <li key={s.id}>
            <button
              type="button"
              onClick={() => onSelectStop(s.id)}
              aria-current={s.id === selectedStopId ? 'true' : undefined}
              className="grid w-full grid-cols-[1.75rem_3rem_1fr_auto] items-baseline gap-x-2 px-4 py-1.5 text-left text-sm hover:bg-sunk aria-[current=true]:bg-sunk"
            >
              <span className="font-mono text-xs text-faint tabular">{s.sequence}</span>
              <span className={`font-mono text-xs tabular ${finished ? 'text-muted' : ''}`}>{formatClock(time)}</span>
              <span className={`truncate ${finished ? 'text-muted' : ''}`}>{s.address.split(',')[0]}</span>
              <Chip tone={stopTone(s.status, s.late)}>{s.late && !finished ? 'Sen' : STOP_LABEL[s.status]}</Chip>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function StopDetails({ stop, route, onClose }: { stop: StopDto; route: RouteDto; onClose: () => void }) {
  const finished = stop.status === 'DELIVERED' || stop.status === 'FAILED';
  return (
    <section aria-labelledby="stop-title" className="panel absolute right-3 bottom-8 w-80 max-w-[calc(100%-1.5rem)] p-4 shadow-md">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-mono text-xs text-faint">
            #{stop.orderNumber} · {route.vehicle.name}, stopp {stop.sequence}
          </p>
          <h2 id="stop-title" className="mt-0.5 font-medium">
            {stop.customer}
          </h2>
          <p className="text-sm text-muted">{stop.address}</p>
        </div>
        <button type="button" onClick={onClose} className="btn-secondary h-7 px-2" aria-label="Stäng">
          ✕
        </button>
      </div>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted">Tidsfönster</dt>
        <dd className="font-mono tabular">{formatWindow(stop.windowStart, stop.windowEnd)}</dd>
        <dt className="text-muted">Planerad</dt>
        <dd className="font-mono tabular">{formatClock(stop.plannedArrival)}</dd>
        {!finished && (
          <>
            <dt className="text-muted">Beräknad</dt>
            <dd className={`font-mono tabular ${stop.late ? 'text-warn' : ''}`}>{formatClock(stop.eta)}</dd>
          </>
        )}
        {finished && (
          <>
            <dt className="text-muted">{stop.status === 'DELIVERED' ? 'Levererad' : 'Försök'}</dt>
            <dd className="font-mono tabular">{formatClock(stop.completedAt!)}</dd>
          </>
        )}
        <dt className="text-muted">Kolli</dt>
        <dd className="font-mono tabular">{stop.parcels}</dd>
        {stop.receivedBy && (
          <>
            <dt className="text-muted">Mottagen av</dt>
            <dd>{stop.receivedBy}</dd>
          </>
        )}
        {stop.failureReason && (
          <>
            <dt className="text-muted">Orsak</dt>
            <dd className="text-bad">{stop.failureReason}</dd>
          </>
        )}
      </dl>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <a href={`/spara/${stop.trackingToken}`} target="_blank" rel="noreferrer" className="text-info underline">
          Kundens spårningssida
        </a>
        {stop.hasPhoto && (
          <a href={`/api/foto/${stop.id}`} target="_blank" rel="noreferrer" className="text-info underline">
            Leveransfoto
          </a>
        )}
      </div>
    </section>
  );
}
