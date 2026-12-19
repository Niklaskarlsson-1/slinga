# Slinga

Ruttplanering och leveranser i realtid för ett budföretag i Göteborg. Trafikledaren lägger in dagens order och låter optimeraren fördela dem på bilarna. Föraren kör med en körlista i mobilen som fungerar även utan täckning, och kunden följer bilen på en spårningslänk.

Allt som brukar hyras in är byggt från grunden: vägnätet och vägvisningen, adressökningen och optimeraren. Bara kartbilderna kommer utifrån.

![Planeringsvyn med fem rutter och bilarna live på kartan](docs/planering.jpg)

## Vad som finns

**Trafikledaren** (`/planering`, `/order`)
- Lägger in order med adressförslag ur ett register med 66 000 adresser, tidsfönster och antal kolli.
- Optimerar dagen med ett klick. Workern söker i bakgrunden, och sidan visar live hur kostnaden sjunker. Resultatet är ett utkast som publiceras till förarna när det ser bra ut.
- Ser bilarna röra sig på kartan, vilka stopp som är klara, vilka bilar som är sena och vilka leveranser som riskerar att hamna utanför tidsfönstret.
- Öppnar varje stopp för planerad och beräknad tid, mottagare, orsak vid misslyckad leverans och leveransfoto.

**Föraren** (`/forare`, mobil, installerbar som app)
- Ser nästa stopp med kund, tidsfönster, meddelande och vägbeskrivning gata för gata.
- Markerar framme, levererad (med mottagarens namn och foto) eller misslyckad (med orsak).
- Kan köra helt utan täckning. Varje tryck sparas i en kö i telefonen (IndexedDB, även foton) och skickas i ordning när nätet är tillbaka. Händelserna har id från appen, så en omsändning kan aldrig dubbelregistrera något.

**Kunden** (`/spara/<token>`, ingen inloggning)
- Får ett halvtimmesintervall för leveransen som räknas om under dagen.
- Ser bilen på kartan först när den har några få stopp kvar, och aldrig något om andra kunders leveranser.
- Ser när, och av vem, paketet togs emot, och leveransfotot.

<p>
  <img src="docs/forare.jpg" alt="Förarappen med nästa stopp och vägbeskrivning" width="300">
  &nbsp;
  <img src="docs/spara.jpg" alt="Kundens spårningssida med bilen på väg" width="300">
</p>

![En vald rutt med stoppen i ordning och detaljer för ett stopp](docs/rutt.jpg)

## Hur det fungerar

### Vägnät och vägvisning (`packages/geo`)
- Vägarna kommer från OpenStreetMap via Overpass. De byggs om till en komprimerad graf där korsningar är noder och vägsträckorna mellan dem är kanter med sin geometri. Grafen har 20 000 noder och 38 000 kanter och tar 1,9 MB.
- Bara den största starkt sammanhängande komponenten behålls, så att alla adresser går att nå åt båda hållen.
- Hastigheter kommer från `maxspeed`, med en schablon per vägtyp där taggen saknas, och sänks till realistiska snittfarter i stadstrafik. Enkelriktning respekteras, även för motorvägar och cirkulationsplatser.
- Dijkstra med binär heap. En punkt fästs på närmaste vägsträcka (inte närmaste korsning), och resan börjar och slutar mitt på sträckan.
- En 60 × 60-matris tar cirka 0,2 s.
- Adressökningen tål felstavningar, saknade å/ä/ö och vanliga smeknamn, till exempel "avenyn" för Kungsportsavenyen.

### Optimeraren (`packages/optimizer`)
VRPTW (fordonsruttning med tidsfönster och kapacitet) löses med ALNS:
- **Förstörare:** slumpvis, sämst placerade, besläktade stopp (Shaw) och hel rutt.
- **Reparatörer:** girig och regret-2/3.
- **Sökning:** simulerad nedkylning, och vikterna anpassas efter vilka operatorer som lyckas.
- **Snabb kontroll:** en insättning kontrolleras på konstant tid med "senaste möjliga start" per position.
- **Avgång:** sätts så sent som möjligt, så att bilen inte står och väntar på ett tidsfönster.
- **Tester:** de jämför med brute force för små fall och kontrollerar alla villkor för 150 stopp.

### Realtid
- Alla ändringar publiceras med Postgres `NOTIFY`.
- Webben har en enda `LISTEN`-anslutning per server och sprider händelserna vidare med Server-Sent Events.
- Kundens ström filtreras på servern, så att bara den egna bilens position skickas, och bara när den är nära.

