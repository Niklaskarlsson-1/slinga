'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatClock, formatWindow } from '@slinga/db/time';
import { logout } from '@/app/actions';
import type { DriverData, DriverRoute, DriverStop } from '@/lib/driver';
import { RouteMap } from '../map/RouteMap';
import { applyLocal, isOpen, pointAlong, tidySteps } from './logic';
import { compressPhoto, enqueue, flush, listOutbox, type DriverEvent, type OutboxItem } from './outbox';

const FAIL_REASONS = ['Ingen hemma', 'Kom inte in (portkod, grind)', 'Fel eller ofullständig adress', 'Kunden tog inte emot', 'Skadat gods'];


function newId() {
  return typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** Appens klocka. I demoläget går den i den simulerade takten. */
function useClock(clock: DriverData['clock']) {
  // Serverns tid och när den lästes in lokalt; uppdateras när sidan får ny data.
  const base = useRef({ server: new Date(clock.now).getTime(), local: 0, speed: clock.speed });
  useEffect(() => {
    base.current = { server: new Date(clock.now).getTime(), local: Date.now(), speed: clock.speed };
  }, [clock.now, clock.speed]);
  const read = useCallback(() => {
    const b = base.current;
    return new Date(b.server + (b.local ? (Date.now() - b.local) * b.speed : 0));
  }, []);
  const [now, setNow] = useState(() => new Date(clock.now));
  useEffect(() => {
    const id = setInterval(() => setNow(read()), 1000);
    return () => clearInterval(id);
  }, [read]);
  return { now, read };
}

/**
 * Skickar bilens position. Med riktig GPS i drift; i demoläget räknas positionen ut
 * längs rutten, eftersom telefonen inte är där bilen kör.
 */
function usePositionReporting(route: DriverRoute | null, simulated: boolean, read: () => Date) {
  const routeRef = useRef(route);
  useEffect(() => {
    routeRef.current = route;
  });
  const active = route?.status === 'STARTED';
  const routeId = route?.id;

  useEffect(() => {
    if (!active || !routeId) return;
    const send = (p: { lat: number; lon: number; heading: number | null; speed: number | null }) => {
      if (!navigator.onLine) return;
      void fetch('/api/forare/position', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ routeId, ...p }),
        keepalive: true,
      }).catch(() => undefined);
    };

    if (simulated) {
      const tick = () => {
        const r = routeRef.current;
        if (!r || r.status !== 'STARTED') return;
        const now = read().getTime();
        const index = r.stops.findIndex(isOpen);
        const prev = index > 0 ? r.stops[index - 1] : index === -1 ? r.stops.at(-1) : null;
        const leftAt = new Date(prev?.completedAt ?? r.startedAt ?? now).getTime();
        if (index === -1) {
          // Tillbaka till depån; ungefär en kvart.
          const p = pointAlong(r.returnGeometry, Math.min(0.97, (now - leftAt) / (15 * 60_000)));
          if (p) send({ ...p, speed: 40 });
          return;
        }
        const stop = r.stops[index];
        if (stop.status === 'ARRIVED') return send({ lat: stop.lat, lon: stop.lon, heading: null, speed: 0 });
        const fraction = Math.min(0.97, (now - leftAt) / Math.max(60_000, stop.legSeconds * 1000));
        const p = pointAlong(stop.legGeometry, fraction);
        if (p) send({ ...p, speed: fraction >= 0.97 ? 0 : Math.round((stop.legMeters / Math.max(1, stop.legSeconds)) * 3.6) });
      };
      tick();
      const id = setInterval(tick, 3000);
      return () => clearInterval(id);
    }

    if (!('geolocation' in navigator)) return;
    let last = 0;
    const watch = navigator.geolocation.watchPosition(
      (pos) => {
        if (Date.now() - last < 10_000) return;
        last = Date.now();
        send({
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          heading: pos.coords.heading ?? null,
          speed: pos.coords.speed == null ? null : Math.round(pos.coords.speed * 3.6),
        });
      },
      () => undefined,
      { enableHighAccuracy: true, maximumAge: 5000 },
    );
    return () => navigator.geolocation.clearWatch(watch);
  }, [active, routeId, simulated, read]);
}

