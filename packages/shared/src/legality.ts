// Legalitäts-Checkliste Peru (Kaffee/Kakao) und Ampellogik.
// Grundlage: Auftrag + "Documento orientador para la diligencia debida de la legalidad del café y cacao
// en el marco del EUDR" (GTM MIDAGRI/EFI 2026). Der Volltext war beim Bau nicht abrufbar; der Katalog ist
// deshalb als Daten angelegt (Tabelle legal_requirements) und kann von der Kooperative angepasst werden.
// EUDR Art. 2 Nr. 40: Landnutzungsrechte, Umwelt, Forstrecht, Rechte Dritter, Arbeitsrecht,
// Menschenrechte, FPIC, Steuern/Korruption/Handel/Zoll.
import type { Traffic } from './types.js';

export type LegalScope = 'plot' | 'farmer' | 'cooperative';
export type LegalCategory =
  | 'land_use_rights' | 'environment' | 'forestry' | 'third_party_rights' | 'labour'
  | 'human_rights' | 'fpic' | 'tax_trade' | 'data_protection';

export interface LegalRequirement {
  code: string;
  scope: LegalScope;
  category: LegalCategory;
  /** Gruppen, von denen eine genügt (z. B. Landtitel ODER Besitzbescheinigung ODER Pachtvertrag) */
  anyOfGroup?: string;
  required: boolean;
  /** Läuft ab? Standard-Gültigkeit in Monaten, wenn das Dokument kein eigenes Ablaufdatum hat */
  validityMonths?: number | null;
  /** automatisch prüfbar über Geodaten (GEOSERFOR, SERNANP) */
  automatic?: boolean;
  legalBasis: string;
  authority: string;
}

export const PERU_LEGAL_CATALOG: LegalRequirement[] = [
  // Tenencia (eine der Optionen genügt)
  { code: 'TITULO_PROPIEDAD', scope: 'plot', category: 'land_use_rights', anyOfGroup: 'tenure', required: true, legalBasis: 'Código Civil; D.Leg. 1089; SUNARP', authority: 'SUNARP / COFOPRI / GORE' },
  { code: 'CONSTANCIA_POSESION', scope: 'plot', category: 'land_use_rights', anyOfGroup: 'tenure', required: true, validityMonths: 24, legalBasis: 'Ley 31145; D.S. 014-2022-MIDAGRI', authority: 'Municipalidad / Agencia Agraria / GORE' },
  { code: 'CERTIFICADO_CATASTRAL', scope: 'plot', category: 'land_use_rights', anyOfGroup: 'tenure_support', required: false, legalBasis: 'Ley 28294 (SNCP)', authority: 'GORE / COFOPRI' },
  { code: 'CONTRATO_ARRENDAMIENTO', scope: 'plot', category: 'land_use_rights', anyOfGroup: 'tenure', required: true, legalBasis: 'Código Civil arts. 1666 ss.', authority: 'Notaría / Juez de Paz' },
  { code: 'CONTRATO_CESION_USO', scope: 'plot', category: 'land_use_rights', anyOfGroup: 'tenure', required: true, legalBasis: 'Código Civil (comodato)', authority: 'Notaría / Juez de Paz' },
  { code: 'CCUSAF', scope: 'plot', category: 'forestry', anyOfGroup: 'tenure', required: true, legalBasis: 'Ley 29763, D.S. 020-2015-MINAGRI (Contrato de Cesión en Uso para Sistemas Agroforestales)', authority: 'SERFOR / ARFFS' },
  { code: 'TITULO_COMUNIDAD_NATIVA', scope: 'plot', category: 'third_party_rights', anyOfGroup: 'tenure', required: true, legalBasis: 'D.L. 22175; Convenio 169 OIT', authority: 'GORE / DRA' },
  { code: 'ACTA_COMUNAL_USO', scope: 'plot', category: 'third_party_rights', required: false, legalBasis: 'Estatuto comunal; Ley 24656/24657', authority: 'Asamblea comunal' },
  // Geodaten-Abgleich (automatisch)
  { code: 'GEOSERFOR_ZONIFICACION', scope: 'plot', category: 'forestry', required: true, automatic: true, legalBasis: 'Ley 29763; zonificación forestal; bosques de producción permanente', authority: 'SERFOR (GEOSERFOR)' },
  { code: 'SERNANP_ANP', scope: 'plot', category: 'environment', required: true, automatic: true, legalBasis: 'Ley 26834 (Áreas Naturales Protegidas)', authority: 'SERNANP' },
  { code: 'CAMBIO_USO_AUTORIZADO', scope: 'plot', category: 'forestry', required: false, legalBasis: 'Ley 29763 art. 38 (autorización de cambio de uso)', authority: 'ARFFS / SERFOR' },
  // Productor
  { code: 'DNI', scope: 'farmer', category: 'tax_trade', required: true, legalBasis: 'Ley 26497 (RENIEC)', authority: 'RENIEC' },
  { code: 'PADRON_PRODUCTORES', scope: 'farmer', category: 'land_use_rights', required: false, legalBasis: 'Padrón de Productores Agrarios (PPA), D.Leg. 1750', authority: 'MIDAGRI' },
  { code: 'DECLARACION_JURADA_NO_DEFORESTACION', scope: 'farmer', category: 'environment', required: true, validityMonths: 12, legalBasis: 'EUDR Art. 9; práctica de cooperativas', authority: 'Productor' },
  { code: 'DECLARACION_LABORAL', scope: 'farmer', category: 'labour', required: true, validityMonths: 12, legalBasis: 'Ley 31110 (Régimen laboral agrario); Ley 28992 / D.S. 003-2010-MIMDES (trabajo infantil peligroso)', authority: 'MTPE / SUNAFIL' },
  { code: 'CONSENTIMIENTO_DATOS', scope: 'farmer', category: 'data_protection', required: true, legalBasis: 'Ley 29733 y D.S. 016-2024-JUS; RGPD art. 6, 7', authority: 'ANPD (MINJUSDH)' },
  // Kooperative
  { code: 'RUC_ACTIVO', scope: 'cooperative', category: 'tax_trade', required: true, validityMonths: 12, legalBasis: 'D.Leg. 943 (RUC)', authority: 'SUNAT' },
  { code: 'PARTIDA_REGISTRAL', scope: 'cooperative', category: 'tax_trade', required: true, legalBasis: 'Ley General de Cooperativas (D.S. 074-90-TR)', authority: 'SUNARP' },
  { code: 'POLITICA_LABORAL_COOP', scope: 'cooperative', category: 'labour', required: true, validityMonths: 24, legalBasis: 'Ley 31110; Ley 29783 (SST)', authority: 'MTPE / SUNAFIL' },
  { code: 'POLITICA_DDHH_CLPI', scope: 'cooperative', category: 'fpic', required: false, legalBasis: 'Ley 29785 (Consulta previa); Convenio 169 OIT', authority: 'Ministerio de Cultura' },
  { code: 'CERTIFICADO_EXPORTADOR', scope: 'cooperative', category: 'tax_trade', required: false, validityMonths: 12, legalBasis: 'Ley General de Aduanas', authority: 'SUNAT-Aduanas' },
];

