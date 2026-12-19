import type { Metadata } from 'next';
import { Suspense } from 'react';
import { prisma } from '@slinga/db';
import { addDays } from '@slinga/db/time';
import { Shell } from '@/components/dispatch/Shell';
import { OrdersView, type OrderRow } from '@/components/orders/OrdersView';
import { requireRole } from '@/lib/auth';
import { getClock } from '@/lib/dispatch';

export const metadata: Metadata = { title: 'Order' };

export default function OrdersPage({ searchParams }: PageProps<'/order'>) {
  return (
    <Suspense fallback={<div className="grid h-dvh place-items-center text-sm text-muted">Laddar …</div>}>
      <Orders searchParams={searchParams} />
    </Suspense>
  );
}

async function Orders({ searchParams }: { searchParams: PageProps<'/order'>['searchParams'] }) {
  const user = await requireRole('DISPATCHER', '/order');
  const { datum } = await searchParams;
  const clock = await getClock();
  const date = typeof datum === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(datum) ? datum : clock.date;

  const orders = await prisma.order.findMany({
    where: { date },
    orderBy: { number: 'asc' },
    include: {
      stops: {
        where: { route: { plan: { status: { in: ['PUBLISHED', 'READY'] } } } },
        orderBy: { route: { plan: { createdAt: 'desc' } } },
        take: 1,
        select: { sequence: true, eta: true, completedAt: true, route: { select: { vehicle: { select: { name: true, color: true } } } } },
      },
    },
  });
  const rows: OrderRow[] = orders.map((o) => {
    const stop = o.stops[0];
    return {
      id: o.id,
      number: o.number,
      customer: o.customerName,
      phone: o.customerPhone,
      address: o.address,
      parcels: o.parcels,
      windowStart: o.windowStart.toISOString(),
      windowEnd: o.windowEnd.toISOString(),
      status: o.status,
      note: o.note,
      trackingToken: o.trackingToken,
      vehicle: stop ? { name: stop.route.vehicle.name, color: stop.route.vehicle.color, sequence: stop.sequence } : null,
      time: stop ? (stop.completedAt ?? stop.eta).toISOString() : null,
    };
  });

  return (
    <Shell user={user} clock={{ now: clock.now.toISOString(), speed: clock.speed, simulated: clock.simulated }}>
      <OrdersView date={date} prev={addDays(date, -1)} next={addDays(date, 1)} orders={rows} />
    </Shell>
  );
}
