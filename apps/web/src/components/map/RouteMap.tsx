'use client';

import maplibregl, { type GeoJSONSource, type LngLatLike } from 'maplibre-gl';
import { useEffect, useRef, useState } from 'react';

/**
 * Karta med rutter, stopp och bilar. Används både av trafikledaren och på
 * kundens spårningssida. Kartbilderna kommer från OpenFreeMap (OpenStreetMap-data).
 */

export const MAP_STYLE = 'https://tiles.openfreemap.org/styles/positron';
const GOTEBORG: LngLatLike = [11.97, 57.7];

export interface MapRoute {
  id: string;
  color: string;
  geometry: [number, number][];
}

export interface MapStop {
  id: string;
  routeId: string | null;
  lat: number;
  lon: number;
  color: string;
  label: string;
  /** pending, arrived, delivered, failed eller unassigned. */
  state: string;
}

export interface MapVehicle {
  id: string;
  color: string;
  label: string;
  lat: number;
  lon: number;
  heading: number | null;
}

interface Props {
  routes: MapRoute[];
  stops: MapStop[];
  vehicles: MapVehicle[];
  depot?: { lat: number; lon: number; name: string } | null;
  selectedRouteId?: string | null;
  selectedStopId?: string | null;
  onSelectRoute?: (id: string | null) => void;
  onSelectStop?: (id: string) => void;
  /** Ändras värdet zoomar kartan om till allt innehåll (eller vald rutt). */
  fitKey?: string;
  /** Ta med bilarna när kartan zoomar om (spårningssidan). */
  fitVehicles?: boolean;
  label: string;
  className?: string;
}

function featureCollection<G extends GeoJSON.Geometry>(features: GeoJSON.Feature<G>[]): GeoJSON.FeatureCollection<G> {
  return { type: 'FeatureCollection', features };
}

