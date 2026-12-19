'use client';

import { useEffect, useState } from 'react';
import { formatClock } from '@slinga/db/time';

/**
 * Klockan i sidhuvudet. I demoläget går den lika fort som den simulerade klockan,
 * utifrån tiden servern angav när sidan laddades.
 */
export function LiveClock({ now, speed, simulated }: { now: string; speed: number; simulated: boolean }) {
  const [time, setTime] = useState(() => new Date(now));
  useEffect(() => {
    // Räknar från serverns tid varje gång sidan får ny data.
    const server = new Date(now).getTime();
    const local = Date.now();
    const id = setInterval(() => setTime(new Date(server + (Date.now() - local) * speed)), 1000);
    return () => clearInterval(id);
  }, [now, speed]);

  return (
    <span className="flex items-center gap-2">
      {simulated && (
        <span className="rounded-[3px] bg-info-bg px-1.5 py-0.5 text-xs font-medium text-info" title={`Demoläge: klockan går ${speed} gånger fortare än verkligheten`}>
          Demo {speed}×
        </span>
      )}
      <time className="font-mono tabular" dateTime={time.toISOString()} suppressHydrationWarning>
        {formatClock(time)}
      </time>
    </span>
  );
}
