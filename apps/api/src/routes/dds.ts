// Sorgfaltserklärung (DDS): Entwurf aus einem Lot, Einreichung über TRACES (V4) oder Mock,
// Statusabfrage (Referenz- und Verifikationsnummer), Rücknahme, Weitergabe der Referenzen an nachgelagerte Käufer.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { toBase64Geojson } from '@chacra/shared';
import { asSystem, type Tx } from '../db.js';
import { guard, HttpError, tx } from '../http.js';
import { config } from '../config.js';
import { loadLotBundle } from '../services/lots.js';
import { traces, TracesValidationError, type DdsSubmission } from '../traces/gateway.js';
import { lotAccess } from './trace.js';

const HS_BY_PRODUCT: Record<string, { hs: string; es: string }> = {
  coffee_green: { hs: '090111', es: 'Café verde sin tostar, sin descafeinar' },
  coffee_parchment: { hs: '090111', es: 'Café pergamino sin tostar' },
  cocoa_dry: { hs: '180100', es: 'Cacao en grano, crudo' },
};

export async function buildDdsPayload(t: Tx, lotId: string, opts: { activityType: 'IMPORT' | 'EXPORT' | 'DOMESTIC'; operatorRole: 'OPERATOR' | 'REPRESENTATIVE_OPERATOR'; countryOfActivity?: string; geoLocationConfidential?: boolean; internalRef?: string; groupedDeclarations?: { referenceNumber: string; verificationNumber?: string }[]; anonymize?: boolean }) {
  const b = await loadLotBundle(t, lotId, { anonymize: opts.anonymize });
  if (!b) throw new HttpError(404, 'lot_not_found');
  const hs = b.lot.hs_code || HS_BY_PRODUCT[b.lot.product]?.hs;
  const payload: DdsSubmission = {
    operatorRole: opts.operatorRole,
    statement: {
      internalReferenceNumber: (opts.internalRef ?? b.lot.code).slice(0, 50),
      activityType: opts.activityType,
      countryOfActivity: opts.countryOfActivity,
      commodities: [{
        descriptors: { descriptionOfGoods: b.lot.description.slice(0, 150), goodsMeasure: { netWeight: Number(b.lot.weight_kg) } },
        hsHeading: hs,
        // Eine FeatureCollection mit allen Parzellen; Erzeugernamen stehen in den Properties
        producers: [{ country: 'PE', name: b.lot.org_name.slice(0, 500), geometryGeojson: toBase64Geojson(b.geojson) }],
      }],
      geoLocationConfidential: opts.geoLocationConfidential ?? false,
      groupedDeclarations: opts.groupedDeclarations?.length ? opts.groupedDeclarations : undefined,
    },
  };
  return { payload, bundle: b };
}

async function refreshStatus(t: Tx, ddsId: string) {
  const d = (await t.query('SELECT id, traces_uuid, environment, status FROM dds WHERE id=$1 FOR UPDATE', [ddsId])).rows[0];
  if (!d?.traces_uuid) return d;
  if (d.environment !== traces().mode) throw new HttpError(409, 'environment_mismatch', { dds: d.environment, server: traces().mode });
  const [o] = await traces().getDds([d.traces_uuid]);
  if (!o) return d;
  const r = (await t.query(`UPDATE dds SET status=$2, reference_number=coalesce($3, reference_number), verification_number=coalesce($4, verification_number), rejection_reason=$5, last_polled_at=now() WHERE id=$1 RETURNING *`,
    [ddsId, o.status, o.referenceNumber ?? null, o.verificationNumber ?? null, o.rejectionReason ?? null])).rows[0];
  return r;
}

