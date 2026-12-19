'use client';

import { useActionState, useRef } from 'react';
import { login, type LoginState } from '@/app/actions';

/** Demokontona från seed-skriptet, så att man kan prova utan att skapa något. */
const DEMO = [
  { label: 'Trafikledare', email: 'planerare@slinga.test' },
  { label: 'Förare (Bil 1)', email: 'forare1@slinga.test' },
];
const DEMO_PASSWORD = 'slinga1234';

export function LoginForm({ next }: { next?: string }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(login, {});
  const form = useRef<HTMLFormElement>(null);

  function fill(email: string) {
    const f = form.current;
    if (!f) return;
    (f.elements.namedItem('email') as HTMLInputElement).value = email;
    (f.elements.namedItem('password') as HTMLInputElement).value = DEMO_PASSWORD;
    f.requestSubmit();
  }

  return (
    <>
      <form ref={form} action={action} className="mt-6 space-y-4" noValidate>
        {next && <input type="hidden" name="till" value={next} />}
        <div>
          <label htmlFor="email" className="label">
            E-post
          </label>
          <input id="email" name="email" type="email" autoComplete="username" className="input" defaultValue={state.email} required />
        </div>
        <div>
          <label htmlFor="password" className="label">
            Lösenord
          </label>
          <input id="password" name="password" type="password" autoComplete="current-password" className="input" required />
        </div>
        {state.error && (
          <p role="alert" className="text-sm text-bad">
            {state.error}
          </p>
        )}
        <button type="submit" className="btn-primary w-full" disabled={pending}>
          {pending ? 'Loggar in …' : 'Logga in'}
        </button>
      </form>

      <section aria-labelledby="demo-title" className="mt-10 border-t border-line pt-5">
        <h2 id="demo-title" className="text-xs font-medium text-muted">
          Prova med ett demokonto
        </h2>
        <div className="mt-3 grid grid-cols-2 gap-2">
          {DEMO.map((d) => (
            <button key={d.email} type="button" className="btn-secondary" onClick={() => fill(d.email)} disabled={pending}>
              {d.label}
            </button>
          ))}
        </div>
      </section>
    </>
  );
}
