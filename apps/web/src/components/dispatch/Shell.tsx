import Link from 'next/link';
import { logout } from '@/app/actions';
import type { CurrentUser } from '@/lib/auth';
import { LiveClock } from './LiveClock';
import { NavLink } from './NavLink';

/** Ramen runt trafikledarens sidor: logga, meny, klocka och utloggning. */
export function Shell({
  user,
  clock,
  children,
}: {
  user: CurrentUser;
  clock: { now: string; speed: number; simulated: boolean };
  children: React.ReactNode;
}) {
  return (
    <div className="flex h-dvh flex-col">
      <header className="flex h-12 shrink-0 items-center gap-6 border-b border-line bg-panel px-4">
        <Link href="/planering" className="font-mono text-sm font-medium tracking-tight">
          slinga
        </Link>
        <nav aria-label="Huvudmeny">
          <ul className="flex gap-1 text-sm">
            <li>
              <NavLink href="/planering">Planering</NavLink>
            </li>
            <li>
              <NavLink href="/order">Order</NavLink>
            </li>
          </ul>
        </nav>
        <div className="ml-auto flex items-center gap-4 text-sm">
          <LiveClock {...clock} />
          <span className="hidden text-muted sm:inline">{user.name}</span>
          <form action={logout}>
            <button type="submit" className="text-muted underline-offset-2 hover:text-ink hover:underline">
              Logga ut
            </button>
          </form>
        </div>
      </header>
      <main id="main" className="min-h-0 flex-1">
        {children}
      </main>
    </div>
  );
}
