'use client';

import Link from 'next/link';
import { useActionState, useEffect, useId, useMemo, useRef, useState, useTransition } from 'react';
import type { OrderStatus } from '@slinga/db';
import { formatClock, formatWindow } from '@slinga/db/time';
import { cancelOrder, createOrder, type OrderFormState } from '@/app/order/actions';
import { Chip, ORDER_LABEL, orderTone } from '../dispatch/labels';

export interface OrderRow {
  id: string;
  number: number;
  customer: string;
  phone: string | null;
  address: string;
  parcels: number;
  windowStart: string;
  windowEnd: string;
  status: OrderStatus;
  note: string | null;
  trackingToken: string;
  vehicle: { name: string; color: string; sequence: number } | null;
  time: string | null;
}

const FILTERS: { key: string; label: string; match: (s: OrderStatus) => boolean }[] = [
  { key: 'alla', label: 'Alla', match: () => true },
  { key: 'oplanerade', label: 'Oplanerade', match: (s) => s === 'NEW' },
  { key: 'aktiva', label: 'Pågående', match: (s) => s === 'PLANNED' || s === 'OUT_FOR_DELIVERY' },
  { key: 'klara', label: 'Klara', match: (s) => s === 'DELIVERED' },
  { key: 'problem', label: 'Misslyckade', match: (s) => s === 'FAILED' },
];

