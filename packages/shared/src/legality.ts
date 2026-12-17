// Legalitäts-Checkliste Peru (Kaffee/Kakao) und Ampellogik.
// Grundlage: "Documento orientador para la diligencia debida de la legalidad del café y cacao en el marco del EUDR"
// (GTM MIDAGRI, RM 0128-2025-MIDAGRI, mit EFI/EII/GIZ, © EFI 2026). Abgleich am 17.12.2026, siehe docs/legalidad-abgleich.md.
// Die Nummern in `ref` entsprechen den Anforderungen des Leitfadens (1.1–7.3).
// EUDR Art. 2 Nr. 40: Landnutzungsrechte, Umwelt, Forstrecht, Rechte Dritter, Arbeitsrecht,
// Menschenrechte, FPIC, Steuern/Korruption/Handel/Zoll.
import type { Crop, Traffic } from './types.js';

export type LegalScope = 'plot' | 'farmer' | 'cooperative';
export type LegalCategory =
  | 'land_use_rights' | 'environment' | 'forestry' | 'third_party_rights' | 'labour'
  | 'human_rights' | 'fpic' | 'tax_trade' | 'data_protection';

/** Bedingungen, unter denen eine Anforderung gilt (alle angegebenen müssen zutreffen). Sonst Ampel "grau". */
export interface AppliesIf {
  /** Parzelle liegt in einem Schutzgebiet (ANP/ACR) */
  insideAnp?: boolean;
  /** Parzelle wird bewässert (nicht Regenfeldbau/secano) */
  irrigated?: boolean;
  crop?: Crop;
  /** Fläche größer als … ha */
  areaHaGt?: number;
  /** Bauer beschäftigt Arbeitskräfte außerhalb der Familie */
  hiresWorkers?: boolean;
}

export interface LegalFacts { insideAnp?: boolean; irrigated?: boolean; crop?: Crop; areaHa?: number; hiresWorkers?: boolean }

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
  appliesIf?: AppliesIf;
  /** Nummer der Anforderung im Documento orientador */
  ref?: string;
  legalBasis: string;
  authority: string;
}

