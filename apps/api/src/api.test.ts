// Integrationstests gegen eine echte PostgreSQL/PostGIS-Datenbank (TEST_ADMIN_DATABASE_URL, Standard: lokale Docker-DB).
// Die Testdatenbank wird jedes Mal neu angelegt.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';

const ADMIN = process.env.TEST_ADMIN_URL ?? 'postgres://postgres:dev@localhost:5432/postgres';
const DB = 'chacra_test';
process.env.ADMIN_DATABASE_URL = ADMIN.replace(/\/[^/]+$/, `/${DB}`);
process.env.DATABASE_URL = process.env.ADMIN_DATABASE_URL.replace(/\/\/[^@]+@/, '//chacra_app:change-me@');
process.env.STORAGE_DIR = '/tmp/chacra-test-files';
process.env.TRACES_MODE = 'mock';
process.env.LOG_LEVEL = 'error';

let app: FastifyInstance;
const tokens: Record<string, { token: string; orgId: string }> = {};

async function login(email: string) {
  const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { login: email, password: 'demo-chacra-2026' } });
  expect(r.statusCode).toBe(200);
  const j = r.json();
  return { token: j.accessToken as string, orgId: j.memberships[0].orgId as string };
}
function as(who: string) {
  const t = tokens[who];
  return { authorization: `Bearer ${t.token}`, 'x-org-id': t.orgId };
}

beforeAll(async () => {
  const c = new pg.Client({ connectionString: ADMIN });
  await c.connect();
  await c.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
  await c.query(`CREATE DATABASE ${DB}`);
  await c.end();
  const { migrate } = await import('./migrate.js');
  await migrate(process.env.ADMIN_DATABASE_URL, () => {});
  const { seed } = await import('./seed.js');
  await seed(() => {});
  const { buildServer } = await import('./server.js');
  app = await buildServer({ logger: false });
  for (const [k, e] of Object.entries({ admin: 'admin@demo.coop', tech: 'tecnico@demo.coop', importer: 'import@demo.de', exporter: 'export@demo.pe', auditor: 'auditor@demo.coop' })) tokens[k] = await login(e);
}, 120_000);

afterAll(async () => {
  await app?.close();
  const { pool } = await import('./db.js');
  await pool.end();
});

describe('Auth', () => {
  it('lehnt falsches Passwort ab', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { login: 'admin@demo.coop', password: 'falsch' } });
    expect(r.statusCode).toBe(401);
  });
  it('Einmalcode per (Konsolen-)SMS', async () => {
    const { sentCodes } = await import('./auth/otp.js');
    const r1 = await app.inject({ method: 'POST', url: '/api/auth/otp/request', payload: { phone: '900001001' } });
    expect(r1.statusCode).toBe(200);
    const code = sentCodes[sentCodes.length - 1].code;
    const bad = await app.inject({ method: 'POST', url: '/api/auth/otp/verify', payload: { phone: '900001001', code: code === '000000' ? '111111' : '000000' } });
    expect(bad.statusCode).toBe(401);
    const ok = await app.inject({ method: 'POST', url: '/api/auth/otp/verify', payload: { phone: '900001001', code } });
    expect(ok.statusCode).toBe(200);
    const farmer = ok.json();
    // Bauer sieht nur sich selbst
    const me = await app.inject({ method: 'GET', url: '/api/farmers', headers: { authorization: `Bearer ${farmer.accessToken}` } });
    expect(me.json()).toHaveLength(1);
    expect(me.json()[0].dni).toMatch(/\*/); // DNI maskiert
  });
  it('Refresh-Token rotiert', async () => {
    const l = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { login: 'admin@demo.coop', password: 'demo-chacra-2026' } })).json();
    const r1 = await app.inject({ method: 'POST', url: '/api/auth/refresh', payload: { refreshToken: l.refreshToken } });
    expect(r1.statusCode).toBe(200);
    const r2 = await app.inject({ method: 'POST', url: '/api/auth/refresh', payload: { refreshToken: l.refreshToken } });
    expect(r2.statusCode).toBe(401);
  });
});

