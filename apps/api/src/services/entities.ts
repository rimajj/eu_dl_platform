// Beschreibung der synchronisierbaren Entitäten: erlaubte Felder, Umwandlung, Rechte.
import type { SyncEntity } from '@chacra/shared';
import type { Action } from '../rbac.js';
import { blindIndex, decryptField, encryptField, maskDni } from '../crypto.js';

export interface FieldDef {
  /** Spaltenname in der DB (Standard: gleicher Name) */
  column?: string;
  kind?: 'text' | 'number' | 'bool' | 'json' | 'geom' | 'uuid' | 'uuid[]' | 'text[]' | 'date' | 'timestamp';
  /** schreibt mehrere Spalten (z. B. verschlüsselt + Blind-Index) */
  write?: (v: unknown) => Record<string, unknown>;
}

export interface EntityDef {
  table: SyncEntity;
  writeAction: Action;
  readAction: Action;
  /** Bauern dürfen schreiben, wenn der Datensatz zu ihrem farmer_id gehört (über diese Spalte / Parzelle) */
  farmerWritable?: boolean;
  /** Feld, das auf die Parzelle zeigt (für Bauern-Scope über plots.farmer_id) */
  plotField?: string;
  fields: Record<string, FieldDef>;
  /** SELECT-Ausdrücke für Pull */
  select: string;
  /** Nachbearbeitung einer Zeile für die Ausgabe (z. B. Entschlüsselung) */
  present?: (row: Record<string, unknown>, pii: boolean) => Record<string, unknown>;
  /** Wird bei Einfügen gesetzt, falls fehlend */
  defaults?: Record<string, unknown>;
  /** Pflichtfelder bei Neuanlage */
  required?: string[];
}

const meta = 'id, org_id, version, rev, updated_at, deleted_at';