export const PERU_LEGAL_CATALOG: LegalRequirement[] = [
  // ---- 1. Derechos de uso del suelo (eine Option der Gruppe "tenure" genügt) ----
  { code: 'TITULO_PROPIEDAD', ref: '1.1', scope: 'plot', category: 'land_use_rights', anyOfGroup: 'tenure', required: true, legalBasis: 'Código Civil; D.Leg. 1089 (formalización); inscripción SUNARP', authority: 'Ente de formalización del GORE / COFOPRI / SUNARP' },
  { code: 'CONSTANCIA_POSESION', ref: '1.1', scope: 'plot', category: 'land_use_rights', anyOfGroup: 'tenure', required: true, validityMonths: 24, legalBasis: 'Código Civil (posesión); Ley 31145', authority: 'Municipalidad / Agencia Agraria' },
  { code: 'CERTIFICADO_CATASTRAL', ref: '1.1', scope: 'plot', category: 'land_use_rights', anyOfGroup: 'tenure', required: true, legalBasis: 'Ley 28294 (SNCP)', authority: 'Ente de formalización del GORE' },
  { code: 'CONTRATO_ARRENDAMIENTO', ref: '1.2', scope: 'plot', category: 'land_use_rights', anyOfGroup: 'tenure', required: true, legalBasis: 'Código Civil arts. 1666 ss. (escrito o verbal)', authority: 'Partes; legalización Notaría / Juez de Paz' },
  { code: 'CONTRATO_COMODATO', ref: '1.2', scope: 'plot', category: 'land_use_rights', anyOfGroup: 'tenure', required: true, legalBasis: 'Código Civil arts. 1728 ss. (comodato)', authority: 'Partes; legalización Notaría / Juez de Paz' },
  { code: 'CONTRATO_CESION_USO', ref: '1.2', scope: 'plot', category: 'land_use_rights', anyOfGroup: 'tenure', required: true, legalBasis: 'Código Civil; cesión en uso / concesión', authority: 'Titular del predio / Estado' },
  { code: 'CCUSAF', ref: '1.3 / 2.2', scope: 'plot', category: 'forestry', anyOfGroup: 'tenure', required: true, legalBasis: 'Ley 29763 y reglamentos: Contrato de Cesión en Uso para Sistemas Agroforestales (tierras forestales/protección, hasta 100 ha, 40 años)', authority: 'ARFFS del GORE / SERFOR' },
  { code: 'TITULO_COMUNIDAD_NATIVA', ref: '1.3', scope: 'plot', category: 'third_party_rights', anyOfGroup: 'tenure', required: true, legalBasis: 'D.L. 22175 (CC.NN.); Ley 24656/24657 (CC.CC.); Convenio 169 OIT', authority: 'GORE / DRA' },
  { code: 'ACTA_COMUNAL_USO', ref: '1.4', scope: 'plot', category: 'third_party_rights', anyOfGroup: 'tenure', required: true, legalBasis: 'Estatuto comunal; acuerdo en libro de actas (opcional formalizado como arrendamiento)', authority: 'Asamblea comunal' },
  { code: 'CONSTANCIA_PERTENENCIA_COMUNIDAD', ref: '1.4', scope: 'farmer', category: 'third_party_rights', required: false, legalBasis: 'Certificación de pertenencia emitida por la autoridad interna de la comunidad', authority: 'Junta directiva comunal' },

  // ---- 2. Protección del medio ambiente / forestal ----
  { code: 'SERNANP_ANP', ref: '2.1', scope: 'plot', category: 'environment', required: true, automatic: true, legalBasis: 'Ley 26834 (ANP); fuera de ANP, o dentro con acuerdo de conservación y Plan Maestro', authority: 'SERNANP' },
  { code: 'ACUERDO_CONSERVACION_ANP', ref: '2.1', scope: 'plot', category: 'environment', required: true, appliesIf: { insideAnp: true }, legalBasis: 'Ley 26834; acuerdo de conservación firmado por la jefatura del ANP; Plan Maestro', authority: 'Jefatura ANP (SERNANP)' },
  { code: 'GEOSERFOR_ZONIFICACION', ref: '2.2 / 2.11', scope: 'plot', category: 'forestry', required: true, automatic: true, legalBasis: 'Ley 29763; zonificación forestal; bosques de producción permanente / concesiones (salvo CCUSAF)', authority: 'SERFOR (GEOSERFOR)' },
  { code: 'DECLARACION_AGROQUIMICOS_RESIDUOS', ref: '2.3 / 2.7', scope: 'farmer', category: 'environment', required: true, validityMonths: 12, legalBasis: 'Solo plaguicidas registrados SENASA; manejo de envases y residuos: DTA (≤ 5 ha) o Plan de Minimización y Manejo (RGASAR, D.S. 006-2024-MIDAGRI, art. 86)', authority: 'SENASA / MIDAGRI' },
  { code: 'LICENCIA_USO_AGUA', ref: '2.4', scope: 'plot', category: 'environment', required: true, appliesIf: { irrigated: true }, legalBasis: 'Ley 29338 (Recursos Hídricos): licencia o permiso de uso de agua; no aplica en secano', authority: 'ANA / ALA' },
  { code: 'FAJA_MARGINAL', ref: '2.5', scope: 'plot', category: 'environment', required: false, automatic: true, legalBasis: 'Ley 29338; fajas marginales intangibles (sin cultivo)', authority: 'ANA' },
  { code: 'AUTORIZACION_VERTIMIENTO', ref: '2.6', scope: 'farmer', category: 'environment', required: false, appliesIf: { crop: 'coffee' }, legalBasis: 'Ley 29338: autorización de vertimiento de aguas mieles del beneficio húmedo (solo café, si vierte a cuerpos de agua)', authority: 'ANA' },
  { code: 'CAMBIO_USO_AUTORIZADO', ref: '2.10 / 2.11', scope: 'plot', category: 'forestry', required: false, legalBasis: 'Ley 29763 (mod. Ley 31973): autorización de cambio de uso en predios privados / adjudicación en tierras públicas', authority: 'ARFFS del GORE / SERFOR' },
  { code: 'IGA_FICHA_TECNICA', ref: '2.12', scope: 'plot', category: 'environment', required: true, appliesIf: { areaHaGt: 10 }, legalBasis: 'RGASAR (D.S. 006-2024-MIDAGRI); R.M. 00347-2024-MINAM (listado SEIA): FTA > 10–50 ha; DIA/EIA-sd/EIA-d > 50 ha; hasta 10 ha DTA (en formulación)', authority: 'MIDAGRI (DGAAA)' },
  { code: 'IGA_DIA_EIA', ref: '2.12', scope: 'plot', category: 'environment', required: true, appliesIf: { areaHaGt: 50 }, legalBasis: 'R.M. 00347-2024-MINAM; Ley 27446 (SEIA): DIA, EIA-sd o EIA-d; PAMA para actividad en curso', authority: 'MIDAGRI (DGAAA) / SENACE' },

  // ---- 3. Derechos de terceros ----
  { code: 'PATRIMONIO_CULTURAL', ref: '3.1', scope: 'plot', category: 'third_party_rights', required: false, automatic: true, legalBasis: 'Ley 28296 (Patrimonio Cultural de la Nación): sin afectar sitios arqueológicos', authority: 'Ministerio de Cultura' },

  // ---- 4./5. Laboral y derechos humanos ----
  { code: 'DECLARACION_LABORAL', ref: '4.x / 5.2–5.5', scope: 'farmer', category: 'labour', required: true, validityMonths: 12, legalBasis: 'Ley 31110 y D.S. 005-2021-MIDAGRI (régimen laboral agrario); sin menores de 18 años en labores agrícolas; sin trabajo forzoso; Ley 27942 (hostigamiento sexual)', authority: 'MTPE / SUNAFIL' },
  { code: 'REGISTRO_TRABAJADORES', ref: '4.1 / 4.3 / 5.2', scope: 'farmer', category: 'labour', required: true, validityMonths: 12, appliesIf: { hiresWorkers: true }, legalBasis: 'Ley 31110; TUO D.Leg. 728 (D.S. 003-97-TR): contratos (escritos si son a plazo), remuneración ≥ RMV, lista de trabajadores con edades', authority: 'MTPE / SUNAFIL' },
  { code: 'SEGURO_TRABAJADORES', ref: '4.4 / 4.5', scope: 'farmer', category: 'labour', required: true, validityMonths: 12, appliesIf: { hiresWorkers: true }, legalBasis: 'Ley 31110: EsSalud agrario o SIS; Seguro Vida Ley (D.Leg. 688); Ley 29783 (SST)', authority: 'EsSalud / SUNAFIL' },

  // ---- Productor: identidad, registro, EUDR, datos ----
  { code: 'DNI', scope: 'farmer', category: 'tax_trade', required: true, legalBasis: 'Ley 26497 (RENIEC)', authority: 'RENIEC' },
  { code: 'PADRON_PRODUCTORES', scope: 'farmer', category: 'land_use_rights', required: false, legalBasis: 'Padrón de Productores Agrarios (PPA), D.Leg. 1750', authority: 'MIDAGRI' },
  { code: 'DECLARACION_JURADA_NO_DEFORESTACION', scope: 'farmer', category: 'environment', required: true, validityMonths: 12, legalBasis: 'EUDR Art. 3 y 9; práctica de cooperativas', authority: 'Productor' },
  { code: 'CONSENTIMIENTO_DATOS', scope: 'farmer', category: 'data_protection', required: true, legalBasis: 'Ley 29733 y D.S. 016-2024-JUS; RGPD art. 6, 7', authority: 'ANPD (MINJUSDH)' },

  // ---- Cooperativa / exportador (5., 6., 7.) ----
  { code: 'RUC_ACTIVO', ref: '7.1', scope: 'cooperative', category: 'tax_trade', required: true, validityMonths: 12, legalBasis: 'D.Leg. 943 (RUC); Código Tributario: RUC activo y habido, obligaciones tributarias al día', authority: 'SUNAT' },
  { code: 'PARTIDA_REGISTRAL', scope: 'cooperative', category: 'tax_trade', required: true, legalBasis: 'Ley General de Cooperativas (D.S. 074-90-TR)', authority: 'SUNARP' },
  { code: 'CERTIFICADO_EXPORTADOR', ref: '7.2', scope: 'cooperative', category: 'tax_trade', required: false, validityMonths: 12, legalBasis: 'Ley General de Aduanas (D.Leg. 1053); certificado fitosanitario SENASA por embarque', authority: 'SUNAT-Aduanas / SENASA' },
  { code: 'POLITICA_ANTICORRUPCION', ref: '7.3', scope: 'cooperative', category: 'tax_trade', required: true, validityMonths: 24, legalBasis: 'Sin corrupción, fraude ni conflictos de interés en la cadena; Código Penal; Ley 30424 (responsabilidad de personas jurídicas)', authority: 'Cooperativa / Exportador' },
  { code: 'POLITICA_LABORAL_COOP', ref: '4.x / 5.2–5.5', scope: 'cooperative', category: 'labour', required: true, validityMonths: 24, legalBasis: 'Ley 31110; Ley 29783 (SST); Ley 27942 (hostigamiento sexual); prohibición de trabajo infantil y forzoso', authority: 'MTPE / SUNAFIL' },
  { code: 'POLITICA_DDHH_CLPI', ref: '3.x / 5.1', scope: 'cooperative', category: 'fpic', required: false, legalBasis: 'Convenio 169 OIT; Ley 29785 (consulta previa); acuerdos con comunidades', authority: 'Ministerio de Cultura' },
];

