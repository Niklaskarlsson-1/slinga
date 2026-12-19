import { describe, expect, it } from 'vitest';
import { getGeocoder, getRouter, Router } from '../src/index.ts';

const CENTRALEN = { lat: 57.7089, lon: 11.9731 };
const LISEBERG = { lat: 57.6953, lon: 11.9922 };
const HISINGEN = { lat: 57.7176, lon: 11.9136 };

describe('vägvisning', () => {
  const router = getRouter();

  it('hittar en rimlig väg genom stan', () => {
    const r = router.route(CENTRALEN, LISEBERG)!;
    expect(r.meters).toBeGreaterThan(Router.crowFlies(CENTRALEN, LISEBERG));
    expect(r.meters).toBeLessThan(5000);
    expect(r.seconds / 60).toBeGreaterThan(2);
    expect(r.seconds / 60).toBeLessThan(15);
    // Vägen börjar och slutar nära punkterna.
    const [startLon, startLat] = r.coordinates[0];
    const [endLon, endLat] = r.coordinates.at(-1)!;
    expect(Router.crowFlies(CENTRALEN, { lat: startLat, lon: startLon })).toBeLessThan(200);
    expect(Router.crowFlies(LISEBERG, { lat: endLat, lon: endLon })).toBeLessThan(200);
    // Stegen summerar till hela vägen.
    expect(r.steps.reduce((n, s) => n + s.meters, 0)).toBeCloseTo(r.meters, 3);
  });

  it('kör över älven till Hisingen', () => {
    const r = router.route(CENTRALEN, HISINGEN)!;
    expect(r.meters).toBeGreaterThan(Router.crowFlies(CENTRALEN, HISINGEN));
    expect(r.seconds / 60).toBeLessThan(30);
  });

  it('ger samma restider i matrisen som i enskilda vägberäkningar', () => {
    const points = getGeocoder().addresses.filter((_, i) => i % 2500 === 0).slice(0, 20);
    const m = router.matrix(points);
    for (let i = 0; i < points.length; i++) {
      expect(m[i][i]).toBe(0);
      for (let j = 0; j < points.length; j++) {
        expect(Number.isFinite(m[i][j])).toBe(true);
        if (i !== j && (i + j) % 7 === 0) expect(router.route(points[i], points[j])!.seconds).toBeCloseTo(m[i][j], 6);
      }
    }
  });

  it('håller triangelolikheten: en omväg är aldrig snabbare', () => {
    const points = getGeocoder().addresses.filter((_, i) => i % 4000 === 0).slice(0, 12);
    const m = router.matrix(points);
    for (let i = 0; i < points.length; i++)
      for (let j = 0; j < points.length; j++)
        for (let k = 0; k < points.length; k++) expect(m[i][j]).toBeLessThanOrEqual(m[i][k] + m[k][j] + 1);
  });

  it('knyter punkter till närmaste väg och avvisar punkter långt ute i havet', () => {
    const snap = router.snap(CENTRALEN)!;
    expect(snap.offset).toBeLessThan(150);
    expect(router.snap({ lat: 57.7, lon: 11.5 })).toBeNull();
  });
});

describe('adressökning', () => {
  const geocoder = getGeocoder();

  it.each([
    ['Kungsportsavenyen 10', 'Kungsportsavenyen 10'],
    ['kungsportsavenyen 10 göteborg', 'Kungsportsavenyen 10'],
    ['ovre husargatan 3', 'Övre Husargatan 3'],
    ['Kungsportsavenu 1', 'Kungsportsavenyen 1'],
    ['avenyn 2', 'Kungsportsavenyen 2'],
    ['Järntorget 4', 'Järntorget 4'],
  ])('"%s" hittar %s', (query, expected) => {
    expect(geocoder.search(query)[0]?.label).toMatch(new RegExp(`^${expected}\\b`));
  });

  it('hittar närmaste adress till en punkt', () => {
    const a = geocoder.search('Järntorget 4')[0];
    expect(geocoder.nearest(a.lat + 0.00005, a.lon)?.label).toBe(a.label);
    expect(geocoder.nearest(57.7, 11.5)).toBeNull();
  });
});
