import type { Problem, Solution } from './types.ts';

/**
 * Kontrollerar en lösning oberoende av optimeraren: att varje stopp finns exakt en gång,
 * att kapacitet, tidsfönster och arbetspass hålls och att tiderna stämmer med restiderna.
 * Returnerar en lista med fel, tom om lösningen är giltig.
 */
export function validate(problem: Problem, solution: Solution): string[] {
  const errors: string[] = [];
  const stops = new Map(problem.stops.map((s) => [s.id, s]));
  const vehicles = new Map(problem.vehicles.map((v) => [v.id, v]));
  const seen = new Set<string>();
  const eps = 1e-6;

  for (const route of solution.routes) {
    const vehicle = vehicles.get(route.vehicleId);
    if (!vehicle) {
      errors.push(`Okänd bil ${route.vehicleId}`);
      continue;
    }
    if (route.departure < vehicle.shiftStart - eps) errors.push(`${vehicle.id} åker före passet`);
    let time = route.departure;
    let prev = vehicle.depot;
    let load = 0;
    for (const visit of route.stops) {
      const stop = stops.get(visit.stopId);
      if (!stop) {
        errors.push(`Okänt stopp ${visit.stopId}`);
        continue;
      }
      if (seen.has(stop.id)) errors.push(`${stop.id} besöks mer än en gång`);
      seen.add(stop.id);
      const arrival = time + problem.durations[prev][stop.location];
      if (Math.abs(arrival - visit.arrival) > eps) errors.push(`${stop.id}: fel ankomsttid`);
      const start = Math.max(arrival, stop.windowStart);
      if (Math.abs(start - visit.start) > eps) errors.push(`${stop.id}: fel starttid`);
      if (start > stop.windowEnd + eps) errors.push(`${stop.id}: utanför tidsfönstret`);
      time = start + stop.service;
      prev = stop.location;
      load += stop.demand;
    }
    if (load > vehicle.capacity) errors.push(`${vehicle.id} är överlastad (${load} av ${vehicle.capacity})`);
    if (load !== route.load) errors.push(`${vehicle.id}: fel last`);
    const back = time + problem.durations[prev][vehicle.depot];
    if (back > vehicle.shiftEnd + eps) errors.push(`${vehicle.id} är tillbaka efter passet`);
    if (Math.abs(back - route.returnAt) > eps) errors.push(`${vehicle.id}: fel tid tillbaka`);
  }
  for (const id of solution.unassigned) {
    if (seen.has(id)) errors.push(`${id} är både planerad och oplanerad`);
    seen.add(id);
  }
  for (const s of problem.stops) if (!seen.has(s.id)) errors.push(`${s.id} saknas i lösningen`);
  return errors;
}
