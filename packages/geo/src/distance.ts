const R = 6_371_000;
const RAD = Math.PI / 180;

/** Avstånd i meter mellan två punkter på jorden. */
export function haversine(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * RAD;
  const dLon = (lon2 - lon1) * RAD;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Lokal platt projektion i meter runt en referenslatitud. Tillräckligt noggrann
 * inom en stad och mycket snabbare än haversine när många punkter jämförs.
 */
export function projector(refLat: number) {
  const kx = Math.cos(refLat * RAD) * RAD * R;
  const ky = RAD * R;
  return {
    x: (lon: number) => lon * kx,
    y: (lat: number) => lat * ky,
  };
}