export function OrdersView({ date, prev, next, orders }: { date: string; prev: string; next: string; orders: OrderRow[] }) {
  const [filter, setFilter] = useState('alla');
  const [query, setQuery] = useState('');
  const [showForm, setShowForm] = useState(false);

  const shown = useMemo(() => {
    const f = FILTERS.find((x) => x.key === filter)!;
    const q = query.trim().toLowerCase();
    return orders.filter(
      (o) => f.match(o.status) && (!q || `${o.number} ${o.customer} ${o.address}`.toLowerCase().includes(q)),
    );
  }, [orders, filter, query]);

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-6xl px-4 py-5">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-lg font-semibold">Order</h1>
          <div className="flex items-center gap-1">
            <Link href={`/order?datum=${prev}`} className="btn-secondary h-8 px-2" aria-label="Föregående dag">
              ‹
            </Link>
            <span className="w-28 text-center font-mono text-sm tabular">{date}</span>
            <Link href={`/order?datum=${next}`} className="btn-secondary h-8 px-2" aria-label="Nästa dag">
              ›
            </Link>
          </div>
          <button type="button" className="btn-primary ml-auto" onClick={() => setShowForm((v) => !v)} aria-expanded={showForm}>
            {showForm ? 'Stäng' : 'Ny order'}
          </button>
        </div>

        {showForm && <NewOrderForm date={date} onDone={() => setShowForm(false)} />}

        <div className="mt-5 flex flex-wrap items-end gap-3">
          <div role="group" aria-label="Filtrera på status" className="flex overflow-hidden rounded-[3px] border border-line bg-panel">
            {FILTERS.map((f) => {
              const count = orders.filter((o) => f.match(o.status)).length;
              return (
                <button
                  key={f.key}
                  type="button"
                  aria-pressed={filter === f.key}
                  onClick={() => setFilter(f.key)}
                  className="border-r border-line px-3 py-1.5 text-sm last:border-r-0 hover:bg-sunk aria-pressed:bg-ink aria-pressed:text-white"
                >
                  {f.label} <span className="font-mono text-xs opacity-75 tabular">{count}</span>
                </button>
              );
            })}
          </div>
          <div className="ml-auto w-64">
            <label htmlFor="order-search" className="sr-only">
              Sök order
            </label>
            <input id="order-search" type="search" className="input" placeholder="Sök nummer, kund eller adress" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
        </div>

        <div className="panel mt-3 overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">Order för {date}</caption>
            <thead className="border-b border-line bg-sunk text-left text-xs text-muted">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">Nr</th>
                <th scope="col" className="px-3 py-2 font-medium">Kund</th>
                <th scope="col" className="px-3 py-2 font-medium">Adress</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Kolli</th>
                <th scope="col" className="px-3 py-2 font-medium">Fönster</th>
                <th scope="col" className="px-3 py-2 font-medium">Bil</th>
                <th scope="col" className="px-3 py-2 font-medium">Tid</th>
                <th scope="col" className="px-3 py-2 font-medium">Status</th>
                <th scope="col" className="px-3 py-2"><span className="sr-only">Åtgärder</span></th>
              </tr>
            </thead>
            <tbody>
              {shown.map((o) => (
                <OrderTableRow key={o.id} order={o} />
              ))}
              {shown.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-3 py-8 text-center text-muted">
                    {orders.length === 0 ? 'Inga order för dagen.' : 'Inga order matchar.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function OrderTableRow({ order: o }: { order: OrderRow }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const cancellable = o.status === 'NEW' || o.status === 'PLANNED';
  const finished = o.status === 'DELIVERED' || o.status === 'FAILED';
  return (
    <tr className={`border-b border-line last:border-b-0 ${o.status === 'CANCELLED' ? 'text-faint' : ''}`}>
      <td className="px-3 py-2 font-mono text-xs tabular">{o.number}</td>
      <td className="px-3 py-2">
        <span className="whitespace-nowrap">{o.customer}</span>
        {o.note && <span className="block max-w-48 truncate text-xs text-muted" title={o.note}>{o.note}</span>}
      </td>
      <td className="max-w-64 truncate px-3 py-2" title={o.address}>
        {o.address}
      </td>
      <td className="px-3 py-2 text-right font-mono tabular">{o.parcels}</td>
      <td className="px-3 py-2 font-mono text-xs whitespace-nowrap tabular">{formatWindow(o.windowStart, o.windowEnd)}</td>
      <td className="px-3 py-2 whitespace-nowrap">
        {o.vehicle && o.status !== 'CANCELLED' ? (
          <span className="flex items-center gap-1.5">
            <span className="size-2 rounded-full" style={{ background: o.vehicle.color }} aria-hidden />
            {o.vehicle.name} <span className="font-mono text-xs text-muted">#{o.vehicle.sequence}</span>
          </span>
        ) : (
          <span className="text-faint">–</span>
        )}
      </td>
      <td className="px-3 py-2 font-mono text-xs whitespace-nowrap tabular">
        {o.time && o.status !== 'CANCELLED' ? (
          <span title={finished ? 'Klar' : 'Beräknad ankomst'}>
            {finished ? '' : 'ca '}
            {formatClock(o.time)}
          </span>
        ) : (
          '–'
        )}
      </td>
      <td className="px-3 py-2">
        <Chip tone={orderTone(o.status)}>{ORDER_LABEL[o.status]}</Chip>
      </td>
      <td className="px-3 py-2 text-right whitespace-nowrap">
        <a href={`/spara/${o.trackingToken}`} target="_blank" rel="noreferrer" className="text-info underline underline-offset-2">
          Spårning
        </a>
        {cancellable && (
          <button
            type="button"
            className="ml-3 text-bad underline underline-offset-2 disabled:opacity-50"
            disabled={pending}
            onClick={() => {
              if (!confirm(`Avbryta order ${o.number} till ${o.customer}?`)) return;
              start(async () => {
                const res = await cancelOrder(o.id);
                setError(res.error ?? null);
              });
            }}
          >
            Avbryt
          </button>
        )}
        {error && (
          <span role="alert" className="block text-xs text-bad">
            {error}
          </span>
        )}
      </td>
    </tr>
  );
}

interface Suggestion {
  label: string;
  lat: number;
  lon: number;
}

function NewOrderForm({ date, onDone }: { date: string; onDone: () => void }) {
  const [state, action, pending] = useActionState<OrderFormState, FormData>(createOrder, {});
  const form = useRef<HTMLFormElement>(null);
  const [formKey, setFormKey] = useState(0);
  const [lastState, setLastState] = useState(state);
  if (state !== lastState) {
    setLastState(state);
    if (state.ok) setFormKey((k) => k + 1);
  }
  const v = state.ok ? {} : (state.values ?? {});
  const fe = state.fieldErrors ?? {};

  return (
    <form key={formKey} ref={form} action={action} className="panel mt-4 p-4" noValidate aria-labelledby="new-order-title">
      <h2 id="new-order-title" className="text-sm font-medium">
        Ny order för {date}
      </h2>
      <input type="hidden" name="date" value={date} />
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field id="customerName" label="Kund" error={fe.customerName}>
          <input id="customerName" name="customerName" className="input" defaultValue={v.customerName} autoComplete="off" aria-invalid={!!fe.customerName} aria-describedby={fe.customerName ? 'customerName-error' : undefined} />
        </Field>
        <Field id="phone" label="Telefon (valfritt)" error={fe.phone}>
          <input id="phone" name="phone" type="tel" className="input" defaultValue={v.phone} aria-invalid={!!fe.phone} aria-describedby={fe.phone ? 'phone-error' : undefined} />
        </Field>
        <div className="sm:col-span-2">
          <AddressField defaultValue={v.address} error={fe.address} />
        </div>
        <Field id="parcels" label="Kolli" error={fe.parcels}>
          <input id="parcels" name="parcels" type="number" min={1} max={50} className="input" defaultValue={v.parcels ?? '1'} aria-invalid={!!fe.parcels} aria-describedby={fe.parcels ? 'parcels-error' : undefined} />
        </Field>
        <fieldset className="sm:col-span-1">
          <legend className="label">Tidsfönster</legend>
          <div className="flex items-center gap-1.5">
            <label htmlFor="windowStart" className="sr-only">Från</label>
            <input id="windowStart" name="windowStart" type="time" step={900} min="08:00" max="17:00" className="input" defaultValue={v.windowStart ?? '08:00'} />
            <span aria-hidden>–</span>
            <label htmlFor="windowEnd" className="sr-only">Till</label>
            <input id="windowEnd" name="windowEnd" type="time" step={900} min="08:00" max="17:00" className="input" defaultValue={v.windowEnd ?? '17:00'} aria-invalid={!!fe.window} aria-describedby={fe.window ? 'window-error' : undefined} />
          </div>
          {fe.window && <p id="window-error" className="mt-1 text-xs text-bad">{fe.window}</p>}
        </fieldset>
        <div className="sm:col-span-2">
          <label htmlFor="note" className="label">Meddelande till föraren (valfritt)</label>
          <input id="note" name="note" className="input" defaultValue={v.note} maxLength={200} placeholder="Portkod, lämna hos granne …" />
        </div>
      </div>
      <div className="mt-4 flex items-center gap-3">
        <button type="submit" className="btn-primary" disabled={pending}>
          {pending ? 'Sparar …' : 'Lägg till order'}
        </button>
        <button type="button" className="btn-secondary" onClick={onDone}>
          Klar
        </button>
        <p className="text-sm" role="status">
          {state.ok && <span className="text-good">Ordern är tillagd. Optimera planen för att få med den.</span>}
          {state.error && <span className="text-bad">{state.error}</span>}
        </p>
      </div>
    </form>
  );
}

function Field({ id, label, error, children }: { id: string; label: string; error?: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      {children}
      {error && (
        <p id={`${id}-error`} className="mt-1 text-xs text-bad">
          {error}
        </p>
      )}
    </div>
  );
}

/** Adressfält med förslag ur adressregistret (combobox enligt ARIA-mönstret). */
function AddressField({ defaultValue, error }: { defaultValue?: string; error?: string }) {
  const listId = useId();
  const [value, setValue] = useState(defaultValue ?? '');
  const [chosen, setChosen] = useState<Suggestion | null>(null);
  const [items, setItems] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  useEffect(() => {
    if (chosen && chosen.label === value) return;
    const q = value.trim();
    if (q.length < 2) return;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/adresser?q=${encodeURIComponent(q)}`, { signal: ctrl.signal });
        const data = (await res.json()) as Suggestion[];
        setItems(data);
        setActive(-1);
        setOpen(true);
      } catch {
        // Avbruten eller nätverksfel: behåll förra förslagen.
      }
    }, 150);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [value, chosen]);

  function choose(s: Suggestion) {
    setChosen(s);
    setValue(s.label);
    setOpen(false);
  }

  const showList = open && items.length > 0 && value.trim().length >= 2;

  return (
    <div className="relative">
      <label htmlFor="address" className="label">
        Adress
      </label>
      <input
        id="address"
        name="address"
        className="input"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        aria-invalid={!!error}
        aria-describedby={error ? 'address-error' : undefined}
        autoComplete="off"
        placeholder="Gata och nummer"
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          setChosen(null);
        }}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (!showList) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => Math.min(items.length - 1, a + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(0, a - 1));
          } else if (e.key === 'Enter' && active >= 0) {
            e.preventDefault();
            choose(items[active]);
          } else if (e.key === 'Escape') {
            setOpen(false);
          }
        }}
      />
      <input type="hidden" name="lat" value={chosen && chosen.label === value ? chosen.lat : ''} />
      <input type="hidden" name="lon" value={chosen && chosen.label === value ? chosen.lon : ''} />
      {showList && (
        <ul id={listId} role="listbox" aria-label="Adressförslag" className="panel absolute z-10 mt-1 max-h-64 w-full overflow-y-auto py-1 shadow-md">
          {items.map((s, i) => (
            <li
              key={`${s.label}-${i}`}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className="cursor-pointer px-2.5 py-1.5 text-sm aria-selected:bg-sunk hover:bg-sunk"
              onMouseDown={(e) => {
                e.preventDefault();
                choose(s);
              }}
            >
              {s.label}
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p id="address-error" className="mt-1 text-xs text-bad">
          {error}
        </p>
      )}
    </div>
  );
}
