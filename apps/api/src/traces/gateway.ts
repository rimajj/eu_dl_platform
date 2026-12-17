// Schnittstelle zum EU-Informationssystem (TRACES, EUDR API V4).
// Zwei Implementierungen mit identischer Schnittstelle:
//  - MockTraces: lokal, für Entwicklung, Tests und solange keine Zugangsdaten vorliegen (SETUP-CREDENTIALS.md)
//  - EudrTraces: echte SOAP-Aufrufe über die Bibliothek eudr-api-client (AGPL-3.0) gegen acceptance/production
import { createRequire } from 'node:module';
import { randomUUID, createHash } from 'node:crypto';
import { config } from '../config.js';

export interface DdsStatement {
  internalReferenceNumber?: string;
  activityType: 'IMPORT' | 'EXPORT' | 'DOMESTIC';
  countryOfActivity?: string;
  borderCrossCountry?: string;
  comment?: string;
  commodities: {
    descriptors: { descriptionOfGoods: string; goodsMeasure: { netWeight?: number; supplementaryUnit?: number; supplementaryUnitQualifier?: string } };
    hsHeading: string;
    producers: { country: string; name?: string; geometryGeojson: string }[];
  }[];
  geoLocationConfidential: boolean;
  groupedDeclarations?: { referenceNumber: string; verificationNumber?: string }[];
}

export interface DdsSubmission { operatorRole: 'OPERATOR' | 'REPRESENTATIVE_OPERATOR'; statement: DdsStatement }

export interface DdsOverview {
  uuid: string;
  internalReferenceNumber?: string;
  referenceNumber?: string;
  verificationNumber?: string;
  status: string;
  rejectionReason?: string;
  date?: string;
}

export interface TracesGateway {
  readonly mode: 'mock' | 'acceptance' | 'production';
  echo(message: string): Promise<string>;
  submitDds(s: DdsSubmission): Promise<{ uuid: string; userMessage?: string | null }>;
  amendDds(uuid: string, s: DdsSubmission): Promise<{ uuid: string; status: string }>;
  withdrawDds(uuid: string): Promise<{ uuid: string; status: string }>;
  getDds(uuids: string[]): Promise<DdsOverview[]>;
}

/** Validierung wie im Informationssystem (Teilmenge der "API and UI Validation Rules"). */
export function validateSubmission(s: DdsSubmission): string[] {
  const e: string[] = [];
  const st = s.statement;
  if (!['IMPORT', 'EXPORT', 'DOMESTIC'].includes(st.activityType)) e.push('activityType');
  if (!st.commodities?.length) e.push('commodities: min 1');
  if (st.commodities?.length > 200) e.push('commodities: max 200');
  if (st.internalReferenceNumber && st.internalReferenceNumber.length > 50) e.push('internalReferenceNumber: max 50');
  if (st.comment && st.comment.length > 2000) e.push('comment: max 2000');
  st.commodities?.forEach((c, i) => {
    if (!/^\d{2,10}$/.test(c.hsHeading)) e.push(`commodities[${i}].hsHeading`);
    if (!c.descriptors.descriptionOfGoods || c.descriptors.descriptionOfGoods.length > 150) e.push(`commodities[${i}].descriptionOfGoods`);
    if (st.activityType !== 'DOMESTIC' && !(c.descriptors.goodsMeasure.netWeight! > 0)) e.push(`commodities[${i}].netWeight required for ${st.activityType}`);
    if (!c.producers?.length) e.push(`commodities[${i}].producers`);
    c.producers?.forEach((p, j) => {
      if (!/^[A-Z]{2}$/.test(p.country)) e.push(`commodities[${i}].producers[${j}].country`);
      if (!st.geoLocationConfidential && !p.geometryGeojson) e.push(`commodities[${i}].producers[${j}].geometryGeojson`);
    });
  });
  const bytes = st.commodities?.reduce((n, c) => n + c.producers.reduce((m, p) => m + (p.geometryGeojson?.length ?? 0) * 0.75, 0), 0) ?? 0;
  if (bytes > 25 * 1024 * 1024) e.push('geojson > 25 MB');
  return e;
}

export class TracesValidationError extends Error {
  constructor(public errors: string[]) { super('BusinessRulesValidationException: ' + errors.join('; ')); }
}

