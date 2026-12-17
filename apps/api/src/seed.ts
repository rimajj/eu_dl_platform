// SYNTHETISCHE Demodaten: eine Kaffee-Kooperative bei Villa Rica (Oxapampa, Pasco) mit 60 Farmen.
// Alle Namen, DNIs und Telefonnummern sind erfunden und klar gekennzeichnet (Präfix SINT, synthetic = true).
// Einige Parzellen enthalten absichtlich typische Fehler, damit die Prüfregeln sichtbar werden.
import { randomUUID } from 'node:crypto';
import { asSystem, type Tx } from './db.js';
import { blindIndex, encryptField, hashPassword } from './crypto.js';
import { circleForArea } from '@chacra/shared';
import { revalidateOrg } from './services/validation.js';
import { recomputeOrgLegality } from './services/legality.js';

export const DEMO_PASSWORD = 'demo-chacra-2026';

// Deterministischer Zufall (Mulberry32), damit die Demo reproduzierbar ist
function rng(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const FIRST = ['Juana', 'Rosa', 'María', 'Luz', 'Carmen', 'Elena', 'Nancy', 'Flor', 'Ana', 'Delia', 'José', 'Juan', 'Luis', 'Pedro', 'Carlos', 'Wilber', 'Edwin', 'Hugo', 'Raúl', 'Teófilo', 'Mario', 'Félix', 'Abel', 'Nilo', 'Santos'];
const LAST = ['Quispe', 'Huamán', 'Rojas', 'Ccama', 'Mamani', 'Torres', 'Vargas', 'Chávez', 'Yupanqui', 'Ríos', 'Soto', 'Pérez', 'Inga', 'Santos', 'Paredes', 'Ramos', 'Espinoza', 'Lázaro', 'Mendoza', 'Cárdenas'];
const VILLAGES = [
  { name: 'Sector Alto Entaz (SINT)', lon: -75.2452, lat: -10.7012 },
  { name: 'Sector Palmira (SINT)', lon: -75.3011, lat: -10.7536 },
  { name: 'Sector San Miguel (SINT)', lon: -75.2208, lat: -10.7811 },
  { name: 'Sector Puente Paucartambo (SINT)', lon: -75.2905, lat: -10.6914 },
];
const CENTER = { lon: -75.2684, lat: -10.7391 };

function polygonAround(lon: number, lat: number, areaHa: number, r: () => number): number[][] {
  const base = circleForArea(lon, lat, areaHa / 0.827, 6).coordinates[0]; // Sechseck: 82,7 % der Kreisfläche
  const ring = base.slice(0, -1).map(([x, y]) => [x + (r() - 0.5) * 0.00012, y + (r() - 0.5) * 0.00012]);
  ring.push([...ring[0]]);
  return ring.map(([x, y]) => [Number(x.toFixed(7)), Number(y.toFixed(7))]);
}

async function upsertOrg(t: Tx, type: string, name: string, extra: Record<string, unknown> = {}): Promise<string> {
  const ex = (await t.query('SELECT id FROM organizations WHERE name=$1', [name])).rows[0];
  if (ex) return ex.id;
  return (await t.query(`INSERT INTO organizations (type, name, ruc, eori, country, region, sme_size, billing_enabled, synthetic) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true) RETURNING id`,
    [type, name, extra.ruc ?? null, extra.eori ?? null, extra.country ?? 'PE', extra.region ?? null, extra.sme ?? null, extra.billing ?? false])).rows[0].id;
}

async function user(t: Tx, email: string | null, phone: string | null, name: string, orgId: string, role: string, farmerId: string | null = null, locale = 'es') {
  const hash = await hashPassword(DEMO_PASSWORD);
  let id = (await t.query('SELECT id FROM users WHERE (email IS NOT NULL AND email=$1) OR (phone_hash IS NOT NULL AND phone_hash=$2)', [email, blindIndex(phone)])).rows[0]?.id;
  if (!id) id = (await t.query('INSERT INTO users (email, phone_enc, phone_hash, password_hash, display_name, locale) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [email, encryptField(phone), blindIndex(phone), hash, name, locale])).rows[0].id;
  await t.query('INSERT INTO memberships (user_id, org_id, role, farmer_id) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [id, orgId, role, farmerId]);
  return id;
}

export async function seed(log = console.log) {
  const r = rng(20261216);
  await asSystem(async (t) => {
    if ((await t.query(`SELECT 1 FROM organizations WHERE name LIKE 'Cooperativa Agraria Cafetalera Demo%'`)).rowCount) { log('Demodaten existieren bereits'); return; }
    const coop = await upsertOrg(t, 'cooperative', 'Cooperativa Agraria Cafetalera Demo Villa Rica (SINTÉTICA)', { ruc: '20000000001', region: 'Pasco', sme: 'small' });
    const exporter = await upsertOrg(t, 'exporter', 'Exportadora Demo SAC (SINTÉTICA)', { ruc: '20000000002', region: 'Lima', sme: 'medium' });
    const importer = await upsertOrg(t, 'importer', 'Demo Kaffee Import GmbH (SYNTHETISCH)', { eori: 'DE000000000000001', country: 'DE', sme: 'small', billing: true });
    const admin = await user(t, 'admin@demo.coop', null, 'Admin Cooperativa (SINT)', coop, 'coop_admin');
    await t.query(`SELECT set_config('app.user_id', $1, true)`, [admin]);
    await user(t, 'tecnico@demo.coop', '+51900000001', 'Técnico de Campo (SINT)', coop, 'technician');
    await user(t, 'auditor@demo.coop', null, 'Auditor (SINT)', coop, 'auditor', null, 'en');
    await user(t, 'export@demo.pe', null, 'Exportador (SINT)', exporter, 'exporter');
    await user(t, 'import@demo.de', null, 'Importeur (SYNTH)', importer, 'importer', null, 'de');
    await user(t, 'superadmin@demo.org', null, 'Plataforma (SINT)', coop, 'platform_admin');

    const villageIds: string[] = [];
    for (const v of VILLAGES) villageIds.push((await t.query(`INSERT INTO villages (org_id, name, district, province, region, geom) VALUES ($1,$2,'Villa Rica','Oxapampa','Pasco', ST_SetSRID(ST_MakePoint($3,$4),4326)) RETURNING id`, [coop, v.name, v.lon, v.lat])).rows[0].id);

    const farmers: { id: string; code: string; village: number }[] = [];
    for (let i = 1; i <= 60; i++) {
      const id = randomUUID();
      const code = `SINT-${String(i).padStart(3, '0')}`;
      const village = i % VILLAGES.length;
      const dni = `SINT${String(i).padStart(4, '0')}`;
      await t.query(`INSERT INTO farmers (id, org_id, code, first_name, last_name, dni_enc, dni_hash, phone_enc, gender, birth_year, village_id, member_since, synthetic, updated_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,true,$13)`,
        [id, coop, code, FIRST[i % FIRST.length], `${LAST[i % LAST.length]} ${LAST[(i * 7) % LAST.length]}`, encryptField(dni), blindIndex(dni), encryptField(`+5190000${String(1000 + i)}`),
          i % FIRST.length < 10 ? 'F' : 'M', 1950 + Math.floor(r() * 50), villageIds[village], `20${String(5 + (i % 18)).padStart(2, '0')}-03-01`, admin]);
      farmers.push({ id, code, village });
      // Einwilligungen: alle Register + Monitoring; 57 von 60 auch für DDS und Weitergabe
      const consent = async (purpose: string) => t.query(`INSERT INTO consents (id, org_id, farmer_id, purpose, text_version, method, witness_name, granted_at, recorded_by)
        VALUES ($1,$2,$3,$4,'es-2026-12-v1','verbal_witnessed','Técnico de Campo (SINT)', now() - interval '30 days', $5)`, [randomUUID(), coop, id, purpose, admin]);
      await consent('registry'); await consent('satellite_monitoring');
      if (i <= 57) { await consent('eudr_dds'); await consent('share_importer'); await consent('share_exporter'); }
      if (i % 3 === 0) await consent('sms_contact');
    }
    // Technisches Konto für einen Bauern (Login per Einmalcode)
    await user(t, null, '+51900001001', `${FIRST[1]} (SINT-001)`, coop, 'farmer', farmers[0].id);

    // Parzellen
    const plots: { id: string; code: string; farmerId: string; area: number }[] = [];
    let n = 0;
    const addPlot = async (f: (typeof farmers)[number], geom: object, area: number, opts: Partial<{ raw: string; source: string; crop: string; yieldKg: number; planting: number; acc: number }> = {}) => {
      n++;
      const id = randomUUID();
      const code = `${f.code}-${String.fromCharCode(64 + plots.filter((p) => p.farmerId === f.id).length + 1)}`;
      await t.query(`INSERT INTO plots (id, org_id, farmer_id, code, crop, declared_area_ha, geom, geom_source, accuracy_m, raw_coordinates, planting_year, agroforestry, shade_trees_per_ha, shade_species, expected_yield_kg, altitude_m, variety, synthetic, updated_by)
        VALUES ($1,$2,$3,$4,$5,$6, ST_SetSRID(ST_GeomFromGeoJSON($7),4326), $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, true, $18)`,
        [id, coop, f.id, code, opts.crop ?? 'coffee', area, JSON.stringify(geom), opts.source ?? (geom as { type: string }).type === 'Point' ? 'gps_point' : 'gps_walk', opts.acc ?? Math.round(3 + r() * 8),
          opts.raw ?? null, opts.planting ?? 2005 + Math.floor(r() * 15), r() > 0.2, Math.round(40 + r() * 120), ['Inga sp. (pacae)', 'Erythrina sp. (pisonay)'],
          opts.yieldKg ?? Math.round(area * (500 + r() * 600)), 1400 + Math.round(r() * 500), r() > 0.5 ? 'Catimor' : 'Typica', admin]);
      plots.push({ id, code, farmerId: f.id, area });
      return id;
    };
    for (const f of farmers) {
      const v = VILLAGES[f.village];
      const count = r() > 0.75 ? 2 : 1;
      for (let k = 0; k < count; k++) {
        const lon = v.lon + (r() - 0.5) * 0.05, lat = v.lat + (r() - 0.5) * 0.05;
        const area = Number((0.5 + r() * 6).toFixed(2));
        const idx = Number(f.code.slice(5));
        if (idx === 7 && k === 0) { await addPlot(f, { type: 'Point', coordinates: [Number(lon.toFixed(4)), Number(lat.toFixed(4))] }, 1.2, { raw: `${lat.toFixed(4)};${lon.toFixed(4)}` }); continue; } // zu wenige Nachkommastellen
        if (idx === 12 && k === 0) { await addPlot(f, { type: 'Point', coordinates: [Number(lon.toFixed(6)), Number(lat.toFixed(6))] }, 5.5); continue; } // Punkt > 4 ha
        if ([21, 22, 23].includes(idx) && k === 0) { await addPlot(f, { type: 'Point', coordinates: [v.lon + idx * 0.000002, v.lat] }, 1.5); continue; } // Dorfkoordinate
        if (idx === 31 && k === 0) { // Selbstüberschneidung
          const s = 0.001;
          await addPlot(f, { type: 'Polygon', coordinates: [[[lon, lat], [lon + s, lat + s], [lon + s, lat], [lon, lat + s], [lon, lat]].map(([x, y]) => [Number(x.toFixed(7)), Number(y.toFixed(7))])] }, 1.0); continue;
        }
        if (idx === 44 && k === 0) { await addPlot(f, { type: 'Point', coordinates: [-75.1606, -10.443] }, 1.0, { raw: '-10.4430;-75.1606' }); continue; } // Grad-Minuten als Dezimal
        if (idx === 50 && k === 0) { await addPlot(f, { type: 'Point', coordinates: [Number(lon.toFixed(6)), Number(lat.toFixed(6))] }, 1.0, { yieldKg: 6000 }); continue; } // Ertrag unplausibel
        if (idx % 9 === 0) { await addPlot(f, { type: 'Point', coordinates: [Number(lon.toFixed(6)), Number(lat.toFixed(6))] }, Math.min(area, 3.5), { crop: 'cocoa' }); continue; }
        if (area < 4 && r() > 0.4) await addPlot(f, { type: 'Point', coordinates: [Number(lon.toFixed(6)), Number(lat.toFixed(6))] }, area);
        else await addPlot(f, { type: 'Polygon', coordinates: [polygonAround(lon, lat, area, r)] }, Number((area * (0.92 + r() * 0.16)).toFixed(2)));
      }
    }
    // Überlappung: Parzelle von SINT-040 überlappt SINT-041
    const f40 = farmers[39], f41 = farmers[40];
    const o = { lon: VILLAGES[f40.village].lon + 0.013, lat: VILLAGES[f40.village].lat - 0.011 };
    await addPlot(f40, { type: 'Polygon', coordinates: [polygonAround(o.lon, o.lat, 2, r)] }, 2);
    await addPlot(f41, { type: 'Polygon', coordinates: [polygonAround(o.lon + 0.0004, o.lat, 2, r)] }, 2);

    // Synthetisches Schutzgebiet (nur Demo!) über einer Parzelle von SINT-055
    const p55 = plots.find((p) => p.code.startsWith('SINT-055'))!;
    await t.query(`INSERT INTO reference_areas (kind, name, category, source, source_date, geom)
      SELECT 'anp', 'Área protegida DEMO (SINTÉTICA)', 'Bosque de Protección', 'SINTÉTICO – reemplazar por SERNANP', current_date, ST_Multi(ST_Buffer(geom::geography, 300)::geometry) FROM plots WHERE id=$1`, [p55.id]);
    await t.query(`INSERT INTO reference_areas (kind, name, source, source_date, geom) VALUES ('bpp','Bosque de Producción Permanente DEMO (SINTÉTICO)','SINTÉTICO – reemplazar por GEOSERFOR', current_date,
      ST_Multi(ST_MakeEnvelope(-75.50, -10.90, -75.45, -10.85, 4326)))`);

    // Legalitätsdokumente: Tenencia für die meisten Parzellen, Erklärungen für die meisten Bauern
    for (const [i, p] of plots.entries()) {
      if (i % 10 === 9) continue; // einige ohne Landrechtsdokument
      const code = i % 4 === 0 ? 'TITULO_PROPIEDAD' : i % 4 === 1 ? 'CONSTANCIA_POSESION' : i % 4 === 2 ? 'CCUSAF' : 'CONTRATO_CESION_USO';
      const expires = code === 'CONSTANCIA_POSESION' ? (i % 8 === 1 ? 'current_date + 20' : 'current_date + 500') : 'NULL';
      await t.query(`INSERT INTO legal_documents (id, org_id, requirement_code, plot_id, number, issued_at, expires_at, status, verified_by, verified_at, updated_by)
        VALUES ($1,$2,$3,$4,$5, current_date - 400, ${expires === 'NULL' ? 'NULL' : expires}, $6, $7, now(), $7)`, [randomUUID(), coop, code, p.id, `SINT-DOC-${i}`, i % 5 === 0 ? 'uploaded' : 'verified', admin]);
    }
    for (const [i, f] of farmers.entries()) {
      for (const code of ['DECLARACION_JURADA_NO_DEFORESTACION', 'DECLARACION_LABORAL', 'DECLARACION_AGROQUIMICOS_RESIDUOS']) {
        if (i % 12 === 11) continue;
        await t.query(`INSERT INTO legal_documents (id, org_id, requirement_code, farmer_id, issued_at, expires_at, status, verified_by, verified_at, updated_by)
          VALUES ($1,$2,$3,$4, current_date - 60, current_date + 300, 'verified', $5, now(), $5)`, [randomUUID(), coop, code, f.id, admin]);
      }
      await t.query(`INSERT INTO legal_documents (id, org_id, requirement_code, farmer_id, status, verified_by, verified_at, updated_by) VALUES ($1,$2,'DNI',$3,'verified',$4,now(),$4)`, [randomUUID(), coop, f.id, admin]);
    }
    // Documento orientador 4.x / 2.4: einige Bauern beschäftigen Arbeitskräfte (mit Liste + Versicherung), einige Parzellen bewässert (mit Lizenz)
    for (const [i, f] of farmers.entries()) {
      if (i % 6 !== 0) continue;
      await t.query('UPDATE farmers SET hires_workers = true WHERE id=$1', [f.id]);
      for (const code of ['REGISTRO_TRABAJADORES', 'SEGURO_TRABAJADORES']) {
        if (i % 18 === 0 && code === 'SEGURO_TRABAJADORES') continue; // Lücke zur Demonstration
        await t.query(`INSERT INTO legal_documents (id, org_id, requirement_code, farmer_id, issued_at, expires_at, status, verified_by, verified_at, updated_by)
          VALUES ($1,$2,$3,$4, current_date - 30, current_date + 330, 'verified', $5, now(), $5)`, [randomUUID(), coop, code, f.id, admin]);
      }
    }
    for (const [i, p] of plots.entries()) {
      if (i % 15 !== 3) continue;
      await t.query('UPDATE plots SET irrigated = true WHERE id=$1', [p.id]);
      if (i % 30 === 3) await t.query(`INSERT INTO legal_documents (id, org_id, requirement_code, plot_id, number, issued_at, status, verified_by, verified_at, updated_by)
        VALUES ($1,$2,'LICENCIA_USO_AGUA',$3,'SINT-ANA', current_date - 200, 'verified', $4, now(), $4)`, [randomUUID(), coop, p.id, admin]);
    }
    for (const code of ['RUC_ACTIVO', 'PARTIDA_REGISTRAL', 'POLITICA_LABORAL_COOP', 'POLITICA_ANTICORRUPCION']) {
      await t.query(`INSERT INTO legal_documents (id, org_id, requirement_code, number, issued_at, expires_at, status, verified_by, verified_at, updated_by) VALUES ($1,$2,$3,'SINT', current_date - 100, current_date + 265, 'verified', $4, now(), $4)`, [randomUUID(), coop, code, admin]);
    }

    // Annahmen (Pergamino) der letzten Saison, ein Prozess und ein Export-Lot
    const okPlots = plots.filter((p) => !/SINT-0(07|12|21|22|23|31|44|50)/.test(p.code) && !p.code.startsWith('SINT-055'));
    const receptions: { id: string; kg: number }[] = [];
    for (const [i, p] of okPlots.slice(0, 30).entries()) {
      const id = randomUUID();
      const kg = Math.round(p.area * 600 * 0.6);
      receptions.push({ id, kg });
      await t.query(`INSERT INTO receptions (id, org_id, farmer_id, plot_ids, received_at, product, weight_kg, moisture_pct, quality, price_per_kg_pen, receipt_no, collection_center, updated_by)
        VALUES ($1,$2,$3,$4, now() - ($5 || ' days')::interval, 'coffee_parchment', $6, 11.5, $7, 11.2, $8, 'Acopio Villa Rica (SINT)', $9)`,
        [id, coop, p.farmerId, [p.id], String(40 - i), kg, JSON.stringify({ rendimiento_fisico_pct: 78 + Math.round(r() * 6), taza: 82 + Math.round(r() * 4) }), `SINT-R-${1000 + i}`, admin]);
    }
    const inKg = receptions.reduce((s, x) => s + x.kg, 0);
    const outKg = Math.round(inKg * 0.8);
    const plotIds = [...new Set(okPlots.slice(0, 30).map((p) => p.id))].sort();
    const step = (await t.query(`INSERT INTO process_steps (org_id, kind, output_product, output_kg, input_kg, plot_ids, notes, created_by) VALUES ($1,'hulling','coffee_green',$2,$3,$4,'Pilado en planta (SINT)',$5) RETURNING id`, [coop, outKg, inKg, plotIds, admin])).rows[0].id;
    for (const x of receptions) await t.query(`INSERT INTO trace_links (org_id, target_kind, target_id, source_kind, source_id, kg_used) VALUES ($1,'process',$2,'reception',$3,$4)`, [coop, step, x.id, x.kg]);
    const lot = (await t.query(`INSERT INTO lots (org_id, code, product, hs_code, description, weight_kg, input_kg, plot_ids, exporter_org_id, importer_org_id, container_no, created_by)
      VALUES ($1,'SINT-LOT-2026-001','coffee_green','090111','Café verde arábica, sin tostar, Perú (SINT)',$2,$2,$3,$4,$5,'SINT1234567',$6) RETURNING id`, [coop, outKg, plotIds, exporter, importer, admin])).rows[0].id;
    await t.query(`INSERT INTO trace_links (org_id, target_kind, target_id, source_kind, source_id, kg_used) VALUES ($1,'lot',$2,'process',$3,$4)`, [coop, lot, step, outKg]);
    await t.query(`INSERT INTO share_grants (from_org_id, to_org_id, lot_id, scope, purpose, include_producer_names, granted_by) VALUES ($1,$2,$3,'lot','DDS del importador (SINT)', true, $4), ($1,$5,$3,'lot','Exportación (SINT)', true, $4)`, [coop, importer, lot, admin, exporter]);

    // Farm-Management: Umfrage, Feldbuch, Ernten, Konto
    await t.query(`INSERT INTO surveys (org_id, title, questions, created_by) VALUES ($1, 'Encuesta de cosecha 2026 (SINT)', $2, $3)`, [coop, JSON.stringify([
      { id: 'q1', type: 'number', label: { es: '¿Cuántos quintales cosechó?', en: 'How many quintals did you harvest?' }, required: true },
      { id: 'q2', type: 'single', label: { es: '¿Tuvo roya?', en: 'Did you have leaf rust?' }, options: [{ value: 'si', label: { es: 'Sí' } }, { value: 'no', label: { es: 'No' } }] },
      { id: 'q3', type: 'text', label: { es: 'Comentarios', en: 'Comments' } },
    ]), admin]);
    for (const [i, p] of plots.slice(0, 40).entries()) {
      await t.query(`INSERT INTO fieldbook_entries (id, org_id, plot_id, date, activity, product, quantity, unit, updated_by) VALUES ($1,$2,$3, current_date - $4::int, $5, $6, $7, $8, $9)`,
        [randomUUID(), coop, p.id, 10 + i * 3, ['fertilization', 'pruning', 'pest_control', 'weeding'][i % 4], i % 4 === 0 ? 'Guano de isla' : null, i % 4 === 0 ? 4 : null, i % 4 === 0 ? 'sacos' : null, admin]);
      await t.query(`INSERT INTO harvests (id, org_id, plot_id, season, harvest_date, product, kg, updated_by) VALUES ($1,$2,$3,'2026', current_date - 120 + $4::int, 'coffee_cherry', $5, $6)`, [randomUUID(), coop, p.id, i, Math.round(p.area * 2500), admin]);
    }
    await t.query(`INSERT INTO account_entries (org_id, farmer_id, date, kind, amount_pen, reference, created_by) VALUES ($1,$2,current_date - 90,'advance',-500,'Adelanto de campaña (SINT)',$3)`, [coop, farmers[0].id, admin]);

    await revalidateOrg(t, coop);
    await recomputeOrgLegality(t, coop);
    // Erstprüfung: der Trigger auf plots hat für jede Parzelle bereits einen Job 'plot_changed' eingereiht (Worker)
    log(`Demodaten angelegt: 60 Farmen, ${plots.length} Parzellen, 1 Lot. Passwort für alle Demo-Konten: ${DEMO_PASSWORD}`);
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  seed().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
}