export async function ddsRoutes(app: FastifyInstance) {
  app.get('/dds', async (req) => {
    const a = await guard(req, 'dds.read');
    const rows = await tx(a, async (t) => (await t.query(`SELECT d.id, d.lot_id, d.activity_type, d.status, d.environment, d.reference_number, d.verification_number, d.submitted_at, d.created_at, d.error,
      jsonb_extract_path_text(d.risk_assessment, 'conclusion') AS risk FROM dds d ORDER BY d.created_at DESC`)).rows);
    // Los-Codes auch für freigegebene Lose anderer Organisationen (Zugriff wurde beim Anlegen der DDS geprüft)
    const ids = [...new Set(rows.map((r) => r.lot_id).filter(Boolean))];
    const codes = new Map(ids.length ? (await asSystem((t) => t.query('SELECT id, code FROM lots WHERE id = ANY($1)', [ids]))).rows.map((r) => [r.id, r.code]) : []);
    return rows.map((r) => ({ ...r, lot_code: codes.get(r.lot_id) ?? null }));
  });

  app.get('/dds/:id', async (req) => {
    const a = await guard(req, 'dds.read');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return tx(a, async (t) => {
      const d = (await t.query('SELECT * FROM dds WHERE id=$1', [id])).rows[0];
      if (!d) throw new HttpError(404, 'not_found');
      const refs = (await t.query('SELECT * FROM dds_references WHERE dds_id=$1 ORDER BY created_at', [id])).rows;
      return { ...d, references: refs };
    });
  });

  /** Entwurf: baut Payload, GeoJSON und Risikobewertung aus einem Lot (eigenes oder freigegebenes). */
  app.post('/dds', async (req) => {
    const a = await guard(req, 'dds.write');
    const b = z.object({
      lotId: z.string().uuid(), activityType: z.enum(['IMPORT', 'EXPORT', 'DOMESTIC']).default('IMPORT'),
      operatorRole: z.enum(['OPERATOR', 'REPRESENTATIVE_OPERATOR']).default('OPERATOR'), countryOfActivity: z.string().length(2).optional(),
      geoLocationConfidential: z.boolean().default(false), internalRef: z.string().max(50).optional(),
      groupedDeclarations: z.array(z.object({ referenceNumber: z.string(), verificationNumber: z.string().optional() })).optional(),
    }).parse(req.body);
    const access = await lotAccess(a, b.lotId);
    const built = await (access === 'owner' ? tx(a, (t) => buildDdsPayload(t, b.lotId, b)) : asSystem((t) => buildDdsPayload(t, b.lotId, { ...b, anonymize: false })));
    return tx(a, async (t) => {
      const r = (await t.query(`INSERT INTO dds (org_id, lot_id, operator_org_id, operator_role, activity_type, internal_ref, payload, geojson, risk_assessment, environment, created_by, updated_by)
        VALUES ($1,$2,$1,$3,$4,$5,$6,$7,$8,$9,$10,$10) RETURNING id`, [a.orgId, b.lotId, b.operatorRole, b.activityType, built.payload.statement.internalReferenceNumber,
        JSON.stringify(built.payload), JSON.stringify(built.bundle.geojson), JSON.stringify(built.bundle.risk), traces().mode, a.userId])).rows[0];
      return { id: r.id, risk: built.bundle.risk, geojsonErrors: built.bundle.geojsonErrors, consentMissing: built.bundle.consentMissing, plots: built.bundle.plots.length };
    });
  });

  /**
   * Einreichung. Sperren: Risikobewertung nicht vernachlässigbar, GeoJSON-Fehler, fehlende Einwilligungen.
   * Abrechnung (optional): ein billing_event pro eingereichter DDS.
   */
  app.post('/dds/:id/submit', async (req) => {
    const a = await guard(req, 'dds.submit');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const q = z.object({ force: z.boolean().default(false) }).parse(req.body ?? {});
    const d = await tx(a, async (t) => {
      const d = (await t.query('SELECT * FROM dds WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!d) throw new HttpError(404, 'not_found');
      if (d.status !== 'draft' && d.status !== 'error') throw new HttpError(409, 'not_draft');
      if (d.risk_assessment?.conclusion !== 'negligible' && !q.force) throw new HttpError(422, 'risk_not_negligible', d.risk_assessment?.blockingPlots);
      await t.query(`UPDATE dds SET status='submitting', updated_by=$2 WHERE id=$1`, [id, a.userId]);
      return d;
    });
    try {
      const r = await traces().submitDds(d.payload);
      return tx(a, async (t) => {
        await t.query(`UPDATE dds SET status='SUBMITTED', traces_uuid=$2, submitted_at=now(), error=NULL, environment=$3 WHERE id=$1`, [id, r.uuid, traces().mode]);
        const org = (await t.query('SELECT billing_enabled FROM organizations WHERE id=$1', [a.orgId])).rows[0];
        if (config.billing.enabled && org?.billing_enabled) {
          await t.query(`INSERT INTO billing_events (payer_org_id, kind, dds_id, lot_id, amount_eur) VALUES ($1,'dds_submitted',$2,$3,$4)`, [a.orgId, id, d.lot_id, config.billing.perDdsEur]);
        }
        return { uuid: r.uuid, status: 'SUBMITTED', userMessage: r.userMessage };
      });
    } catch (e) {
      const msg = e instanceof TracesValidationError ? e.errors.join('; ') : (e as Error).message;
      await tx(a, (t) => t.query(`UPDATE dds SET status='error', error=$2 WHERE id=$1`, [id, msg.slice(0, 2000)]));
      throw new HttpError(e instanceof TracesValidationError ? 422 : 502, 'traces_error', msg);
    }
  });

  app.post('/dds/:id/refresh', async (req) => {
    const a = await guard(req, 'dds.read');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return tx(a, (t) => refreshStatus(t, id));
  });

  app.post('/dds/:id/withdraw', async (req) => {
    const a = await guard(req, 'dds.submit');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return tx(a, async (t) => {
      const d = (await t.query('SELECT traces_uuid FROM dds WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!d?.traces_uuid) throw new HttpError(409, 'not_submitted');
      const r = await traces().withdrawDds(d.traces_uuid);
      await t.query('UPDATE dds SET status=$2, updated_by=$3 WHERE id=$1', [id, r.status, a.userId]);
      return r;
    });
  });

  /** Referenz- und Verifikationsnummer an nachgelagerten Käufer weitergeben (Art. 4 Abs. 7 / Art. 5). */
  app.post('/dds/:id/forward', async (req) => {
    const a = await guard(req, 'dds.read');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const b = z.object({ counterpartyOrgId: z.string().uuid().optional(), counterpartyName: z.string().max(200).optional(), counterpartyEmail: z.string().email().optional() }).parse(req.body);
    if (!b.counterpartyOrgId && !b.counterpartyName) throw new HttpError(400, 'counterparty_required');
    return tx(a, async (t) => {
      const d = (await t.query('SELECT lot_id, reference_number, verification_number FROM dds WHERE id=$1', [id])).rows[0];
      if (!d?.reference_number) throw new HttpError(409, 'no_reference_yet');
      await t.query(`INSERT INTO dds_references (org_id, dds_id, lot_id, direction, reference_number, verification_number, counterparty_org_id, counterparty_name, counterparty_email, created_by)
        VALUES ($1,$2,$3,'forwarded',$4,$5,$6,$7,$8,$9)`, [a.orgId, id, d.lot_id, d.reference_number, d.verification_number, b.counterpartyOrgId ?? null, b.counterpartyName ?? null, b.counterpartyEmail ?? null, a.userId]);
      if (b.counterpartyOrgId) {
        await asSystem((s) => s.query(`INSERT INTO dds_references (org_id, dds_id, lot_id, direction, reference_number, verification_number, counterparty_org_id, created_by)
          VALUES ($1, NULL, NULL, 'received', $2, $3, $4, $5)`, [b.counterpartyOrgId, d.reference_number, d.verification_number, a.orgId, a.userId]));
      }
      return { referenceNumber: d.reference_number, verificationNumber: d.verification_number };
    });
  });

  /** Erhaltene Referenzen (von Lieferanten) erfassen bzw. anzeigen – Aufbewahrungspflicht nachgelagerter Akteure */
  app.get('/dds-references', async (req) => {
    const a = await guard(req, 'dds.read');
    return tx(a, async (t) => (await t.query('SELECT * FROM dds_references ORDER BY created_at DESC')).rows);
  });
  app.post('/dds-references', async (req) => {
    const a = await guard(req, 'dds.read');
    const b = z.object({ referenceNumber: z.string().min(5).max(40), verificationNumber: z.string().max(40).optional(), counterpartyName: z.string().max(200), lotId: z.string().uuid().optional() }).parse(req.body);
    return tx(a, async (t) => {
      await t.query(`INSERT INTO dds_references (org_id, lot_id, direction, reference_number, verification_number, counterparty_name, created_by) VALUES ($1,$2,'received',$3,$4,$5,$6)`,
        [a.orgId, b.lotId ?? null, b.referenceNumber, b.verificationNumber ?? null, b.counterpartyName, a.userId]);
      return { ok: true };
    });
  });

  app.get('/traces/echo', async (req) => {
    await guard(req, 'dds.read');
    return { mode: traces().mode, echo: await traces().echo('chacra') };
  });
}