/** Mock mit gleichem Verhalten wie V4: SUBMITTED → AVAILABLE beim nächsten Abruf, 72-h-Fenster für amend/withdraw. */
export class MockTraces implements TracesGateway {
  readonly mode = 'mock' as const;
  private store = new Map<string, DdsOverview & { availableAt?: number; submission: DdsSubmission; polled: number }>();
  async echo(message: string) { return `MOCK:${message}`; }
  async submitDds(s: DdsSubmission) {
    const errors = validateSubmission(s);
    if (errors.length) throw new TracesValidationError(errors);
    for (const g of s.statement.groupedDeclarations ?? []) {
      const ref = [...this.store.values()].find((x) => x.referenceNumber === g.referenceNumber);
      if (ref && ref.status !== 'AVAILABLE') throw new TracesValidationError([`grouped ${g.referenceNumber} not AVAILABLE`]);
    }
    const uuid = randomUUID();
    this.store.set(uuid, { uuid, internalReferenceNumber: s.statement.internalReferenceNumber, status: 'SUBMITTED', submission: s, polled: 0, date: new Date().toISOString() });
    return { uuid, userMessage: 'MOCK: no real submission to the EU Information System' };
  }
  async getDds(uuids: string[]) {
    if (uuids.length > 100) throw new Error('max 100 UUIDs');
    return uuids.flatMap((u) => {
      const d = this.store.get(u);
      if (!d) return [];
      d.polled++;
      if (d.status === 'SUBMITTED') {
        const h = createHash('sha256').update(u).digest('hex').toUpperCase();
        d.status = 'AVAILABLE';
        d.availableAt = Date.now();
        d.referenceNumber = `26PE${h.slice(0, 10)}`; // 14 Zeichen
        d.verificationNumber = h.slice(10, 18);
      }
      const { submission: _s, polled: _p, availableAt: _a, ...o } = d;
      return [o];
    });
  }
  private within72h(uuid: string) {
    const d = this.store.get(uuid);
    if (!d) throw new Error('NotFoundException');
    if (d.availableAt && Date.now() - d.availableAt > 72 * 3600 * 1000) throw new Error('EUDR_API_AMEND_DEADLINE_ELAPSED');
    return d;
  }
  async amendDds(uuid: string, s: DdsSubmission) {
    const d = this.within72h(uuid);
    if (s.statement.groupedDeclarations?.length) throw new TracesValidationError(['EUDR-GROUPING-NOT-ALLOWED-ON-AMEND']);
    const errors = validateSubmission(s);
    if (errors.length) throw new TracesValidationError(errors);
    d.submission = s;
    return { uuid, status: d.status };
  }
  async withdrawDds(uuid: string) {
    const d = this.within72h(uuid);
    d.status = 'WITHDRAWN';
    return { uuid, status: d.status };
  }
}

/** Echte Anbindung (benötigt EU-Login, TRACES-Operator-Rolle und Webservice-Schlüssel). */
export class EudrTraces implements TracesGateway {
  private submission: any; private retrieval: any; private echoClient: any;
  constructor(readonly mode: 'acceptance' | 'production') {
    if (!config.tracesUsername || !config.tracesAuthKey) throw new Error('TRACES_USERNAME / TRACES_AUTH_KEY fehlen (SETUP-CREDENTIALS.md)');
    const require = createRequire(import.meta.url);
    const lib = require('eudr-api-client');
    const cfg = {
      username: config.tracesUsername, password: config.tracesAuthKey,
      webServiceClientId: mode === 'production' ? (config.tracesClientId || 'eudr-repository') : (config.tracesClientId || 'eudr-test'),
      ssl: true, timestampValidity: 60, timeout: 30000,
    };
    this.submission = new lib.EudrSubmissionClientV4(cfg);
    this.retrieval = new lib.EudrRetrievalClientV4(cfg);
    this.echoClient = new lib.EudrEchoClient(cfg);
  }
  async echo(message: string) { const r = await this.echoClient.echo(message); return String(r?.status ?? r?.message ?? JSON.stringify(r)); }
  async submitDds(s: DdsSubmission) {
    const errors = validateSubmission(s);
    if (errors.length) throw new TracesValidationError(errors);
    const r = await this.submission.submitDds(s);
    return { uuid: r.uuid, userMessage: r.userMessage ?? null };
  }
  async amendDds(uuid: string, s: DdsSubmission) { const r = await this.submission.amendDds(uuid, s.statement); return { uuid, status: r.status ?? 'AVAILABLE' }; }
  async withdrawDds(uuid: string) { const r = await this.submission.withdrawDds(uuid); return { uuid, status: r.status ?? 'WITHDRAWN' }; }
  async getDds(uuids: string[]) {
    const r = await this.retrieval.getDds(uuids);
    return (r.ddsInfo ?? []).map((d: any) => ({ uuid: d.identifier ?? d.uuid, internalReferenceNumber: d.internalReferenceNumber, referenceNumber: d.referenceNumber, verificationNumber: d.verificationNumber, status: d.status, rejectionReason: d.rejectionReason, date: d.date }));
  }
}

let instance: TracesGateway | null = null;
export function traces(): TracesGateway {
  if (!instance) instance = config.tracesMode === 'mock' ? new MockTraces() : new EudrTraces(config.tracesMode);
  return instance;
}
export function setTraces(g: TracesGateway) { instance = g; }
