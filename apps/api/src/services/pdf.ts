// PDF-Ausgaben: Steckbrief pro Parzelle, Risikobewertung pro Lieferung. Ohne externe Dienste (pdfkit).
import PDFDocument from 'pdfkit';
import { t as tr, type Locale } from '@chacra/shared';
import type { LotBundle } from './lots.js';

function collect(doc: PDFKit.PDFDocument): Promise<Buffer> {
  const chunks: Buffer[] = [];
  return new Promise((res, rej) => { doc.on('data', (c: Buffer) => chunks.push(c)); doc.on('end', () => res(Buffer.concat(chunks))); doc.on('error', rej); doc.end(); });
}

type Labels = Record<string, string>;
const L: Record<'es' | 'en' | 'de', Labels> = {
  es: { sheet: 'Ficha de parcela', farmer: 'Productor', crop: 'Cultivo', area: 'Área', declared: 'declarada', measured: 'medida', planted: 'Año de siembra', agro: 'Sistema agroforestal', yes: 'sí', no: 'no', geometry: 'Geolocalización', checks: 'Análisis de deforestación', rules: 'Validación de datos', legal: 'Legalidad', none: 'Sin observaciones', generated: 'Generado', risk: 'Evaluación de riesgo (Art. 10 y 11, Reglamento UE 2023/1115)', lot: 'Lote', weight: 'Peso neto', plots: 'Parcelas', conclusion: 'Conclusión', negligible: 'Riesgo insignificante', not_negligible: 'Riesgo NO insignificante – no presentar DDS sin mitigar', mitigation: 'Medidas de mitigación (Art. 11)', blocking: 'Parcelas que bloquean', country: 'País', synthetic: 'DATOS SINTÉTICOS – SOLO DEMOSTRACIÓN', dataset: 'Datos usados' },
  en: { sheet: 'Plot fact sheet', farmer: 'Producer', crop: 'Crop', area: 'Area', declared: 'declared', measured: 'measured', planted: 'Planting year', agro: 'Agroforestry', yes: 'yes', no: 'no', geometry: 'Geolocation', checks: 'Deforestation analysis', rules: 'Data validation', legal: 'Legality', none: 'No findings', generated: 'Generated', risk: 'Risk assessment (Art. 10 and 11, Regulation (EU) 2023/1115)', lot: 'Lot', weight: 'Net weight', plots: 'Plots', conclusion: 'Conclusion', negligible: 'Negligible risk', not_negligible: 'Risk NOT negligible – do not submit DDS without mitigation', mitigation: 'Mitigation measures (Art. 11)', blocking: 'Blocking plots', country: 'Country', synthetic: 'SYNTHETIC DATA – DEMO ONLY', dataset: 'Datasets used' },
  de: { sheet: 'Parzellen-Steckbrief', farmer: 'Erzeuger', crop: 'Kultur', area: 'Fläche', declared: 'angegeben', measured: 'gemessen', planted: 'Pflanzjahr', agro: 'Agroforst', yes: 'ja', no: 'nein', geometry: 'Geolokalisierung', checks: 'Entwaldungsprüfung', rules: 'Datenprüfung', legal: 'Legalität', none: 'Keine Befunde', generated: 'Erstellt', risk: 'Risikobewertung (Art. 10 und 11, VO (EU) 2023/1115)', lot: 'Charge', weight: 'Nettogewicht', plots: 'Parzellen', conclusion: 'Ergebnis', negligible: 'Vernachlässigbares Risiko', not_negligible: 'Risiko NICHT vernachlässigbar – DDS erst nach Minderung', mitigation: 'Risikominderung (Art. 11)', blocking: 'Blockierende Parzellen', country: 'Land', synthetic: 'SYNTHETISCHE DATEN – NUR DEMO', dataset: 'Verwendete Daten' },
};

function header(doc: PDFKit.PDFDocument, title: string, synthetic: boolean, l: Labels) {
  doc.fontSize(18).fillColor('#1B4D3E').text(title).moveDown(0.3);
  if (synthetic) doc.fontSize(10).fillColor('#A12C2C').text(l.synthetic).moveDown(0.3);
  doc.fillColor('black').fontSize(10);
}

/** Kleine Skizze der Geometrie */
function sketch(doc: PDFKit.PDFDocument, g: any, x: number, y: number, w: number, h: number) {
  doc.rect(x, y, w, h).stroke('#999');
  if (!g) return;
  const pts: number[][] = g.type === 'Point' ? [g.coordinates] : g.type === 'Polygon' ? g.coordinates[0] : g.type === 'MultiPolygon' ? g.coordinates.flat(2) : [];
  if (!pts.length) return;
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const s = Math.min((w - 20) / (maxX - minX || 1e-9), (h - 20) / (maxY - minY || 1e-9));
  const px = (p: number[]) => [x + 10 + (p[0] - minX) * s, y + h - 10 - (p[1] - minY) * s];
  if (g.type === 'Point') { const [a, b] = [x + w / 2, y + h / 2]; doc.circle(a, b, 4).fill('#1B6B4F'); return; }
  const rings: number[][][] = g.type === 'Polygon' ? g.coordinates : g.coordinates.flat();
  for (const r of rings) {
    const [f, ...rest] = r.map(px);
    doc.moveTo(f[0], f[1]);
    for (const p of rest) doc.lineTo(p[0], p[1]);
    doc.closePath().fillAndStroke('#E3F2EC', '#1B6B4F');
  }
  doc.fillColor('black');
}

