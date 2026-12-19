#!/usr/bin/env sh
# Start på Renders gratisnivå, där allt måste rymmas i en tjänst med 512 MB minne.
# Inga npm- eller concurrently-processer ligger kvar: workern körs i bakgrunden och
# startas om om den kraschar, och Next tar över skalets process.
set -e

# Databasen migreras och fylls med demodata vid varje start. Båda stegen hoppar
# över det som redan finns, så en ny tom databas fungerar direkt.
node_modules/.bin/prisma migrate deploy --schema packages/db/prisma/schema.prisma
node --import tsx packages/db/src/seed.ts

(
  while true; do
    node --import tsx apps/worker/src/main.ts || echo "Workern avslutades; startar om om 5 s"
    sleep 5
  done
) &

exec node_modules/.bin/next start apps/web
