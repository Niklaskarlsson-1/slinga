/**
 * Demodata: en planerare, sex förare och bilar, en depå och order på riktiga
 * adresser i Göteborg för idag och imorgon. Dagens plan optimeras och publiceras,
 * så att förarappen och spårningssidorna har något att visa direkt.
 *
 * Kan köras flera gånger; det som redan finns skapas inte igen.
 *
 * Inloggningar (lösenordet är detsamma för alla):
 *   planerare@slinga.test
 *   forare1@slinga.test … forare6@slinga.test
 */
import { getGeocoder, getRouter } from '@slinga/geo';
import { prisma } from './index.ts';
import { hashPassword } from './password.ts';
import { optimizePlan, publishPlan } from './planning.ts';
import { seedOrders } from './demo.ts';
import { addDays, today } from './time.ts';

export const DEMO_PASSWORD = 'slinga1234';

const DRIVERS = ['Amira Haddad', 'Jonas Berg', 'Linnea Ström', 'Mehmet Yilmaz', 'Sara Lindqvist', 'Viktor Nyström'];
const VEHICLE_COLORS = ['#d9480f', '#1971c2', '#2f9e44', '#9c36b5', '#c2255c', '#0c8599'];

/** Depån ligger på Ringön, ett industriområde nära centrum. Första adressen som finns används. */
const DEPOT_CANDIDATES = ['Järnmalmsgatan 1', 'Ringögatan 12', 'Kolgruvegatan 8', 'Lärjeholmsvägen 10'];

async function main() {
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  await prisma.user.upsert({
    where: { email: 'planerare@slinga.test' },
    update: {},
    create: { email: 'planerare@slinga.test', name: 'Petra Planerare', role: 'DISPATCHER', passwordHash },
  });
  for (const [i, name] of DRIVERS.entries()) {
    await prisma.user.upsert({
      where: { email: `forare${i + 1}@slinga.test` },
      update: {},
      create: { email: `forare${i + 1}@slinga.test`, name, phone: `070-${100 + i}0 ${20 + i}${i} ${30 + i}`, role: 'DRIVER', passwordHash },
    });
  }

  const geocoder = getGeocoder();
  let depot = await prisma.depot.findFirst();
  if (!depot) {
    const found = DEPOT_CANDIDATES.map((q) => geocoder.search(q, 1)[0]).find(Boolean);
    if (!found) throw new Error('Hittade ingen adress för depån.');
    depot = await prisma.depot.create({ data: { name: 'Depå Ringön', address: found.label, lat: found.lat, lon: found.lon } });
  }
  for (const [i, color] of VEHICLE_COLORS.entries()) {
    await prisma.vehicle.upsert({
      where: { registration: `SLG ${101 + i}` },
      update: { color },
      create: { name: `Bil ${i + 1}`, registration: `SLG ${101 + i}`, capacity: i < 2 ? 70 : 50, color, depotId: depot.id },
    });
  }

  const date = today();
  await seedOrders(date, 90, 1);
  await seedOrders(addDays(date, 1), 45, 2);

  const hasPlan = await prisma.plan.count({ where: { date, status: { in: ['READY', 'PUBLISHED'] } } });
  if (!hasPlan) {
    console.log('Optimerar dagens plan …');
    const plan = await prisma.plan.create({ data: { date, timeLimit: 8 } });
    await optimizePlan(plan.id);
    await publishPlan(plan.id);
  }

  const counts = await Promise.all([prisma.user.count(), prisma.vehicle.count(), prisma.order.count(), prisma.route.count()]);
  console.log(`Klart: ${counts[0]} användare, ${counts[1]} bilar, ${counts[2]} order, ${counts[3]} rutter. Depå: ${depot.address}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