describe('Mandanten und Rollen', () => {
  it('Importeur sieht keine Bauern der Kooperative', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/farmers', headers: as('importer') });
    expect(r.statusCode).toBe(403);
  });
  it('RLS: auch mit gefälschtem Org-Header kein Zugriff', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/farmers', headers: { ...as('importer'), 'x-org-id': tokens.admin.orgId } });
    expect(r.statusCode).toBe(403);
  });
  it('Prüfer darf lesen, aber nicht schreiben', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/plots', headers: as('auditor') })).statusCode).toBe(200);
    const w = await app.inject({ method: 'POST', url: '/api/sync/push', headers: as('auditor'), payload: { mutations: [{ mutationId: randomUUID(), entity: 'farmers', entityId: randomUUID(), op: 'upsert', baseVersion: 0, clientTs: new Date().toISOString(), data: { code: 'X', first_name: 'a', last_name: 'b' } }] } });
    expect(w.json().rejected[0].reason).toBe('forbidden');
  });
  it('Klartext-DNI nur mit Recht', async () => {
    const admin = (await app.inject({ method: 'GET', url: '/api/farmers', headers: as('admin') })).json();
    expect(admin[0].dni).toMatch(/^SINT\d{4}$/);
    const aud = (await app.inject({ method: 'GET', url: '/api/farmers', headers: as('auditor') })).json();
    expect(aud[0].dni).toMatch(/\*/);
  });
});

describe('Sync', () => {
  const farmerId = randomUUID();
  const plotId = randomUUID();
  const t0 = new Date(Date.now() - 60_000).toISOString();
  const push = (who: string, mutations: object[]) => app.inject({ method: 'POST', url: '/api/sync/push', headers: as(who), payload: { deviceId: 'test', mutations } });

  it('legt Bauer und Parzelle an, idempotent', async () => {
    const m1 = { mutationId: randomUUID(), entity: 'farmers', entityId: farmerId, op: 'upsert', baseVersion: 0, clientTs: t0, data: { code: 'T-1', first_name: 'Test', last_name: 'Uno', dni: '12345678' } };
    const m2 = { mutationId: randomUUID(), entity: 'plots', entityId: plotId, op: 'upsert', baseVersion: 0, clientTs: t0, data: { farmer_id: farmerId, code: 'T-1-A', declared_area_ha: 1, geometry: { type: 'Point', coordinates: [-75.312345, -10.812345] } } };
    const r = (await push('tech', [m1, m2])).json();
    expect(r.applied).toHaveLength(2);
    const again = (await push('tech', [m1, m2])).json();
    expect(again.duplicates).toHaveLength(2);
    const detail = (await app.inject({ method: 'GET', url: `/api/plots/${plotId}`, headers: as('tech') })).json();
    expect(detail.dds_ready).toBe(true);
  });

  it('Feldkonflikt: neuere Serveränderung gewinnt, Konflikt wird protokolliert', async () => {
    const newer = new Date().toISOString();
    await push('admin', [{ mutationId: randomUUID(), entity: 'plots', entityId: plotId, op: 'upsert', baseVersion: 1, clientTs: newer, data: { name: 'Server' } }]);
    const r = (await push('tech', [{ mutationId: randomUUID(), entity: 'plots', entityId: plotId, op: 'upsert', baseVersion: 1, clientTs: t0, data: { name: 'Offline', planting_year: 2010 } }])).json();
    expect(r.conflicts[0].fields).toEqual(['name']);
    expect(r.conflicts[0].resolution).toBe('merged');
    const d = (await app.inject({ method: 'GET', url: `/api/plots/${plotId}`, headers: as('tech') })).json();
    expect(d.name).toBe('Server');
    expect(d.planting_year).toBe(2010);
  });

  it('Geometrie-Konflikt wird zur manuellen Klärung markiert', async () => {
    const g1 = { type: 'Point', coordinates: [-75.312346, -10.812346] };
    await push('admin', [{ mutationId: randomUUID(), entity: 'plots', entityId: plotId, op: 'upsert', baseVersion: 3, clientTs: new Date().toISOString(), data: { geometry: g1 } }]);
    const r = (await push('tech', [{ mutationId: randomUUID(), entity: 'plots', entityId: plotId, op: 'upsert', baseVersion: 1, clientTs: t0, data: { geometry: { type: 'Point', coordinates: [-75.3, -10.8] } } }])).json();
    expect(r.conflicts[0].resolution).toBe('manual');
    const list = (await app.inject({ method: 'GET', url: '/api/sync/conflicts', headers: as('admin') })).json();
    expect(list.some((c: { entity_id: string }) => c.entity_id === plotId)).toBe(true);
  });

  it('Pull liefert Änderungen seitenweise mit Cursor', async () => {
    await new Promise((res) => setTimeout(res, 2100));
    let since = 0, pages = 0, plots = 0;
    for (;;) {
      const r = (await app.inject({ method: 'GET', url: `/api/sync/pull?since=${since}&limit=50`, headers: as('tech') })).json();
      pages++;
      plots += r.changes.plots?.length ?? 0;
      if (r.cursor === since && !r.hasMore) break;
      since = r.cursor;
      if (!r.hasMore && pages > 1) { const r2 = (await app.inject({ method: 'GET', url: `/api/sync/pull?since=${since}&limit=50`, headers: as('tech') })).json(); if (r2.cursor === since) break; }
      if (pages > 50) break;
    }
    expect(plots).toBeGreaterThanOrEqual(79);
    expect(pages).toBeGreaterThan(1);
  });

  it('ungültige Daten blockieren nicht den Rest', async () => {
    const r = (await push('tech', [
      { mutationId: randomUUID(), entity: 'plots', entityId: randomUUID(), op: 'upsert', baseVersion: 0, clientTs: t0, data: { farmer_id: farmerId, code: 'T-1-B', crop: 'banana' } },
      { mutationId: randomUUID(), entity: 'fieldbook_entries', entityId: randomUUID(), op: 'upsert', baseVersion: 0, clientTs: t0, data: { plot_id: plotId, date: '2026-12-01', activity: 'pruning' } },
    ])).json();
    expect(r.rejected).toHaveLength(1);
    expect(r.applied).toHaveLength(1);
  });
});