/** Gilt die Anforderung unter diesen Umständen? Unbekannte Fakten zählen als "gilt nicht" – außer insideAnp/areaHaGt, die aus Geodaten kommen. */
export function applies(r: LegalRequirement, f: LegalFacts = {}): boolean {
  const c = r.appliesIf;
  if (!c) return true;
  if (c.insideAnp !== undefined && Boolean(f.insideAnp) !== c.insideAnp) return false;
  if (c.irrigated !== undefined && Boolean(f.irrigated) !== c.irrigated) return false;
  if (c.hiresWorkers !== undefined && Boolean(f.hiresWorkers) !== c.hiresWorkers) return false;
  if (c.crop !== undefined && f.crop !== undefined && f.crop !== c.crop) return false;
  if (c.areaHaGt !== undefined && !((f.areaHa ?? 0) > c.areaHaGt)) return false;
  return true;
}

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
export function scopeTraffic(scope: LegalScope, docs: LegalDocState[], catalog = PERU_LEGAL_CATALOG, now = new Date(), facts: LegalFacts = {}): { overall: Traffic; items: { code: string; traffic: Traffic; required: boolean; ref?: string }[] } {
  // Nicht zutreffende Anforderungen (z. B. Wasserlizenz bei Regenfeldbau) erscheinen grau und zählen nicht
  const reqs = catalog.filter((r) => r.scope === scope).map((r) => (applies(r, facts) ? r : { ...r, required: false, notApplicable: true }));
  const byCode = new Map(docs.map((d) => [d.requirementCode, d]));
  const items = reqs.map((r) => ({ code: r.code, traffic: 'notApplicable' in r ? 'grey' as Traffic : docTraffic(byCode.get(r.code), now), required: r.required, ref: r.ref }));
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
