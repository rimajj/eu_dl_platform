// Risikobewertung pro Lieferung nach Art. 10 EUDR, Risikominderung nach Art. 11.
// Peru ist Land mit Standardrisiko: volle Bewertung, keine vereinfachte Sorgfaltspflicht.
import type { DeforestationStatus, Traffic } from './types.js';

export interface ShipmentPlotFacts {
  plotCode: string;
  ruleErrors: number;
  deforestation: DeforestationStatus;
  deforestationApprovedAfterReview: boolean;
  legality: Traffic;
  protectedAreaOverlap: boolean;
  indigenousTerritoryOverlap: boolean;
}

export interface Art10Criterion {
  code: string; // z. B. "10.2.a"
  title: string;
  finding: string;
  risk: 'negligible' | 'low' | 'medium' | 'high';
}

export interface ShipmentRisk {
  countryRisk: 'standard';
  criteria: Art10Criterion[];
  conclusion: 'negligible' | 'not_negligible';
  blockingPlots: string[];
  mitigation: string[]; // Art. 11 Maßnahmen
}

/** Kriterien Art. 10 Abs. 2 (Auswahl, auf Kaffee/Kakao aus Peru bezogen). */
export function assessShipment(plots: ShipmentPlotFacts[], ctx: { supplyChainSteps: number; mixingWithUnknown: boolean; country?: string }): ShipmentRisk {
  const blocking: string[] = [];
  const crit: Art10Criterion[] = [];
  const n = plots.length;
  const defo = plots.filter((p) => p.deforestation === 'possible_deforestation' || (p.deforestation === 'review' && !p.deforestationApprovedAfterReview));
  const pending = plots.filter((p) => p.deforestation === 'pending' || p.deforestation === 'error');
  const legalRed = plots.filter((p) => p.legality === 'red');
  const legalYellow = plots.filter((p) => p.legality === 'yellow');
  const geomBad = plots.filter((p) => p.ruleErrors > 0);
  const anp = plots.filter((p) => p.protectedAreaOverlap);
  const indig = plots.filter((p) => p.indigenousTerritoryOverlap);
  for (const p of [...defo, ...pending, ...legalRed, ...geomBad, ...anp]) if (!blocking.includes(p.plotCode)) blocking.push(p.plotCode);

  crit.push({ code: '10.2.a', title: 'Risikoeinstufung des Landes (Art. 29)', finding: 'Peru: Standardrisiko', risk: 'medium' });
  crit.push({ code: '10.2.b', title: 'Wälder im Erzeugungsgebiet', finding: `${n} Parzellen in Regionen mit tropischem Bergwald (Selva Alta)`, risk: 'medium' });
  crit.push({ code: '10.2.c', title: 'Indigene Völker / Rechte Dritter', finding: indig.length ? `${indig.length} Parzellen überlappen Comunidad-Nativa-Gebiete` : 'Keine Überlappung mit bekannten indigenen Territorien', risk: indig.length ? 'medium' : 'low' });
  crit.push({ code: '10.2.d', title: 'Konsultation / Ansprüche indigener Völker', finding: indig.length ? 'Nachweis Acta comunal / CLPI erforderlich' : 'Keine bekannten Ansprüche', risk: indig.length ? 'medium' : 'low' });
  crit.push({ code: '10.2.e', title: 'Entwaldung / Waldschädigung im Land/Gebiet', finding: `Satellitenprüfung: ${n - defo.length - pending.length} ohne Befund, ${defo.length} offen/positiv, ${pending.length} ausstehend`, risk: defo.length || pending.length ? 'high' : 'negligible' });
  crit.push({ code: '10.2.i', title: 'Komplexität der Lieferkette', finding: `${ctx.supplyChainSteps} Verarbeitungsschritte; Vermischung mit unbekannter Herkunft: ${ctx.mixingWithUnknown ? 'ja' : 'nein'}`, risk: ctx.mixingWithUnknown ? 'high' : 'low' });
  crit.push({ code: '10.2.j', title: 'Umgehung / Vermischung', finding: ctx.mixingWithUnknown ? 'Vermischung festgestellt' : 'Jede Charge mit vollständiger Parzellenliste', risk: ctx.mixingWithUnknown ? 'high' : 'negligible' });
  crit.push({ code: '10.2.n', title: 'Ergänzende Informationen zur Legalität', finding: `Legalität: ${legalRed.length} rot, ${legalYellow.length} gelb`, risk: legalRed.length ? 'high' : legalYellow.length ? 'medium' : 'low' });
  crit.push({ code: '10.2.(geo)', title: 'Qualität der Geolokalisierung', finding: geomBad.length ? `${geomBad.length} Parzellen mit Geometriefehlern` : 'Alle Geometrien geprüft', risk: geomBad.length ? 'high' : 'negligible' });
  crit.push({ code: '10.2.(anp)', title: 'Schutzgebiete', finding: anp.length ? `${anp.length} Parzellen in Schutzgebieten (SERNANP/WDPA)` : 'Keine Überschneidung', risk: anp.length ? 'high' : 'negligible' });

  const mitigation: string[] = [];
  if (defo.length) mitigation.push('Art. 11.1.a/b: Feldbesuch und Fotodokumentation für Parzellen mit Befund; Ausschluss bis zur Freigabe.');
  if (pending.length) mitigation.push('Satellitenprüfung abschließen, bevor die DDS eingereicht wird.');
  if (legalRed.length || legalYellow.length) mitigation.push('Art. 11.1.a: Fehlende/ablaufende Legalitätsdokumente nachfordern.');
  if (indig.length) mitigation.push('Art. 11.1.a: Acta comunal / Nachweis der Zustimmung (CLPI) einholen.');
  if (ctx.mixingWithUnknown) mitigation.push('Art. 11.1.c: Charge trennen; keine Ware unbekannter Herkunft beimischen.');

  const anyHigh = crit.some((c) => c.risk === 'high');
  return { countryRisk: 'standard', criteria: crit, conclusion: anyHigh || blocking.length ? 'not_negligible' : 'negligible', blockingPlots: blocking, mitigation };
}