describe('Dateien (fortsetzbar)', () => {
  it('lädt in Teilen hoch und setzt nach Abbruch fort', async () => {
    const id = randomUUID();
    const data = Buffer.alloc(300_000, 7);
    const init = await app.inject({ method: 'POST', url: '/api/files', headers: as('tech'), payload: { id, mime: 'image/jpeg', size: data.length, lat: -10.7, lon: -75.2 } });
    expect(init.json().offset).toBe(0);
    const p1 = await app.inject({ method: 'PATCH', url: `/api/files/${id}`, headers: { ...as('tech'), 'content-type': 'application/offset+octet-stream', 'upload-offset': '0' }, payload: data.subarray(0, 100_000) });
    expect(p1.json().offset).toBe(100_000);
    const wrong = await app.inject({ method: 'PATCH', url: `/api/files/${id}`, headers: { ...as('tech'), 'content-type': 'application/offset+octet-stream', 'upload-offset': '0' }, payload: data.subarray(0, 10) });
    expect(wrong.statusCode).toBe(409);
    const head = await app.inject({ method: 'HEAD', url: `/api/files/${id}`, headers: as('tech') });
    expect(head.headers['upload-offset']).toBe('100000');
    const p2 = await app.inject({ method: 'PATCH', url: `/api/files/${id}`, headers: { ...as('tech'), 'content-type': 'application/offset+octet-stream', 'upload-offset': '100000' }, payload: data.subarray(100_000) });
    expect(p2.json().complete).toBe(true);
    expect(p2.json().sha256).toHaveLength(64);
    const get = await app.inject({ method: 'GET', url: `/api/files/${id}`, headers: as('tech') });
    expect(get.rawPayload.length).toBe(data.length);
    // andere Organisation sieht die Datei nicht
    expect((await app.inject({ method: 'GET', url: `/api/files/${id}`, headers: as('importer') })).statusCode).toBe(404);
  });
});

describe('Import', () => {
  it('CSV-Vorlage: Vorschau mit Prüfregeln und Übernahme', async () => {
    const csv = 'codigo_productor;nombres;apellidos;caserio;codigo_parcela;cultivo;area_ha;latitud;longitud\n' +
      'IMP-1;Ana;Prueba Uno;Caserío Import (SINT);IMP-1-A;café;1,5;-10.812001;-75.412001\n' +
      'IMP-2;Beto;Prueba Dos;Caserío Import (SINT);IMP-2-A;cacao;6;-10.822002;-75.422002\n' +
      'IMP-3;Carla;Prueba Tres;;IMP-3-A;café;1;10°48\'S;75°25\'W\n';
    const prev = (await app.inject({ method: 'POST', url: '/api/imports/preview', headers: as('tech'), payload: { filename: 'x.csv', contentBase64: Buffer.from(csv).toString('base64') } })).json();
    expect(prev.count).toBe(3);
    expect(prev.records[1].issues.map((i: { code: string }) => i.code)).toContain('GEOM_POLYGON_REQUIRED');
    expect(prev.records[2].plot.geometry.coordinates[1]).toBeCloseTo(-10.8, 6);
    const com = (await app.inject({ method: 'POST', url: '/api/imports/commit', headers: as('tech'), payload: { records: prev.records } })).json();
    expect(com.plotsCreated).toBe(1);
    expect(com.skipped).toBe(2);
  });
  it('KoboCollect geoshape und GeoJSON', async () => {
    const kobo = '_uuid;productor/codigo_productor;productor/nombres;productor/apellidos;parcela/geoshape;parcela/area_ha\n' +
      'u1;K-1;Kobo;Uno;"-10.900000 -75.500000 1500 4;-10.900000 -75.499000 1500 4;-10.901000 -75.499000 1500 4;-10.901000 -75.500000 1500 4";1.2\n';
    const prev = (await app.inject({ method: 'POST', url: '/api/imports/preview', headers: as('tech'), payload: { filename: 'kobo.csv', contentBase64: Buffer.from(kobo).toString('base64') } })).json();
    expect(prev.records[0].plot.geometry.type).toBe('Polygon');
    expect(prev.records[0].plot.geom_source).toBe('kobo');
    const gj = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { farmer_id: 'G-1', farmer_name: 'Geo Json Prueba', farm_size: '0.5' }, geometry: { type: 'Point', coordinates: [-75.4123456, -10.9123456] } }] };
    const p2 = (await app.inject({ method: 'POST', url: '/api/imports/preview', headers: as('tech'), payload: { filename: 'd.geojson', contentBase64: Buffer.from(JSON.stringify(gj)).toString('base64') } })).json();
    expect(p2.records[0].farmer.code).toBe('G-1');
    expect(p2.records[0].plot.declared_area_ha).toBe(0.5);
  });
});

