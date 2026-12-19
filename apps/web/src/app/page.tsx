import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { getCurrentUser, homeFor } from '@/lib/auth';

export default function Home() {
  return (
    <Suspense>
      <Redirect />
    </Suspense>
  );
}

async function Redirect() {
  const user = await getCurrentUser();
  redirect(user ? homeFor(user.role) : '/logga-in');
  return null;
}
