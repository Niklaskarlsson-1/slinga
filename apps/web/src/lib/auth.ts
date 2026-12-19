import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { prisma, type Role } from '@slinga/db';

/**
 * Sessioner i databasen. Cookien innehåller en slumpad token; databasen
 * sparar bara dess hash, så en läckt databas ger inga giltiga inloggningar.
 */

export const SESSION_COOKIE = 'slinga_session';
const SESSION_DAYS = 30;

export interface CurrentUser {
  id: string;
  name: string;
  email: string;
  role: Role;
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export async function startSession(userId: string) {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await prisma.session.create({ data: { id: hashToken(token), userId, expiresAt } });
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    expires: expiresAt,
    path: '/',
  });
}

export async function endSession() {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) await prisma.session.deleteMany({ where: { id: hashToken(token) } });
  store.delete(SESSION_COOKIE);
}

/** Den inloggade användaren, eller null. Läser cookien, så anropare måste ligga i en Suspense-gräns. */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const session = await prisma.session.findUnique({
    where: { id: hashToken(token) },
    include: { user: { select: { id: true, name: true, email: true, role: true } } },
  });
  if (!session || session.expiresAt.getTime() < Date.now()) return null;
  return session.user;
});

/** Användaren med rätt roll; annars till inloggningen eller rätt startsida. */
export async function requireRole(role: Role, next?: string): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect(next ? `/logga-in?till=${encodeURIComponent(next)}` : '/logga-in');
  if (user.role !== role) redirect(homeFor(user.role));
  return user;
}

export function homeFor(role: Role): string {
  return role === 'DISPATCHER' ? '/planering' : '/forare';
}
