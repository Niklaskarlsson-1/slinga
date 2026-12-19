import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center px-4">
      <div className="max-w-sm">
        <p className="font-mono text-sm font-medium tracking-tight">slinga</p>
        <h1 className="mt-6 text-2xl font-semibold">Sidan finns inte</h1>
        <p className="mt-1 text-sm text-muted">Länken kan vara fel eller för gammal. Kontrollera att hela adressen kom med.</p>
        <Link href="/" className="btn-secondary mt-6">
          Till startsidan
        </Link>
      </div>
    </main>
  );
}