export async function plotSheetPdf(p: any, locale: Locale = 'es'): Promise<Buffer> {
  const l = L[(locale in L ? locale : 'es') as keyof typeof L];
  const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: `${l.sheet} ${p.code}`, Producer: 'Chacra Abierta' } });
  header(doc, `${l.sheet} ${p.code}`, p.synthetic, l);
  const rows: [string, string][] = [
    [l.farmer, `${p.farmer} (${p.farmer_code})`],
    [l.crop, p.crop === 'cocoa' ? 'Cacao' : 'Café'],
    [l.area, `${p.measured_area_ha ?? '–'} ha ${l.measured} / ${p.declared_area_ha ?? '–'} ha ${l.declared}`],
    [l.planted, String(p.planting_year ?? '–')],
    [l.agro, p.agroforestry == null ? '–' : p.agroforestry ? l.yes : l.no],
    [l.geometry, `${p.geometry?.type ?? '–'} · WGS84 · ${p.geom_source ?? ''}${p.accuracy_m ? ` · ±${p.accuracy_m} m` : ''}`],
  ];
  for (const [k, v] of rows) doc.font('Helvetica-Bold').text(k + ': ', { continued: true }).font('Helvetica').text(v);
  sketch(doc, p.geometry, 360, 80, 190, 150);
  doc.moveDown();
  if (p.geometry?.type === 'Point') doc.fontSize(8).text(`(${p.geometry.coordinates[1].toFixed(6)}, ${p.geometry.coordinates[0].toFixed(6)})`).fontSize(10);
  doc.y = Math.max(doc.y, 250);
  doc.font('Helvetica-Bold').fontSize(12).text(l.checks).font('Helvetica').fontSize(10);
  const c = p.checks?.[0];
  if (c) {
    doc.text(`${tr(locale, `status.${c.status}`)} · ${new Date(c.created_at).toISOString().slice(0, 10)} · ${c.provider} ${c.method_version}`);
    for (const r of c.reasons ?? []) doc.text('• ' + r, { indent: 10 });
    doc.fontSize(8).text(`${l.dataset}: ${(c.datasets ?? []).map((d: any) => `${d.name}${d.version ? ' ' + d.version : ''}`).join('; ')}`).fontSize(10);
  } else doc.text(tr(locale, 'status.pending'));
  doc.moveDown().font('Helvetica-Bold').fontSize(12).text(l.rules).font('Helvetica').fontSize(10);
  if (!p.issues?.length) doc.text(l.none);
  for (const i of p.issues ?? []) doc.text(`• [${i.severity}] ${tr(locale, i.messageKey, i.params)}`);
  if (p.legality) {
    doc.moveDown().font('Helvetica-Bold').fontSize(12).text(l.legal).font('Helvetica').fontSize(10);
    doc.text(`${tr(locale, `traffic.${p.legality.traffic}`)}`);
    for (const it of p.legality.items ?? []) doc.text(`• ${it.code}: ${tr(locale, `traffic.${it.traffic}`)}${it.required ? '' : ' (opc.)'}`);
  }
  doc.moveDown().fontSize(8).fillColor('#666').text(`${l.generated}: ${new Date().toISOString()} · Chacra Abierta (AGPL-3.0)`);
  return collect(doc);
}

export async function riskPdf(b: LotBundle, locale: Locale = 'es'): Promise<Buffer> {
  const l = L[(locale in L ? locale : 'es') as keyof typeof L];
  const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: `${l.risk} ${b.lot.code}`, Producer: 'Chacra Abierta' } });
  header(doc, l.risk, Boolean(b.lot.synthetic), l);
  doc.text(`${l.lot}: ${b.lot.code} · ${b.lot.description} · HS ${b.lot.hs_code}`);
  doc.text(`${l.weight}: ${b.lot.weight_kg} kg · ${l.plots}: ${b.plots.length} · ${l.country}: PE (${b.risk.countryRisk})`);
  doc.text(`${b.lot.org_name}${b.lot.ruc ? ' · RUC ' + b.lot.ruc : ''}`).moveDown();
  doc.font('Helvetica-Bold').text(`${l.conclusion}: `, { continued: true }).fillColor(b.risk.conclusion === 'negligible' ? '#1B6B4F' : '#A12C2C').text(b.risk.conclusion === 'negligible' ? l.negligible : l.not_negligible).fillColor('black').font('Helvetica').moveDown();
  for (const c of b.risk.criteria) {
    doc.font('Helvetica-Bold').text(`Art. ${c.code} – ${c.title}`, { continued: true }).font('Helvetica').text(`  [${c.risk}]`);
    doc.text(c.finding, { indent: 12 }).moveDown(0.2);
  }
  if (b.risk.mitigation.length) {
    doc.moveDown().font('Helvetica-Bold').text(l.mitigation).font('Helvetica');
    for (const m of b.risk.mitigation) doc.text('• ' + m);
  }
  if (b.risk.blockingPlots.length) doc.moveDown().text(`${l.blocking}: ${b.risk.blockingPlots.join(', ')}`);
  doc.addPage().font('Helvetica-Bold').fontSize(12).text(l.plots).font('Helvetica').fontSize(8);
  for (const p of b.plots) {
    doc.text(`${p.plotCode} · ${p.areaHa.toFixed(2)} ha · ${tr(locale, `status.${p.deforestation}`)}${p.deforestationApprovedAfterReview ? ' (✓ review)' : ''} · ${tr(locale, `traffic.${p.legality}`)} · ${p.checkDate ? new Date(p.checkDate).toISOString().slice(0, 10) : '–'}`);
  }
  doc.moveDown().fontSize(8).fillColor('#666').text(`${l.generated}: ${new Date().toISOString()} · Chacra Abierta (AGPL-3.0)`);
  return collect(doc);
}