describe('Rückverfolgbarkeit, Dokumente und DDS', () => {
  let lotId: string;
  it('Lot kennt alle Parzellen; Importeur sieht freigegebenes Lot', async () => {
    const lots = (await app.inject({ method: 'GET', url: '/api/lots', headers: as('importer') })).json();
    expect(lots).toHaveLength(1);
    lotId = lots[0].id;
    const d = (await app.inject({ method: 'GET', url: `/api/lots/${lotId}`, headers: as('importer') })).json();
    expect(d.plots.length).toBe(30);
    expect(d.tree.length).toBe(31);
    const gj = (await app.inject({ method: 'GET', url: `/api/lots/${lotId}/geojson`, headers: as('importer') })).json();
    expect(gj.features).toHaveLength(30);
    expect(gj.features[0].properties.ProducerCountry).toBe('PE');
  });
  it('Verarbeitung ohne Herkunft oder mit Überziehung wird abgelehnt', async () => {
    const rec = (await app.inject({ method: 'GET', url: '/api/receptions', headers: as('tech') })).json();
    const used = rec.find((r: { available_kg: number }) => r.available_kg === 0);
    const r = await app.inject({ method: 'POST', url: '/api/process-steps', headers: as('tech'), payload: { kind: 'drying', inputs: [{ kind: 'reception', id: used.id, kg: 10 }], outputKg: 5, outputProduct: 'coffee_parchment' } });
    expect(r.statusCode).toBe(422);
    expect(r.json().error).toBe('OVERDRAWN');
  });
  it('PDFs werden erzeugt', async () => {
    const pdf = await app.inject({ method: 'GET', url: `/api/lots/${lotId}/risk.pdf?lang=de`, headers: as('importer') });
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.rawPayload.subarray(0, 4).toString()).toBe('%PDF');
    const plots = (await app.inject({ method: 'GET', url: '/api/plots', headers: as('tech') })).json();
    const sheet = await app.inject({ method: 'GET', url: `/api/plots/${plots[0].id}/sheet.pdf`, headers: as('tech') });
    expect(sheet.rawPayload.subarray(0, 4).toString()).toBe('%PDF');
  });
  it('DDS: Entwurf, Sperre bei Risiko, Einreichung (Mock), Referenznummer, Weitergabe', async () => {
    const draft = (await app.inject({ method: 'POST', url: '/api/dds', headers: as('importer'), payload: { lotId, activityType: 'IMPORT', countryOfActivity: 'DE' } })).json();
    expect(draft.risk.conclusion).toBe('not_negligible'); // Satellitenprüfung noch ausstehend
    const blocked = await app.inject({ method: 'POST', url: `/api/dds/${draft.id}/submit`, headers: as('importer'), payload: {} });
    expect(blocked.statusCode).toBe(422);
    const sub = await app.inject({ method: 'POST', url: `/api/dds/${draft.id}/submit`, headers: as('importer'), payload: { force: true } });
    expect(sub.statusCode).toBe(200);
    expect(sub.json().status).toBe('SUBMITTED');
    const ref = (await app.inject({ method: 'POST', url: `/api/dds/${draft.id}/refresh`, headers: as('importer') })).json();
    expect(ref.status).toBe('AVAILABLE');
    expect(ref.reference_number).toHaveLength(14);
    expect(ref.verification_number).toHaveLength(8);
    const fw = await app.inject({ method: 'POST', url: `/api/dds/${draft.id}/forward`, headers: as('importer'), payload: { counterpartyName: 'Rösterei Demo (SYNTH)' } });
    expect(fw.json().referenceNumber).toBe(ref.reference_number);
    const { asSystem } = await import('./db.js');
    const n = await asSystem(async (t) => (await t.query('SELECT count(*)::int n FROM billing_events')).rows[0].n);
    expect(n).toBe(0); // Abrechnung standardmäßig abgeschaltet
  });
  it('Freigabe verlangt Einwilligungen aller Bauern', async () => {
    const lots = (await app.inject({ method: 'GET', url: '/api/lots', headers: as('admin') })).json();
    const r = await app.inject({ method: 'POST', url: `/api/lots/${lots[0].id}/share`, headers: as('admin'), payload: { public: true, purpose: 'Página de compradores' } });
    expect(r.statusCode).toBe(422);
    expect(r.json().error).toBe('consent_missing');
  });
});

