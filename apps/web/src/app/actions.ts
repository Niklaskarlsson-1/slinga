'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { prisma } from '@slinga/db';
import { DUMMY_HASH, verifyPassword } from '@slinga/db/password';
import { endSession, homeFor, startSession } from '@/lib/auth';

export interface LoginState {
  error?: string;
  email?: string;
}

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1),
  till: z.string().optional(),
});

/** Bara interna sökvägar, så att inloggningen inte kan skicka vidare till en annan sajt. */
function safeNext(target: string | undefined, fallback: string): string {
  if (!target || !target.startsWith('/') || target.startsWith('//') || target.startsWith('/\\')) return fallback;
  return target;
}

export async function login(_prev: LoginState, form: FormData): Promise<LoginState> {
  const parsed = loginSchema.safeParse(Object.fromEntries(form));
  const email = String(form.get('email') ?? '');
  if (!parsed.success) return { error: 'Fyll i e-post och lösenord.', email };

  const user = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  // Kontrollera alltid ett lösenord, så att svarstiden inte avslöjar vilka konton som finns.
  const ok = await verifyPassword(parsed.data.password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) return { error: 'Fel e-post eller lösenord.', email };

  await startSession(user.id);
  const home = homeFor(user.role);
  // Skicka bara vidare till en sida som hör till användarens roll.
  const next = safeNext(parsed.data.till, home);
  redirect(next.startsWith(home) || next.startsWith('/spara') ? next : home);
}

export async function logout() {
  await endSession();
  redirect('/logga-in');
}
