'use server';

import { refresh } from 'next/cache';
import { prisma } from '@slinga/db';
import { publish } from '@slinga/db/events';
import { publishPlan } from '@slinga/db/planning';
import { getCurrentUser } from '@/lib/auth';

export interface ActionResult {
  error?: string;
}

async function requireDispatcher() {
  const user = await getCurrentUser();
  if (!user || user.role !== 'DISPATCHER') throw new Error('Inte behörig.');
  return user;
}

/** Lägger en optimering i kö. Workern tar den inom en sekund. */
export async function requestOptimization(date: string, timeLimit: number): Promise<ActionResult> {
  await requireDispatcher();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: 'Ogiltigt datum.' };
  const seconds = [5, 10, 30, 60].includes(timeLimit) ? timeLimit : 10;
  const running = await prisma.plan.count({ where: { date, status: { in: ['QUEUED', 'OPTIMIZING'] } } });
  if (running) return { error: 'En optimering för dagen pågår redan.' };
  const open = await prisma.order.count({ where: { date, status: { in: ['NEW', 'PLANNED'] } } });
  if (!open) return { error: 'Det finns inga order att planera för dagen.' };
  const started = await prisma.route.count({ where: { plan: { date, status: 'PUBLISHED' }, status: { not: 'PLANNED' } } });
  if (started) return { error: 'Förarna har redan kört iväg. Dagens plan kan inte göras om.' };

  const plan = await prisma.plan.create({ data: { date, timeLimit: seconds } });
  await publish({ type: 'plan', planId: plan.id, date, status: 'QUEUED' });
  refresh();
  return {};
}

export async function publishToDrivers(planId: string): Promise<ActionResult> {
  await requireDispatcher();
  try {
    await publishPlan(planId);
  } catch (e) {
    return { error: (e as Error).message };
  }
  refresh();
  return {};
}