### Processer
| Process | Vad den gör |
| --- | --- |
| `apps/web` | Next.js 16: sidor, serveråtgärder, API för förarappen, SSE |
| `apps/worker` jobb | Tar optimeringar från kön med `FOR UPDATE SKIP LOCKED` (flera workers går bra) och räknar om tider för bilar som blivit sena |
| `apps/worker` sim | Demoläget: kör alla bilar utom Bil 1 längs sina rutter, med lite slumpmässig trafik och ibland en kund som inte är hemma |
| Postgres 17 | All data, och kanalen för realtid |
| SeaweedFS | S3-kompatibel lagring för leveransfoton. Utan `S3_ENDPOINT` sparas fotona i Postgres i stället |

Optimeringen körs i en egen process eftersom den låser processorn i flera sekunder. I samma process som simulatorn skulle bilarna annars stå still på kartan medan den pågår.

### Demoläget
- Med `DEMO_MODE=1` går en simulerad klocka 12 gånger fortare än verkligheten, från 07:45 till 17:45, och sedan börjar dagen om.
- Simulatorn kör bilarna. Bil 1 lämnas åt dig: logga in som förare och kör den själv.
- I förarappen flyttas Bil 1 längs rutten i demoläget i stället för att använda telefonens GPS.

## Kom igång

Kräver Node 22 eller senare och Docker.

```bash
npm install
cp .env.example .env
npm run setup     # startar Postgres och S3, migrerar och lägger in demodata
npm run dev       # webben på http://localhost:3000, plus worker och simulator
```

Demokonton (lösenordet står i `packages/db/src/seed.ts`; knapparna på inloggningssidan fyller i det):

| Roll | E-post |
| --- | --- |
| Trafikledare | `planerare@slinga.test` |
| Förare, Bil 1 (körs för hand) | `forare1@slinga.test` |
| Förare, Bil 2–6 (körs av simulatorn) | `forare2@slinga.test` … `forare6@slinga.test` |

Övriga kommandon:

```bash
npm test            # enhetstester: optimerare, vägvisning, förarappens logik
npm run test:e2e    # Playwright, med axe-kontroll av tillgängligheten
npm run lint
npm run typecheck
npm run build
npm run geo:build   # bygger om vägnätet ur rådata (hämtas med npm run fetch -w @slinga/geo)
```

## Driftsättning på Render

[`render.yaml`](render.yaml) beskriver en gratis webbtjänst i Frankfurt. Databasen ligger hos [Neon](https://neon.tech) (gratis Postgres i AWS Frankfurt som inte raderas).

1. Skapa en databas hos Neon och kopiera den **direkta** anslutningsadressen, alltså den utan `-pooler` i värdnamnet. Realtiden bygger på Postgres `LISTEN`, som inte fungerar genom poolern.
2. Skapa en ny Blueprint i Render från repot och klistra in adressen som `DATABASE_URL`.

Resten sker automatiskt:

- **Bygget** kör `npm ci && npm run build`.
- **Starten** sköts av [`scripts/render-start.sh`](scripts/render-start.sh): den migrerar och seedar databasen, kör workern (optimering och simulator i en process) i bakgrunden och startar Next. Gratisnivån har ingen separat bakgrunds-worker och bara 512 MB minne, så allt körs i samma tjänst utan npm- eller concurrently-processer emellan.
- **Foton** sparas i databasen, eftersom det inte behövs någon S3-tjänst för en demo.

Gratistjänsten somnar efter 15 minuter utan besök, och det tar ungefär en minut att vakna. Demoklockan har gått vidare under tiden, och bilarna hoppar fram till rätt läge.

## Struktur

```
apps/
  web/          Next.js: planering, order, förarapp (PWA), spårning, API
  worker/       jobbkö för optimering, och simulatorn
packages/
  db/           Prisma-schema, migreringar, planering och förarhändelser, seed
  geo/          vägnät, vägvisning, adressökning, data för Göteborg
  optimizer/    ALNS för VRPTW
```

## Begränsningar

- Endast Göteborgsområdet: vägnätet täcker 57,62–57,79° N, 11,82–12,10° E.
- Restiderna tar inte hänsyn till rusningstrafik.
- En order som läggs till efter att bilarna kört iväg kommer med först i nästa plan. Det finns ingen omplanering mitt under dagen.

## Data och licenser

- Vägar och adresser: © OpenStreetMap-bidragsgivare, tillgängliga under [Open Database License](https://www.openstreetmap.org/copyright). Den byggda grafen och adresslistan i `packages/geo/data` är härledda databaser under samma licens.
- Kartbilder: [OpenFreeMap](https://openfreemap.org) med data från OpenMapTiles och OpenStreetMap.