export function DriverApp({ data }: { data: DriverData }) {
  const router = useRouter();
  const { now, read } = useClock(data.clock);
  const [pending, setPending] = useState<OutboxItem[]>([]);
  // Skickade men ännu inte inlästa från servern; annars hoppar vyn tillbaka en stund.
  const [sent, setSent] = useState<{ key: string; events: DriverEvent[] }>({ key: data.clock.now, events: [] });
  const [online, setOnline] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  const route = useMemo(() => {
    if (!data.route) return null;
    const sentEvents = sent.key === data.clock.now ? sent.events : [];
    return [...sentEvents, ...pending.map((p) => p.event)].reduce(applyLocal, data.route);
  }, [data.route, data.clock.now, sent, pending]);

  const sync = useCallback(async () => {
    const before = await listOutbox();
    const res = await flush();
    const after = await listOutbox();
    setPending(after);
    setOnline(!res.offline && navigator.onLine);
    if (res.rejected.length) setNotice(`${res.rejected.length} händelse(r) avvisades: ${res.rejected[0].error}`);
    if (res.sent > 0) {
      const done = before.filter((b) => !after.some((a) => a.id === b.id)).map((b) => b.event);
      setSent((s) => ({ key: data.clock.now, events: [...(s.key === data.clock.now ? s.events : []), ...done] }));
      router.refresh();
    }
  }, [router, data.clock.now]);

  useEffect(() => {
    // Första sändningen direkt efter att sidan visats.
    const first = setTimeout(() => void sync(), 0);
    const onOnline = () => void sync();
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    // Försök igen med jämna mellanrum, och hämta nya beräknade tider.
    const id = setInterval(() => {
      void sync().then(() => navigator.onLine && router.refresh());
    }, 30_000);
    if ('serviceWorker' in navigator) {
      if (process.env.NODE_ENV === 'production') {
        void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
      } else {
        // I utvecklingsläget byter filerna inte namn, så en cache skulle visa gammal kod.
        void navigator.serviceWorker.getRegistrations().then((regs) => regs.forEach((r) => void r.unregister()));
      }
    }
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      clearInterval(id);
      clearTimeout(first);
    };
  }, [sync, router]);

  usePositionReporting(route, data.clock.simulated, read);

  const record = useCallback(
    async (event: EventInput, photo?: Blob) => {
      if (!route) return;
      const full = { ...event, id: newId(), routeId: route.id, occurredAt: read().toISOString() } as DriverEvent;
      await enqueue(full, photo);
      setPending(await listOutbox());
      void sync();
    },
    [route, read, sync],
  );

  const done = route ? route.stops.filter((s) => !isOpen(s)).length : 0;

  return (
    <div className="mx-auto flex min-h-dvh max-w-lg flex-col bg-bg pb-[env(safe-area-inset-bottom)]">
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-line bg-panel px-4 py-2.5">
        {route && <span className="h-7 w-1.5 rounded-full" style={{ background: route.vehicle.color }} aria-hidden />}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{route ? `${route.vehicle.name} · ${route.vehicle.registration}` : data.driverName}</p>
          <p className="font-mono text-xs text-muted tabular">
            <time suppressHydrationWarning>{formatClock(now)}</time>
            {data.clock.simulated && ` · demo ${data.clock.speed}×`}
            {route && ` · ${done}/${route.stops.length} klara`}
          </p>
        </div>
        <SyncBadge online={online} pending={pending.length} onRetry={() => void sync()} />
        <form action={logout}>
          <button type="submit" className="text-xs text-muted underline underline-offset-2">
            Logga ut
          </button>
        </form>
      </header>

      {notice && (
        <div role="alert" className="flex items-start gap-2 border-b border-warn/30 bg-warn-bg px-4 py-2 text-sm text-warn">
          <span className="flex-1">{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="underline">
            OK
          </button>
        </div>
      )}

      <main className="flex-1 px-4 py-4">
        {!route && <NoRoute name={data.driverName} />}
        {route?.status === 'PLANNED' && <StartCard route={route} onStart={() => record({ type: 'start' })} />}
        {route?.status === 'STARTED' && <ActiveRoute route={route} now={now} record={record} />}
        {route?.status === 'DONE' && <DoneCard route={route} />}
        {route && route.status !== 'PLANNED' && <StopLists route={route} />}
      </main>
    </div>
  );
}

