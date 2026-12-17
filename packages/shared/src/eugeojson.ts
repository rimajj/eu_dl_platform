// EU-konformes GeoJSON pro Lieferung (RFC 7946, Properties nach EUDR-API "GeoJSON File Description").
import type { Feature, FeatureCollection } from 'geojson';
import { roundGeometry } from './geo.js';
import type { Geometry } from './types.js';

export interface EuPlot {
  plotCode: string;
  producerName: string;
  productionPlace: string;
  areaHa: number;
  geometry: Geometry;
}

export const EU_GEOJSON_MAX_BYTES = 25 * 1024 * 1024;

/**
 * Baut die FeatureCollection. Punkt-Parzellen bekommen "Area" (sonst setzt TRACES 4 ha an).
 * Koordinaten werden auf 6 Nachkommastellen gerundet (TRACES kürzt ohnehin auf 6).
 */
export function buildEuGeoJson(plots: EuPlot[], opts: { anonymizeProducer?: boolean } = {}): FeatureCollection {
  const features: Feature[] = plots.map((p) => ({
    type: 'Feature',
    properties: {
      ProducerName: opts.anonymizeProducer ? p.plotCode : p.producerName,
      ProducerCountry: 'PE',
      ProductionPlace: p.productionPlace || p.plotCode,
      Area: Math.round(p.areaHa * 10_000) / 10_000,
    },
    geometry: roundGeometry(p.geometry, 6),
  }));
  return { type: 'FeatureCollection', features };
}

/** Prüft die Ausgabe gegen die EU-Regeln, bevor sie hochgeladen wird. */
export function checkEuGeoJson(fc: FeatureCollection): string[] {
  const errors: string[] = [];
  const allowed = new Set(['Point', 'MultiPoint', 'Polygon', 'MultiPolygon', 'GeometryCollection']);
  fc.features.forEach((f, i) => {
    if (!f.geometry || !allowed.has(f.geometry.type)) errors.push(`feature ${i}: geometry type ${f.geometry?.type}`);
    if (f.geometry?.type === 'Polygon' && f.geometry.coordinates.length > 1) errors.push(`feature ${i}: polygon with holes`);
    const area = (f.properties as { Area?: number })?.Area;
    if (f.geometry?.type === 'Point' && area != null && area > 4) errors.push(`feature ${i}: point for plot > 4 ha`);
    if ((f.properties as { ProducerCountry?: string })?.ProducerCountry?.length !== 2) errors.push(`feature ${i}: ProducerCountry`);
  });
  if (new TextEncoder().encode(JSON.stringify(fc)).length > EU_GEOJSON_MAX_BYTES) errors.push('size > 25 MB');
  return errors;
}

/** Base64 für das Feld geometryGeojson der DDS. */
export function toBase64Geojson(fc: FeatureCollection): string {
  const json = JSON.stringify(fc);
  if (typeof Buffer !== 'undefined') return Buffer.from(json, 'utf8').toString('base64');
  return btoa(unescape(encodeURIComponent(json)));
}
