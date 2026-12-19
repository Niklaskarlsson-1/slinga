/**
 * "Nu" i appen. Normalt den riktiga tiden. I demoläget (DEMO_MODE=1) går en
 * simulerad klocka från morgon till kväll i högre hastighet och börjar sedan om,
 * så att bilarna rör sig och tiderna stämmer oavsett när någon tittar.
 */
import { prisma, type DemoClock } from './index.ts';
import { atTime, today } from './time.ts';

export const demoMode = () => process.env.DEMO_MODE === '1';

export function simulatedNow(clock: DemoClock, real = new Date()): Date {
  const elapsed = (real.getTime() - clock.startedAt.getTime()) / 1000;
  return atTime(clock.date, clock.simStart + elapsed * clock.speed);
}

/** Aktuell tid, och vilket datum som är "idag". */
export async function now(): Promise<{ now: Date; date: string; simulated: boolean; speed: number }> {
  if (demoMode()) {
    const clock = await prisma.demoClock.findUnique({ where: { id: 1 } });
    if (clock) return { now: simulatedNow(clock), date: clock.date, simulated: true, speed: clock.speed };
  }
  const real = new Date();
  return { now: real, date: today(real), simulated: false, speed: 1 };
}
