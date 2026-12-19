/**
 * Indata och utdata för ruttoptimeringen. Alla tider är sekunder från dagens början,
 * till exempel 08:00 = 28 800. Platser är index i restidsmatrisen.
 */

export interface Vehicle {
  id: string;
  /** Platsen där bilen startar och slutar. */
  depot: number;
  /** Hur mycket bilen rymmer, i samma enhet som stoppens `demand` (t.ex. kolli). */
  capacity: number;
  /** När passet börjar och när bilen senast ska vara tillbaka vid depån. */
  shiftStart: number;
  shiftEnd: number;
}

export interface Stop {
  id: string;
  location: number;
  demand: number;
  /** Hur länge föraren stannar vid stoppet. */
  service: number;
  /** Tidsfönstret som leveransen måste börja inom. */
  windowStart: number;
  windowEnd: number;
}

export interface Problem {
  /** Restid i sekunder från plats i till plats j. Behöver inte vara symmetrisk. */
  durations: ArrayLike<ArrayLike<number>>;
  vehicles: Vehicle[];
  stops: Stop[];
}

export interface Options {
  /** Hur länge sökningen får hålla på, i millisekunder. */
  timeLimitMs?: number;
  /** Övre gräns för antal iterationer. Bra i tester, där tiden varierar. */
  maxIterations?: number;
  /** Samma frö ger samma lösning. */
  seed?: number;
  /** Kostnad per bil som används, i sekunder körtid. Gör att färre bilar föredras. */
  vehicleCost?: number;
  /** Anropas då och då med hur långt sökningen har kommit. */
  onProgress?: (p: Progress) => void;
}

export interface Progress {
  iteration: number;
  elapsedMs: number;
  bestCost: number;
  unassigned: number;
}

export interface ScheduledStop {
  stopId: string;
  /** När bilen kommer fram. */
  arrival: number;
  /** När leveransen börjar, efter eventuell väntan på tidsfönstret. */
  start: number;
  departure: number;
}

export interface Route {
  vehicleId: string;
  stops: ScheduledStop[];
  /** När bilen lämnar depån och när den är tillbaka. */
  departure: number;
  returnAt: number;
  load: number;
  /** Ren körtid, utan väntan och tid vid stoppen. */
  driveTime: number;
}

export interface Solution {
  routes: Route[];
  /** Stopp som inte gick att lägga in utan att bryta mot något villkor. */
  unassigned: string[];
  /** Total körtid plus kostnaden för använda bilar. Lägre är bättre. */
  cost: number;
  iterations: number;
}