describe('Prüffälle', () => {
  it('Freigabe braucht Belege und Stellungnahme', async () => {
    const { asSystem } = await import('./db.js');
    const plots = (await app.inject({ method: 'GET', url: '/api/plots', headers: as('admin') })).json();
    const p = plots[5];
    const caseId = await asSystem(async (t) => {
      const c = (await t.query(`INSERT INTO deforestation_checks (org_id, plot_id, plot_version, status, confidence, provider, method_version) VALUES ($1,$2,1,'review','medium','test','t') RETURNING id`, [tokens.admin.orgId, p.id])).rows[0].id;
      return (await t.query(`INSERT INTO review_cases (org_id, plot_id, check_id) VALUES ($1,$2,$3) RETURNING id`, [tokens.admin.orgId, p.id, c])).rows[0].id;
    });
    const deny = await app.inject({ method: 'POST', url: `/api/reviews/${caseId}/decide`, headers: as('admin'), payload: { decision: 'approved', note: 'Café bajo sombra desde 2010' } });
    expect(deny.json().error).toBe('evidence_missing');
    const now = new Date().toISOString();
    await app.inject({ method: 'POST', url: '/api/sync/push', headers: as('tech'), payload: { mutations: [
      { mutationId: randomUUID(), entity: 'review_events', entityId: randomUUID(), op: 'upsert', baseVersion: 0, clientTs: now, data: { case_id: caseId, kind: 'planting_year', data: { year: 2010 } } },
      { mutationId: randomUUID(), entity: 'review_events', entityId: randomUUID(), op: 'upsert', baseVersion: 0, clientTs: now, data: { case_id: caseId, kind: 'coop_statement', data: { text: 'Sistema agroforestal existente antes de 2020.' } } },
    ] } });
    const tech = await app.inject({ method: 'POST', url: `/api/reviews/${caseId}/decide`, headers: as('tech'), payload: { decision: 'approved', note: 'Café bajo sombra desde 2010' } });
    expect(tech.statusCode).toBe(403);
    const ok = await app.inject({ method: 'POST', url: `/api/reviews/${caseId}/decide`, headers: as('admin'), payload: { decision: 'approved', note: 'Café bajo sombra desde 2010' } });
    expect(ok.statusCode).toBe(200);
  });
});

describe('Audit und Aufbewahrung', () => {
  it('Hash-Kette ist intakt; Löschen und Ändern sind gesperrt', async () => {
    const v = (await app.inject({ method: 'GET', url: '/api/audit/verify', headers: as('auditor') })).json();
    expect(v.intact).toBe(true);
    expect(v.entries).toBeGreaterThan(100);
    const { asSystem } = await import('./db.js');
    await expect(asSystem((t) => t.query('DELETE FROM farmers WHERE id = (SELECT id FROM farmers LIMIT 1)'))).rejects.toThrow(/Aufbewahrungspflicht/);
    await expect(asSystem((t) => t.query('UPDATE audit_log SET op = $1 WHERE id = 1', ['x']))).rejects.toThrow();
    await expect(asSystem((t) => t.query('UPDATE deforestation_checks SET status = $1', ['no_deforestation']))).rejects.toThrow(/unveränderbar/);
  });
  it('Komplettexport enthält alle Tabellen', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/export/full', headers: as('admin') });
    const lines = r.body.trim().split('\n').map((l) => JSON.parse(l));
    const tables = new Set(lines.map((l) => l.table));
    for (const tb of ['farmers', 'plots', 'consents', 'lots', 'audit_log', 'legal_documents']) expect(tables.has(tb)).toBe(true);
    expect(lines.find((l) => l.table === 'farmers').row.dni).toMatch(/^SINT/);
  });
});