function SyncBadge({ online, pending, onRetry }: { online: boolean; pending: number; onRetry: () => void }) {
  if (online && pending === 0) {
    return (
      <span className="flex items-center gap-1.5 text-xs text-muted" role="status">
        <span className="size-2 rounded-full bg-good" aria-hidden /> Synkad
      </span>
    );
  }
  return (
    <button type="button" onClick={onRetry} className="flex items-center gap-1.5 rounded-[3px] bg-warn-bg px-2 py-1 text-xs font-medium text-warn" role="status">
      <span className="size-2 rounded-full bg-warn" aria-hidden />
      {online ? 'Skickar' : 'Offline'}
      {pending > 0 && ` · ${pending} i kö`}
    </button>
  );
}

function NoRoute({ name }: { name: string }) {
  return (
    <div className="panel p-5">
      <h1 className="text-lg font-semibold">Hej {name.split(' ')[0]}</h1>
      <p className="mt-1 text-sm text-muted">Du har ingen körning idag ännu. Listan visas här när trafikledaren har publicerat dagens plan.</p>
    </div>
  );
}

function StartCard({ route, onStart }: { route: DriverRoute; onStart: () => void }) {
  const parcels = route.stops.reduce((n, s) => n + s.parcels, 0);
  const first = route.stops[0];
  return (
    <section aria-labelledby="start-title" className="space-y-4">
      <div className="panel p-5">
        <h1 id="start-title" className="text-lg font-semibold">
          Dagens körning
        </h1>
        <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
          {[
            ['Stopp', String(route.stops.length)],
            ['Kolli', `${parcels}/${route.vehicle.capacity}`],
            ['Sträcka', `${Math.round(route.meters / 1000)} km`],
          ].map(([k, v]) => (
            <div key={k} className="rounded-[3px] bg-sunk py-2.5">
              <dt className="text-xs text-muted">{k}</dt>
              <dd className="mt-0.5 font-mono text-base tabular">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-sm">
          Avgång från <strong className="font-medium">{route.depot.name}</strong> kl <span className="font-mono tabular">{formatClock(route.departure)}</span>, tillbaka ca{' '}
          <span className="font-mono tabular">{formatClock(route.returnAt)}</span>.
        </p>
        {first && (
          <p className="mt-1 text-sm text-muted">
            Första stopp: {first.address.split(',')[0]}, {formatWindow(first.windowStart, first.windowEnd)}.
          </p>
        )}
        <p className="mt-3 text-sm text-muted">Lasta i omvänd ordning: sista stoppet längst in.</p>
      </div>
      <button type="button" className="btn-primary h-14 w-full text-base" onClick={onStart}>
        Starta rutten
      </button>
      <ol className="panel divide-y divide-line" aria-label="Stopp i ordning">
        {route.stops.map((s) => (
          <li key={s.id} className="flex items-baseline gap-3 px-4 py-2.5 text-sm">
            <span className="w-5 font-mono text-xs text-faint tabular">{s.sequence}</span>
            <span className="min-w-0 flex-1 truncate">{s.address.split(',')[0]}</span>
            <span className="font-mono text-xs text-muted tabular">{formatClock(s.eta)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Omit som behåller varianterna i en union, så att t.ex. stopId finns kvar för stopphändelser. */
type EventInput = DriverEvent extends infer E ? (E extends DriverEvent ? Omit<E, 'id' | 'occurredAt' | 'routeId'> : never) : never;
type RecordEvent = (event: EventInput, photo?: Blob) => Promise<void>;

function ActiveRoute({ route, now, record }: { route: DriverRoute; now: Date; record: RecordEvent }) {
  const index = route.stops.findIndex(isOpen);
  const stop = index >= 0 ? route.stops[index] : null;
  const [dialog, setDialog] = useState<'deliver' | 'fail' | null>(null);
  const [showMap, setShowMap] = useState(false);

  if (!stop) {
    return (
      <section aria-labelledby="return-title" className="panel p-5">
        <h1 id="return-title" className="text-lg font-semibold">
          Alla stopp klara
        </h1>
        <p className="mt-1 text-sm text-muted">
          Kör tillbaka till {route.depot.name}, {route.depot.address.split(',')[0]}. Avsluta rutten när bilen är tillbaka och lossad.
        </p>
        <button type="button" className="btn-primary mt-4 h-14 w-full text-base" onClick={() => void record({ type: 'finish' })}>
          Avsluta rutten
        </button>
      </section>
    );
  }

  const late = new Date(stop.eta) > new Date(stop.windowEnd);
  const arrived = stop.status === 'ARRIVED';
  const minutesLeft = Math.round((new Date(stop.windowEnd).getTime() - now.getTime()) / 60_000);

  return (
    <section aria-labelledby="current-title">
      <div className="panel overflow-hidden">
        <div className="border-b border-line px-4 py-3">
          <p className="font-mono text-xs text-muted">
            Stopp {stop.sequence} av {route.stops.length} · order {stop.orderNumber}
          </p>
          <h1 id="current-title" className="mt-1 text-xl leading-tight font-semibold">
            {stop.address.split(',')[0]}
          </h1>
          <p className="text-sm text-muted">{stop.address.split(',').slice(1).join(',').trim()}</p>
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 px-4 py-3 text-sm">
          <div>
            <dt className="text-xs text-muted">Kund</dt>
            <dd>{stop.customer}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Kolli</dt>
            <dd className="font-mono tabular">{stop.parcels}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Tidsfönster</dt>
            <dd className="font-mono tabular">{formatWindow(stop.windowStart, stop.windowEnd)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">{arrived ? 'Framme' : 'Beräknad ankomst'}</dt>
            <dd className={`font-mono tabular ${late ? 'text-warn' : ''}`}>
              {formatClock(arrived ? stop.arrivedAt! : stop.eta)}
              {late && !arrived && ' · sen'}
            </dd>
          </div>
        </dl>
        {stop.note && (
          <p className="mx-4 mb-3 rounded-[3px] bg-info-bg px-3 py-2 text-sm text-info">
            <span className="font-medium">Meddelande:</span> {stop.note}
          </p>
        )}
        {minutesLeft < 30 && minutesLeft >= 0 && <p className="mx-4 mb-3 text-sm text-warn">Tidsfönstret stänger om {minutesLeft} min.</p>}
        {stop.phone && (
          <p className="px-4 pb-3 text-sm">
            <a href={`tel:${stop.phone.replace(/\s/g, '')}`} className="text-info underline underline-offset-2">
              Ring kunden, {stop.phone}
            </a>
          </p>
        )}
      </div>

      <div className="mt-4 grid gap-2">
        {!arrived ? (
          <button type="button" className="btn-primary h-14 text-base" onClick={() => void record({ type: 'arrive', stopId: stop.id })}>
            Framme
          </button>
        ) : (
          <button type="button" className="btn-primary h-14 text-base" onClick={() => setDialog('deliver')}>
            Levererad
          </button>
        )}
        <div className="grid grid-cols-2 gap-2">
          {!arrived && (
            <button type="button" className="btn-secondary h-12" onClick={() => setDialog('deliver')}>
              Levererad direkt
            </button>
          )}
          <button type="button" className={`btn-danger h-12 ${arrived ? 'col-span-2' : ''}`} onClick={() => setDialog('fail')}>
            Gick inte att leverera
          </button>
        </div>
      </div>

      {!arrived && (
        <details className="panel mt-4" open>
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium">
            Vägbeskrivning · {(stop.legMeters / 1000).toFixed(1)} km, ca {Math.max(1, Math.round(stop.legSeconds / 60))} min
          </summary>
          <ol className="border-t border-line text-sm">
            {tidySteps(stop.legSteps).map((step, i) => (
              <li key={i} className="flex items-baseline gap-3 border-b border-line px-4 py-2 last:border-b-0">
                <span className="w-5 font-mono text-xs text-faint tabular">{i + 1}</span>
                <span className="flex-1">{step.name || 'Namnlös väg'}</span>
                <span className="font-mono text-xs text-muted tabular">{step.meters >= 1000 ? `${(step.meters / 1000).toFixed(1)} km` : `${Math.round(step.meters / 10) * 10} m`}</span>
              </li>
            ))}
          </ol>
        </details>
      )}

      <div className="mt-4">
        <button type="button" className="btn-secondary w-full" aria-expanded={showMap} onClick={() => setShowMap((v) => !v)}>
          {showMap ? 'Dölj karta' : 'Visa karta'}
        </button>
        {showMap && (
          <RouteMap
            className="panel mt-2 h-72 overflow-hidden"
            label="Karta till nästa stopp"
            routes={[{ id: 'leg', color: route.vehicle.color, geometry: stop.legGeometry }]}
            stops={route.stops.filter(isOpen).map((s) => ({ id: s.id, routeId: s.id === stop.id ? 'leg' : null, lat: s.lat, lon: s.lon, color: route.vehicle.color, label: String(s.sequence), state: s.id === stop.id ? 'pending' : 'unassigned' }))}
            vehicles={[]}
            selectedStopId={stop.id}
            fitKey={stop.id}
          />
        )}
      </div>

      {dialog === 'deliver' && (
        <DeliverDialog
          stop={stop}
          onClose={() => setDialog(null)}
          onConfirm={async (receivedBy, photo, note) => {
            await record({ type: 'deliver', stopId: stop.id, receivedBy: receivedBy || undefined, note: note || undefined }, photo);
            setDialog(null);
          }}
        />
      )}
      {dialog === 'fail' && (
        <FailDialog
          stop={stop}
          onClose={() => setDialog(null)}
          onConfirm={async (reason, note) => {
            await record({ type: 'fail', stopId: stop.id, reason, note: note || undefined });
            setDialog(null);
          }}
        />
      )}
    </section>
  );
}

/** En modal dialog med det inbyggda dialog-elementet: fokusfälla och Esc ingår. */
function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="sheet-title"
      onClose={onClose}
      className="m-0 mt-auto w-full max-w-none rounded-t-[6px] bg-panel p-0 backdrop:bg-black/40 sm:m-auto sm:max-w-lg sm:rounded-[4px]"
    >
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <h2 id="sheet-title" className="font-semibold">
          {title}
        </h2>
        <button type="button" onClick={() => ref.current?.close()} className="btn-secondary h-8 px-2.5" aria-label="Stäng">
          ✕
        </button>
      </div>
      <div className="px-4 py-4">{children}</div>
    </dialog>
  );
}

function DeliverDialog({ stop, onClose, onConfirm }: { stop: DriverStop; onClose: () => void; onConfirm: (receivedBy: string, photo: Blob | undefined, note: string) => Promise<void> }) {
  const [photo, setPhoto] = useState<Blob | undefined>();
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  return (
    <Sheet title={`Levererad till ${stop.address.split(',')[0]}`} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          setBusy(true);
          await onConfirm(String(form.get('receivedBy') ?? '').trim(), photo, String(form.get('note') ?? '').trim());
        }}
      >
        <div>
          <label htmlFor="receivedBy" className="label">
            Mottagen av
          </label>
          <input id="receivedBy" name="receivedBy" className="input h-11" placeholder="Namn, eller lämna tomt om paketet ställdes av" autoComplete="off" />
        </div>
        <div>
          <span className="label">Foto (valfritt)</span>
          <label className="btn-secondary h-11 w-full cursor-pointer">
            {photo ? 'Ta om foto' : 'Ta foto av leveransen'}
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const blob = await compressPhoto(file);
                setPhoto(blob);
                setPreview(URL.createObjectURL(blob));
              }}
            />
          </label>
          {preview && (
            // eslint-disable-next-line @next/next/no-img-element -- lokal förhandsvisning från kameran
            <img src={preview} alt="Förhandsvisning av leveransfotot" className="mt-2 max-h-48 rounded-[3px] border border-line object-contain" />
          )}
        </div>
        <div>
          <label htmlFor="deliver-note" className="label">
            Anteckning (valfritt)
          </label>
          <input id="deliver-note" name="note" className="input h-11" placeholder="T.ex. lämnat vid dörren" maxLength={300} />
        </div>
        <button type="submit" className="btn-primary h-12 w-full text-base" disabled={busy}>
          Bekräfta leverans
        </button>
      </form>
    </Sheet>
  );
}

function FailDialog({ stop, onClose, onConfirm }: { stop: DriverStop; onClose: () => void; onConfirm: (reason: string, note: string) => Promise<void> }) {
  const [reason, setReason] = useState(FAIL_REASONS[0]);
  const [busy, setBusy] = useState(false);
  return (
    <Sheet title={`Gick inte att leverera, stopp ${stop.sequence}`} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          await onConfirm(reason, String(new FormData(e.currentTarget).get('note') ?? '').trim());
        }}
      >
        <fieldset>
          <legend className="label">Orsak</legend>
          <div className="space-y-1">
            {FAIL_REASONS.map((r) => (
              <label key={r} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-[3px] border border-line px-3 has-checked:border-ink has-checked:bg-sunk">
                <input type="radio" name="reason" value={r} checked={reason === r} onChange={() => setReason(r)} className="size-4 accent-ink" />
                <span className="text-sm">{r}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div>
          <label htmlFor="fail-note" className="label">
            Anteckning (valfritt)
          </label>
          <input id="fail-note" name="note" className="input h-11" maxLength={300} placeholder="T.ex. avisering lämnad" />
        </div>
        <button type="submit" className="btn-danger h-12 w-full text-base" disabled={busy}>
          Registrera misslyckad leverans
        </button>
      </form>
    </Sheet>
  );
}

function DoneCard({ route }: { route: DriverRoute }) {
  const delivered = route.stops.filter((s) => s.status === 'DELIVERED').length;
  const failed = route.stops.filter((s) => s.status === 'FAILED').length;
  return (
    <section aria-labelledby="done-title" className="panel p-5">
      <h1 id="done-title" className="text-lg font-semibold">
        Rutten är klar
      </h1>
      <p className="mt-1 text-sm text-muted">
        {delivered} levererade{failed ? `, ${failed} misslyckade` : ''}. Avslutad {route.finishedAt ? formatClock(route.finishedAt) : ''}. Tack för idag.
      </p>
    </section>
  );
}

function StopLists({ route }: { route: DriverRoute }) {
  const upcoming = route.stops.filter(isOpen).slice(1);
  const finished = route.stops.filter((s) => !isOpen(s)).reverse();
  return (
    <div className="mt-6 space-y-6">
      {upcoming.length > 0 && (
        <section aria-labelledby="upcoming-title">
          <h2 id="upcoming-title" className="mb-2 text-sm font-medium">
            Kommande ({upcoming.length})
          </h2>
          <ol className="panel divide-y divide-line">
            {upcoming.map((s) => (
              <li key={s.id} className="flex items-baseline gap-3 px-4 py-2.5 text-sm">
                <span className="w-5 font-mono text-xs text-faint tabular">{s.sequence}</span>
                <span className="min-w-0 flex-1 truncate">{s.address.split(',')[0]}</span>
                <span className="font-mono text-xs text-muted tabular">ca {formatClock(s.eta)}</span>
              </li>
            ))}
          </ol>
        </section>
      )}
      {finished.length > 0 && (
        <section aria-labelledby="finished-title">
          <h2 id="finished-title" className="mb-2 text-sm font-medium">
            Klara ({finished.length})
          </h2>
          <ol className="panel divide-y divide-line">
            {finished.map((s) => (
              <li key={s.id} className="flex items-baseline gap-3 px-4 py-2.5 text-sm text-muted">
                <span className="w-5 font-mono text-xs text-faint tabular">{s.sequence}</span>
                <span className="min-w-0 flex-1 truncate">{s.address.split(',')[0]}</span>
                <span className={`text-xs ${s.status === 'FAILED' ? 'text-bad' : 'text-good'}`}>
                  {s.status === 'FAILED' ? (s.failureReason ?? 'Misslyckad') : 'Levererad'} {s.completedAt && formatClock(s.completedAt)}
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
