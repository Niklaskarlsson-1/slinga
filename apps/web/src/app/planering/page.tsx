import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Shell } from '@/components/dispatch/Shell';
import { PlanningView } from '@/components/dispatch/PlanningView';
import { requireRole } from '@/lib/auth';
import { getClock, getDispatchData } from '@/lib/dispatch';

export const metadata: Metadata = { title: 'Planering' };

export default function PlanningPage({ searchParams }: PageProps<'/planering'>) {
  return (
    <Suspense fallback={<div className="grid h-dvh place-items-center text-sm text-muted">Laddar …</div>}>
      <Planning searchParams={searchParams} />
    </Suspense>
  );
}

async function Planning({ searchParams }: { searchParams: PageProps<'/planering'>['searchParams'] }) {
  const user = await requireRole('DISPATCHER', '/planering');
  const { datum } = await searchParams;
  const clock = await getClock();
  const date = typeof datum === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(datum) ? datum : clock.date;
  const data = await getDispatchData(date);
  return (
    <Shell user={user} clock={{ now: data.now, speed: data.speed, simulated: data.simulated }}>
      <PlanningView data={data} />
    </Shell>
  );
}
