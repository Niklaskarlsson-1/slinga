import { PrismaClient } from '@prisma/client';

// Bara typerna och det som används, så att Next inte behöver lägga till kod för en export * från CommonJS.
export { Prisma, PrismaClient } from '@prisma/client';
export type * from '@prisma/client';

// En klient per process. I utveckling laddas moduler om ofta, så klienten
// sparas på globalThis för att inte öppna nya anslutningar vid varje ändring.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma = globalForPrisma.prisma ?? new PrismaClient();

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;
