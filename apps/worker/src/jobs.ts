/**
 * Kör optimeringar som står i kö, och räknar då och då om ankomsttider för bilar
 * som är sena till nästa stopp. Flera workers kan köras samtidigt: varje plan
 * tas av en enda worker tack vare FOR UPDATE SKIP LOCKED.
 */
import { createServer } from 'node:http';
import { prisma } from '@slinga/db';
import { now } from '@slinga/db/clock';
import { optimizePlan, refreshOverdueEtas } from '@slinga/db/planning';
import { getGeocoder, getRouter } from '@slinga/geo';

let stopping = false;
let lastEtaCheck = 0;

async function checkEtas() {
  if (Date.now() - lastEtaCheck < 30_000) return;
  lastEtaCheck = Date.now();
  try {
    const clock = await now();
    await refreshOverdueEtas(clock.date, clock.now);
  } catch (e) {
    console.error('Kunde inte räkna om ankomsttider:', (e as Error).message);
  }
}

async function claimNext(): Promise<string | null> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    UPDATE "Plan" SET status = 'OPTIMIZING', "startedAt" = now()
    WHERE id = (
      SELECT id FROM "Plan" WHERE status = 'QUEUED' ORDER BY "createdAt" LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    RETURNING id`;
  return rows[0]?.id ?? null;
}

async function loop() {
  // Vägnätet läses in direkt, så att första optimeringen inte behöver vänta på det.
  getRouter();
  getGeocoder();
  console.log('Väntar på optimeringar');
  while (!stopping) {
    const id = await claimNext().catch((e) => {
      console.error('Kunde inte hämta jobb:', (e as Error).message);
      return null;
    });
    if (!id) {
      await checkEtas();
      await new Promise((r) => setTimeout(r, 1000));
      continue;
    }
    const started = Date.now();
    try {
      await optimizePlan(id);
      console.log(`Plan ${id} optimerad på ${((Date.now() - started) / 1000).toFixed(1)} s`);
    } catch (e) {
      console.error(`Plan ${id} misslyckades:`, (e as Error).message);
    }
  }
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    stopping = true;
    void prisma.$disconnect().finally(() => process.exit(0));
  });
}

// Valfri hälsokontroll för driftmiljöer och end-to-end-testerna, som väntar på att workern är igång.
if (process.env.HEALTH_PORT) {
  createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok');
  }).listen(Number(process.env.HEALTH_PORT));
}

void loop();