export const ENTITIES: Record<SyncEntity, EntityDef> = {
  farmers: {
    table: 'farmers', writeAction: 'farmer.write', readAction: 'farmer.read',
    required: ['code', 'first_name', 'last_name'],
    fields: {
      code: {}, first_name: {}, last_name: {}, gender: {}, birth_year: { kind: 'number' }, village_id: { kind: 'uuid' },
      ppa_code: {}, member_since: { kind: 'date' }, status: {}, notes: {}, hires_workers: { kind: 'bool' },
      dni: { write: (v) => ({ dni_enc: encryptField(v as string), dni_hash: blindIndex(v as string) }) },
      phone: { write: (v) => ({ phone_enc: encryptField(v as string) }) },
    },
    select: `${meta}, code, first_name, last_name, gender, birth_year, village_id, ppa_code, member_since, status, notes, hires_workers, dni_enc, phone_enc, synthetic`,
    present: (r, pii) => {
      const dni = decryptField(r.dni_enc as string);
      const phone = decryptField(r.phone_enc as string);
      const { dni_enc: _a, phone_enc: _b, ...rest } = r;
      return { ...rest, dni: pii ? dni : maskDni(dni), phone: pii ? phone : phone ? '***' + phone.slice(-3) : null };
    },
  },
  plots: {
    table: 'plots', writeAction: 'plot.write', readAction: 'plot.read',
    required: ['farmer_id', 'code'],
    fields: {
      farmer_id: { kind: 'uuid' }, code: {}, name: {}, crop: {}, declared_area_ha: { kind: 'number' },
      geometry: { column: 'geom', kind: 'geom' }, geom_source: {}, accuracy_m: { kind: 'number' }, raw_coordinates: {},
      planting_year: { kind: 'number' }, renovation_year: { kind: 'number' }, agroforestry: { kind: 'bool' },
      shade_trees_per_ha: { kind: 'number' }, shade_species: { kind: 'text[]' }, expected_yield_kg: { kind: 'number' },
      altitude_m: { kind: 'number' }, variety: {}, status: {}, irrigated: { kind: 'bool' },
    },
    select: `${meta}, farmer_id, code, name, crop, declared_area_ha, measured_area_ha, ST_AsGeoJSON(geom, 7)::json AS geometry, geom_source, accuracy_m, raw_coordinates, planting_year, renovation_year, agroforestry, shade_trees_per_ha, shade_species, expected_yield_kg, altitude_m, variety, status, irrigated, synthetic`,
  },
  consents: {
    table: 'consents', writeAction: 'consent.write', readAction: 'farmer.read',
    required: ['farmer_id', 'purpose', 'text_version', 'method', 'granted_at'],
    fields: {
      farmer_id: { kind: 'uuid' }, purpose: {}, recipient_org_id: { kind: 'uuid' }, text_version: {}, method: {},
      signature_file_id: { kind: 'uuid' }, witness_name: {}, granted_at: { kind: 'timestamp' },
      revoked_at: { kind: 'timestamp' }, revoked_reason: {},
    },
    select: `${meta}, farmer_id, purpose, recipient_org_id, text_version, method, signature_file_id, witness_name, granted_at, revoked_at, revoked_reason`,
  },
  legal_documents: {
    table: 'legal_documents', writeAction: 'legal.write', readAction: 'legal.read',
    required: ['requirement_code'],
    fields: {
      requirement_code: {}, plot_id: { kind: 'uuid' }, farmer_id: { kind: 'uuid' }, file_id: { kind: 'uuid' }, number: {},
      issued_at: { kind: 'date' }, expires_at: { kind: 'date' }, notes: {},
    },
    select: `${meta}, requirement_code, plot_id, farmer_id, file_id, number, issued_at, expires_at, status, verified_by, verified_at, notes, auto_result`,
  },
  receptions: {
    table: 'receptions', writeAction: 'trace.write', readAction: 'trace.read',
    required: ['farmer_id', 'plot_ids', 'received_at', 'product', 'weight_kg'],
    fields: {
      farmer_id: { kind: 'uuid' }, plot_ids: { kind: 'uuid[]' }, received_at: { kind: 'timestamp' }, product: {},
      weight_kg: { kind: 'number' }, moisture_pct: { kind: 'number' }, quality: { kind: 'json' }, price_per_kg_pen: { kind: 'number' },
      receipt_no: {}, collection_center: {},
    },
    select: `${meta}, farmer_id, plot_ids, received_at, product, weight_kg, moisture_pct, quality, price_per_kg_pen, receipt_no, collection_center`,
  },
  fieldbook_entries: {
    table: 'fieldbook_entries', writeAction: 'farm.write', readAction: 'farm.read', farmerWritable: true, plotField: 'plot_id',
    required: ['plot_id', 'date', 'activity'],
    fields: { plot_id: { kind: 'uuid' }, date: { kind: 'date' }, activity: {}, product: {}, quantity: { kind: 'number' }, unit: {}, labour_days: { kind: 'number' }, notes: {}, photo_file_id: { kind: 'uuid' } },
    select: `${meta}, plot_id, date, activity, product, quantity, unit, labour_days, notes, photo_file_id`,
  },
  harvests: {
    table: 'harvests', writeAction: 'farm.write', readAction: 'farm.read', farmerWritable: true, plotField: 'plot_id',
    required: ['plot_id', 'season', 'harvest_date', 'product', 'kg'],
    fields: { plot_id: { kind: 'uuid' }, season: {}, harvest_date: { kind: 'date' }, product: {}, kg: { kind: 'number' }, notes: {} },
    select: `${meta}, plot_id, season, harvest_date, product, kg, notes`,
  },
  tasks: {
    table: 'tasks', writeAction: 'farm.write', readAction: 'farm.read', farmerWritable: true,
    required: ['title'],
    fields: { farmer_id: { kind: 'uuid' }, plot_id: { kind: 'uuid' }, title: {}, kind: {}, due_at: { kind: 'date' }, remind_at: { kind: 'timestamp' }, recurrence: {}, done_at: { kind: 'timestamp' }, assigned_to: { kind: 'uuid' }, notes: {} },
    select: `${meta}, farmer_id, plot_id, title, kind, due_at, remind_at, recurrence, done_at, assigned_to, notes`,
  },
  survey_responses: {
    table: 'survey_responses', writeAction: 'farm.write', readAction: 'farm.read', farmerWritable: true,
    required: ['survey_id', 'answers'],
    fields: { survey_id: { kind: 'uuid' }, farmer_id: { kind: 'uuid' }, answers: { kind: 'json' }, submitted_at: { kind: 'timestamp' } },
    select: `${meta}, survey_id, farmer_id, answers, submitted_at`,
  },
  review_events: {
    table: 'review_events', writeAction: 'review.write', readAction: 'check.read',
    required: ['case_id', 'kind'],
    fields: { case_id: { kind: 'uuid' }, kind: {}, data: { kind: 'json' }, file_id: { kind: 'uuid' } },
    select: `${meta}, case_id, kind, data, file_id, created_by, created_at`,
  },
};
