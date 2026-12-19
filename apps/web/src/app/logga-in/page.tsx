import type { Metadata } from 'next';
import { Suspense } from 'react';
import { LoginForm } from '@/components/auth/LoginForm';

export const metadata: Metadata = { title: 'Logga in' };

export default function LoginPage({ searchParams }: PageProps<'/logga-in'>) {
  return (
    <main className="grid min-h-screen place-items-center px-4 py-10">
      <div className="w-full max-w-sm">
        <p className="font-mono text-sm font-medium tracking-tight">slinga</p>
        <h1 className="mt-6 text-2xl font-semibold">Logga in</h1>
        <p className="mt-1 text-sm text-muted">Planering för trafikledare, körlista för förare.</p>
        <Suspense>
          <LoginWithNext searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  );
}

async function LoginWithNext({ searchParams }: { searchParams: PageProps<'/logga-in'>['searchParams'] }) {
  const { till } = await searchParams;
  return <LoginForm next={typeof till === 'string' ? till : undefined} />;
}