export function RouteMap(props: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const markers = useRef(new Map<string, { marker: maplibregl.Marker; el: HTMLElement; from: [number, number]; to: [number, number]; t0: number }>());
  const handlers = useRef({ onSelectRoute: props.onSelectRoute, onSelectStop: props.onSelectStop });
  useEffect(() => {
    handlers.current = { onSelectRoute: props.onSelectRoute, onSelectStop: props.onSelectStop };
  });

  // Skapa kartan en gång.
  useEffect(() => {
    if (!container.current) return;
    const map = new maplibregl.Map({
      container: container.current,
      style: MAP_STYLE,
      center: GOTEBORG,
      zoom: 11,
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    // Källorna (OpenStreetMap m.fl.) ska alltid kunna visas, men rutan börjar ihopfälld så att den inte täcker kartan.
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
    map.touchZoomRotate.disableRotation();
    mapRef.current = map;

    map.on('load', () => {
      map.addSource('routes', { type: 'geojson', data: featureCollection([]) });
      map.addSource('stops', { type: 'geojson', data: featureCollection([]) });
      map.addSource('depot', { type: 'geojson', data: featureCollection([]) });

      map.addLayer({
        id: 'route-casing',
        type: 'line',
        source: 'routes',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#ffffff', 'line-width': ['case', ['get', 'selected'], 8, 5], 'line-opacity': ['get', 'opacity'] },
      });
      map.addLayer({
        id: 'route-line',
        type: 'line',
        source: 'routes',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': ['get', 'color'], 'line-width': ['case', ['get', 'selected'], 4.5, 2.5], 'line-opacity': ['get', 'opacity'] },
      });
      map.addLayer({
        id: 'stop-circle',
        type: 'circle',
        source: 'stops',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 3.5, 14, ['case', ['get', 'selected'], 11, 8]],
          'circle-color': [
            'match',
            ['get', 'state'],
            'delivered', ['get', 'color'],
            'failed', '#b42323',
            'unassigned', '#ffffff',
            '#ffffff',
          ],
          'circle-stroke-color': ['match', ['get', 'state'], 'failed', '#b42323', 'unassigned', '#1b1b18', ['get', 'color']],
          'circle-stroke-width': ['case', ['get', 'selected'], 3, 2],
          'circle-opacity': ['get', 'opacity'],
          'circle-stroke-opacity': ['get', 'opacity'],
        },
      });
      map.addLayer({
        id: 'stop-label',
        type: 'symbol',
        source: 'stops',
        minzoom: 13,
        layout: { 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Regular'], 'text-size': 10, 'text-allow-overlap': true },
        paint: {
          'text-color': ['match', ['get', 'state'], 'delivered', '#ffffff', 'failed', '#ffffff', '#1b1b18'],
          'text-opacity': ['get', 'opacity'],
        },
      });
      map.addLayer({
        id: 'depot',
        type: 'circle',
        source: 'depot',
        paint: { 'circle-radius': 7, 'circle-color': '#1b1b18', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2.5 },
      });

      map.on('click', 'stop-circle', (e) => {
        const id = e.features?.[0]?.properties?.id as string | undefined;
        if (id) handlers.current.onSelectStop?.(id);
      });
      map.on('click', 'route-line', (e) => {
        if (map.queryRenderedFeatures(e.point, { layers: ['stop-circle'] }).length) return;
        const id = e.features?.[0]?.properties?.id as string | undefined;
        if (id) handlers.current.onSelectRoute?.(id);
      });
      for (const layer of ['stop-circle', 'route-line']) {
        map.on('mouseenter', layer, () => (map.getCanvas().style.cursor = 'pointer'));
        map.on('mouseleave', layer, () => (map.getCanvas().style.cursor = ''));
      }
      container.current?.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
      setReady(true);
    });

    const currentMarkers = markers.current;
    return () => {
      for (const m of currentMarkers.values()) m.marker.remove();
      currentMarkers.clear();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Rutter, stopp och depå.
  const { routes, stops, depot, selectedRouteId, selectedStopId } = props;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const dim = (routeId: string | null) => (selectedRouteId && routeId !== selectedRouteId ? 0.22 : 1);
    (map.getSource('routes') as GeoJSONSource).setData(
      featureCollection(
        routes.map((r) => ({
          type: 'Feature',
          properties: { id: r.id, color: r.color, selected: r.id === selectedRouteId, opacity: dim(r.id) },
          geometry: { type: 'LineString', coordinates: r.geometry },
        })),
      ),
    );
    (map.getSource('stops') as GeoJSONSource).setData(
      featureCollection(
        // Valda rutten ritas sist, så att dess stopp hamnar överst.
        [...stops]
          .sort((a, b) => Number(a.routeId === selectedRouteId) - Number(b.routeId === selectedRouteId))
          .map((s) => ({
            type: 'Feature',
            properties: { id: s.id, color: s.color, label: s.label, state: s.state, selected: s.id === selectedStopId, opacity: s.state === 'unassigned' ? 1 : dim(s.routeId) },
            geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
          })),
      ),
    );
    (map.getSource('depot') as GeoJSONSource).setData(
      featureCollection(depot ? [{ type: 'Feature', properties: { name: depot.name }, geometry: { type: 'Point', coordinates: [depot.lon, depot.lat] } }] : []),
    );
  }, [ready, routes, stops, depot, selectedRouteId, selectedStopId]);

  // Zooma till innehållet när fitKey ändras.
  const { fitKey, fitVehicles, vehicles } = props;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const coords: [number, number][] = [];
    const chosen = selectedRouteId ? routes.filter((r) => r.id === selectedRouteId) : routes;
    for (const r of chosen) coords.push(...r.geometry);
    if (!selectedRouteId) for (const s of stops) coords.push([s.lon, s.lat]);
    if (depot && !selectedRouteId) coords.push([depot.lon, depot.lat]);
    if (fitVehicles) for (const v of vehicles) coords.push([v.lon, v.lat]);
    if (coords.length === 0) return;
    const bounds = coords.reduce((b, c) => b.extend(c), new maplibregl.LngLatBounds(coords[0], coords[0]));
    map.fitBounds(bounds, { padding: 48, maxZoom: 15, duration: 500 });
    // Bara när nyckeln eller valet ändras, inte vid varje uppdatering av data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, fitKey, selectedRouteId]);

  // Bilar som DOM-markörer som glider mellan positionerna.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const seen = new Set<string>();
    for (const v of vehicles) {
      seen.add(v.id);
      const to: [number, number] = [v.lon, v.lat];
      const existing = markers.current.get(v.id);
      if (existing) {
        const pos = existing.marker.getLngLat();
        existing.from = [pos.lng, pos.lat];
        existing.to = to;
        existing.t0 = performance.now();
        existing.el.style.setProperty('--heading', `${v.heading ?? 0}deg`);
      } else {
        const el = document.createElement('div');
        el.className = 'vehicle-marker';
        el.style.setProperty('--color', v.color);
        el.style.setProperty('--heading', `${v.heading ?? 0}deg`);
        el.innerHTML = `<span class="vehicle-arrow"></span><span class="vehicle-label"></span>`;
        el.querySelector('.vehicle-label')!.textContent = v.label;
        el.setAttribute('aria-hidden', 'true');
        const marker = new maplibregl.Marker({ element: el }).setLngLat(to).addTo(map);
        markers.current.set(v.id, { marker, el, from: to, to, t0: performance.now() });
      }
    }
    for (const [id, m] of markers.current) {
      if (!seen.has(id)) {
        m.marker.remove();
        markers.current.delete(id);
      }
    }
  }, [ready, vehicles, selectedRouteId]);

  useEffect(() => {
    let frame = 0;
    const animate = (time: number) => {
      for (const m of markers.current.values()) {
        const t = Math.min(1, (time - m.t0) / 1800);
        if (t < 1 || m.from !== m.to) {
          const e = t * (2 - t);
          m.marker.setLngLat([m.from[0] + (m.to[0] - m.from[0]) * e, m.from[1] + (m.to[1] - m.from[1]) * e]);
          if (t >= 1) m.from = m.to;
        }
      }
      frame = requestAnimationFrame(animate);
    };
    frame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frame);
  }, []);

  // MapLibres egen CSS sätter position på kartans element, så storleken styrs av en yttre ruta.
  return (
    <div role="region" aria-label={props.label} className={props.className}>
      <div ref={container} className="h-full w-full" />
    </div>
  );
}