export interface LegalDocState {
  requirementCode: string;
  status: 'missing' | 'uploaded' | 'verified' | 'rejected';
  expiresAt?: string | null; // ISO-Datum
}

export const EXPIRY_WARN_DAYS = 60;

export function docTraffic(doc: LegalDocState | undefined, now = new Date()): Traffic {
  if (!doc || doc.status === 'missing' || doc.status === 'rejected') return 'red';
  if (doc.expiresAt) {
    const days = (new Date(doc.expiresAt).getTime() - now.getTime()) / 86_400_000;
    if (days < 0) return 'red';
    if (days < EXPIRY_WARN_DAYS) return 'yellow';
  }
  return doc.status === 'verified' ? 'green' : 'yellow';
}

/**
 * Ampel für einen Bereich (Parzelle, Bauer oder Kooperative).
 * Pflichtgruppen (anyOfGroup): die beste Ampel innerhalb der Gruppe zählt.
 * Gesamt = schlechteste Ampel aller Pflichtpunkte.
 */
export function scopeTraffic(scope: LegalScope, docs: LegalDocState[], catalog = PERU_LEGAL_CATALOG, now = new Date()): { overall: Traffic; items: { code: string; traffic: Traffic; required: boolean }[] } {
  const reqs = catalog.filter((r) => r.scope === scope);
  const byCode = new Map(docs.map((d) => [d.requirementCode, d]));
  const items = reqs.map((r) => ({ code: r.code, traffic: docTraffic(byCode.get(r.code), now), required: r.required }));
  const rank: Record<Traffic, number> = { green: 0, grey: 1, yellow: 2, red: 3 };
  const groups = new Map<string, Traffic>();
  let worst: Traffic = 'green';
  for (const r of reqs) {
    if (!r.required) continue;
    const t = items.find((i) => i.code === r.code)!.traffic;
    if (r.anyOfGroup) {
      const cur = groups.get(r.anyOfGroup);
      if (!cur || rank[t] < rank[cur]) groups.set(r.anyOfGroup, t);
    } else if (rank[t] > rank[worst]) worst = t;
  }
  for (const t of groups.values()) if (rank[t] > rank[worst]) worst = t;
  return { overall: worst, items };
}

/** Risikobild einer Kooperative: Anteile der Ampeln über alle Parzellen/Bauern. */
export function riskPicture(traffics: Traffic[]): Record<Traffic, number> & { total: number; score: number } {
  const r = { green: 0, yellow: 0, red: 0, grey: 0, total: traffics.length, score: 0 };
  for (const t of traffics) r[t]++;
  r.score = r.total ? Math.round((100 * (r.green + 0.5 * r.yellow)) / r.total) : 0;
  return r;
}
