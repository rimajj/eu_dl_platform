// Daten einer Lieferung (Lot) zusammenstellen: Parzellen, Prüfstatus, Legalität, GeoJSON, Risikobewertung.
import {
  assessShipment, buildEuGeoJson, checkEuGeoJson, circleForArea, type DeforestationStatus, type EuPlot, type ShipmentPlotFacts, type Traffic,
} from '@chacra/shared';
import type { FeatureCollection } from 'geojson';
import type { Tx } from '../db.js';
import { recomputePlot } from './legality.js';

export interface LotBundle {
  lot: Record<string, any>;
  plots: (ShipmentPlotFacts & { id: string; farmerId: string; farmer: string; areaHa: number; crop: string; geometry: any; village: string | null; checkDate: string | null; datasets: any })[];
  geojson: FeatureCollection;
  geojsonErrors: string[];
  risk: ReturnType<typeof assessShipment>;
  consentMissing: { farmerId: string; farmer: string }[];
  steps: number;
}

/** Ermittelt die Anzahl Verarbeitungsschritte vom Lot bis zu den Annahmen. */
async function depth(t: Tx, kind: string, id: string, seen = new Set<string>()): Promise<number> {
  if (seen.has(id)) return 0;
  seen.add(id);
  const src = (await t.query('SELECT source_kind, source_id FROM trace_links WHERE target_kind=$1 AND target_id=$2', [kind, id])).rows;
  if (!src.length) return 0;
  let d = 0;
  for (const s of src) d = Math.max(d, s.source_kind === 'reception' ? 1 : 1 + (await depth(t, 'process', s.source_id, seen)));
  return d;
}

export async function loadLotBundle(t: Tx, lotId: string, opts: { anonymize?: boolean } = {}): Promise<LotBundle | null> {
  const lot = (await t.query(`SELECT l.*, o.name AS org_name, o.ruc, o.synthetic FROM lots l JOIN organizations o ON o.id = l.org_id WHERE l.id=$1`, [lotId])).rows[0];
  if (!lot) return null;
  const rows = (await t.query(`SELECT p.id, p.code, p.crop, p.farmer_id, f.first_name || ' ' || f.last_name AS farmer, v.name AS village,
      coalesce(p.measured_area_ha, p.declared_area_ha, 0)::float AS area_ha, p.declared_area_ha, ST_AsGeoJSON(p.geom, 7)::json AS geometry,
      coalesce(jsonb_array_length(jsonb_path_query_array(pi.issues, '$[*] ? (@.severity == "error")')), 1) AS rule_errors,
      dc.status AS defo, dc.created_at AS check_date, dc.datasets, pl.traffic AS legality,
      EXISTS (SELECT 1 FROM review_cases rc WHERE rc.plot_id = p.id AND rc.check_id = dc.id AND rc.state = 'approved') AS approved,
      (EXISTS (SELECT 1 FROM reference_areas r WHERE r.kind IN ('anp','acr') AND ST_Intersects(r.geom, p.geom))
        AND NOT EXISTS (SELECT 1 FROM legal_documents d WHERE d.plot_id = p.id AND d.requirement_code = 'ACUERDO_CONSERVACION_ANP' AND d.status = 'verified'
          AND d.deleted_at IS NULL AND (d.expires_at IS NULL OR d.expires_at > now()))) AS anp,
      EXISTS (SELECT 1 FROM reference_areas r WHERE r.kind IN ('comunidad_nativa','reserva_indigena') AND ST_Intersects(r.geom, p.geom)) AS indig,
      EXISTS (SELECT 1 FROM consents c WHERE c.farmer_id = p.farmer_id AND c.purpose = 'eudr_dds' AND c.revoked_at IS NULL) AS consent
    FROM plots p JOIN farmers f ON f.id = p.farmer_id LEFT JOIN villages v ON v.id = f.village_id
    LEFT JOIN plot_issues pi ON pi.plot_id = p.id
    LEFT JOIN LATERAL (SELECT id, status, created_at, datasets FROM deforestation_checks d WHERE d.plot_id = p.id ORDER BY created_at DESC LIMIT 1) dc ON true
    LEFT JOIN plot_legality pl ON pl.plot_id = p.id
    WHERE p.id = ANY($1) ORDER BY p.code`, [lot.plot_ids])).rows;
  for (const r of rows) if (!r.legality) r.legality = await recomputePlot(t, r.id);
  const plots = rows.map((r) => ({
    id: r.id, plotCode: r.code, farmerId: r.farmer_id, farmer: r.farmer, village: r.village, areaHa: r.area_ha, crop: r.crop, geometry: r.geometry,
    ruleErrors: Number(r.rule_errors), deforestation: (r.defo ?? 'pending') as DeforestationStatus, deforestationApprovedAfterReview: r.approved,
    legality: r.legality as Traffic, protectedAreaOverlap: r.anp, indigenousTerritoryOverlap: r.indig, checkDate: r.check_date, datasets: r.datasets,
  }));
  const euPlots: EuPlot[] = plots.filter((p) => p.geometry).map((p) => ({
    plotCode: p.plotCode, producerName: p.farmer, productionPlace: [p.village, p.plotCode].filter(Boolean).join(' – '), areaHa: p.areaHa,
    // Punkte über 4 ha würden abgelehnt – das verhindern die Prüfregeln vorher; hier keine stille Umwandlung
    geometry: p.geometry,
  }));
  const geojson = buildEuGeoJson(euPlots, { anonymizeProducer: opts.anonymize });
  const steps = await depth(t, 'lot', lotId);
  const risk = assessShipment(plots, { supplyChainSteps: steps, mixingWithUnknown: false });
  const consentMissing = rows.filter((r) => !r.consent).map((r) => ({ farmerId: r.farmer_id, farmer: r.farmer }))
    .filter((x, i, arr) => arr.findIndex((y) => y.farmerId === x.farmerId) === i);
  return { lot, plots, geojson, geojsonErrors: checkEuGeoJson(geojson), risk, consentMissing, steps };
}

export { circleForArea };
