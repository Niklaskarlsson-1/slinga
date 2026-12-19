/**
 * Tider i svensk tid. Databasen sparar tidpunkter i UTC; optimeringen räknar i
 * sekunder från midnatt den aktuella dagen. Sommartid hanteras via Intl.
 */
export const TIME_ZONE = 'Europe/Stockholm';

const partsFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

function parts(date: Date) {
  const p = Object.fromEntries(partsFormat.formatToParts(date).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute, s: +p.second };
}

/** Hur många millisekunder svensk tid ligger före UTC vid tidpunkten. */
function offsetMs(date: Date): number {
  const p = parts(date);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s) - Math.floor(date.getTime() / 1000) * 1000;
}

/** Dagens datum i Sverige som YYYY-MM-DD. */
export function today(now = new Date()): string {
  const p = parts(now);
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}

/** Datumet `days` dagar efter `date`. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Tidpunkten `seconds` sekunder efter midnatt svensk tid, det givna datumet. */
export function atTime(date: string, seconds: number): Date {
  const [y, m, d] = date.split('-').map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d) + seconds * 1000);
  const first = new Date(guess.getTime() - offsetMs(guess));
  // Ett andra varv rättar till dagarna då sommartiden börjar eller slutar.
  return new Date(guess.getTime() - offsetMs(first));
}

/** Sekunder efter midnatt svensk tid, räknat från midnatt det givna datumet. */
export function secondsOf(date: string, at: Date): number {
  return Math.round((at.getTime() - atTime(date, 0).getTime()) / 1000);
}

const clock = new Intl.DateTimeFormat('sv-SE', { timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit' });

/** "14:05" i svensk tid. */
export function formatClock(at: Date | string): string {
  return clock.format(typeof at === 'string' ? new Date(at) : at);
}

/** "14:05–16:00". */
export function formatWindow(start: Date | string, end: Date | string): string {
  return `${formatClock(start)}–${formatClock(end)}`;
}

/** "1 h 25 min" eller "12 min". */
export function formatDuration(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}
