import type { Metadata, Viewport } from 'next';
import { Suspense } from 'react';
import { DriverApp } from '@/components/driver/DriverApp';
import { requireRole } from '@/lib/auth';
import { getDriverData } from '@/lib/driver';

export const metadata: Metadata = { title: 'Körlista' };
export const viewport: Viewport = { themeColor: '#1b1b18', width: 'device-width', initialScale: 1, viewportFit: 'cover' };

export default function DriverPage() {
  return (
    <Suspense fallback={<div className="grid h-dvh place-items-center text-sm text-muted">Laddar körlistan …</div>}>
      <Driver />
    </Suspense>
  );
}

async function Driver() {
  const user = await requireRole('DRIVER', '/forare');
  const data = await getDriverData(user.id, user.name);
  return <DriverApp data={data} />;
}
