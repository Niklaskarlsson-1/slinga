import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { TrackingView } from '@/components/tracking/TrackingView';
import { getTracking } from '@/lib/tracking';

// Länken är personlig: inga sökmotorer, och adressen skickas inte vidare till andra sajter.
export const metadata: Metadata = {
  title: 'Din leverans',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default function TrackingPage({ params }: PageProps<'/spara/[token]'>) {
  return (
    <Suspense fallback={<div className="grid h-dvh place-items-center text-sm text-muted">Hämtar din leverans …</div>}>
      <Tracking params={params} />
    </Suspense>
  );
}

async function Tracking({ params }: { params: PageProps<'/spara/[token]'>['params'] }) {
  const { token } = await params;
  if (!/^[\w-]{10,40}$/.test(token)) notFound();
  const data = await getTracking(token);
  if (!data) notFound();
  return <TrackingView data={data} />;
}
