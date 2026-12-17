// MapLibre-Karte mit Satellitenkacheln (offline aus Cache) und GeoJSON-Überlagerung.
import { useEffect, useRef } from 'react';
import maplibregl, { type Map as MlMap, type GeoJSONSource } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { FeatureCollection } from 'geojson';
import { TILE_URL, TILE_ATTRIBUTION } from '../offlineTiles';

const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] };

export interface MapViewProps {
  data?: FeatureCollection;
  center?: [number, number];
  zoom?: number;
  fitData?: boolean;
  onClick?: (lngLat: [number, number]) => void;
  onFeatureClick?: (props: Record<string, unknown>) => void;
  onMove?: (map: MlMap) => void;
  me?: { lon: number; lat: number; accuracy: number } | null;
  height?: string;
}

export function MapView({ data = EMPTY, center = [-75.2, -10.7], zoom = 12, fitData = true, onClick, onFeatureClick, onMove, me, height = '55vh' }: MapViewProps) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const handlers = useRef({ onClick, onFeatureClick, onMove });
  handlers.current = { onClick, onFeatureClick, onMove };

  useEffect(() => {
    const m = new maplibregl.Map({
      container: el.current!,
      style: {
        version: 8,
        sources: {
          sat: { type: 'raster', tiles: [TILE_URL], tileSize: 256, attribution: TILE_ATTRIBUTION, maxzoom: 17 },
          data: { type: 'geojson', data: EMPTY },
          me: { type: 'geojson', data: EMPTY },
        },
        layers: [
          { id: 'bg', type: 'background', paint: { 'background-color': '#dfe6d8' } },
          { id: 'sat', type: 'raster', source: 'sat' },
          { id: 'fill', type: 'fill', source: 'data', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': ['coalesce', ['get', 'color'], '#f5c542'], 'fill-opacity': 0.3 } },
          { id: 'line', type: 'line', source: 'data', filter: ['in', ['geometry-type'], ['literal', ['Polygon', 'LineString']]], paint: { 'line-color': ['coalesce', ['get', 'color'], '#f5c542'], 'line-width': 2.5 } },
          { id: 'pts', type: 'circle', source: 'data', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': ['coalesce', ['get', 'radius'], 6], 'circle-color': ['coalesce', ['get', 'color'], '#f5c542'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5 } },
          { id: 'me', type: 'circle', source: 'me', paint: { 'circle-radius': 7, 'circle-color': '#2b7bff', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } },
        ],
      },
      center, zoom, attributionControl: { compact: true },
    });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    m.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
    m.on('click', (e) => {
      const f = m.queryRenderedFeatures(e.point, { layers: ['fill', 'pts'] })[0];
      if (f && handlers.current.onFeatureClick) handlers.current.onFeatureClick(f.properties ?? {});
      else handlers.current.onClick?.([e.lngLat.lng, e.lngLat.lat]);
    });
    m.on('moveend', () => handlers.current.onMove?.(m));
    m.on('load', () => handlers.current.onMove?.(m));
    map.current = m;
    (window as unknown as { __map?: MlMap }).__map = m;
    return () => m.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const m = map.current; if (!m) return;
    const apply = () => {
      (m.getSource('data') as GeoJSONSource | undefined)?.setData(data);
      if (fitData && data.features.length) {
        const b = new maplibregl.LngLatBounds();
        for (const f of data.features) {
          const g = f.geometry;
          const pts = g.type === 'Point' ? [g.coordinates] : g.type === 'Polygon' ? g.coordinates[0] : g.type === 'LineString' ? g.coordinates : g.type === 'MultiPolygon' ? g.coordinates.flat(2) : [];
          for (const p of pts as number[][]) b.extend([p[0], p[1]]);
        }
        if (!b.isEmpty()) m.fitBounds(b, { padding: 40, maxZoom: 17, duration: 0 });
      }
    };
    if (m.isStyleLoaded()) apply(); else m.once('load', apply);
  }, [data, fitData]);

  useEffect(() => {
    const m = map.current; if (!m) return;
    const apply = () => (m.getSource('me') as GeoJSONSource | undefined)?.setData(me ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [me.lon, me.lat] } }] } : EMPTY);
    if (m.isStyleLoaded()) apply(); else m.once('load', apply);
  }, [me]);

  return <div ref={el} style={{ width: '100%', height, borderRadius: 8, overflow: 'hidden' }} data-testid="map" />;
}

export const STATUS_COLOR: Record<string, string> = {
  no_deforestation: '#2e9e44', review: '#f0a202', possible_deforestation: '#d62828', pending: '#9aa0a6', error: '#6c757d',
  green: '#2e9e44', yellow: '#f0a202', red: '#d62828', grey: '#9aa0a6',
};
