// Gemeinsame Typen für API, PWA und Tests.
import type { Geometry, Point, Polygon, MultiPolygon, Position } from 'geojson';
export type { Geometry, Point, Polygon, MultiPolygon, Position };

export const ROLES = ['farmer', 'technician', 'coop_admin', 'exporter', 'importer', 'auditor', 'platform_admin'] as const;
export type Role = (typeof ROLES)[number];

export const ORG_TYPES = ['cooperative', 'exporter', 'importer', 'platform'] as const;
export type OrgType = (typeof ORG_TYPES)[number];

export const CROPS = ['coffee', 'cocoa'] as const;
export type Crop = (typeof CROPS)[number];

export type Severity = 'error' | 'warning' | 'info';

export interface Issue {
  code: string;
  severity: Severity;
  /** i18n key, z. B. "rule.GEOM_SELF_INTERSECTION" */
  messageKey: string;
  params?: Record<string, string | number>;
}

export interface PlotInput {
  id?: string;
  code?: string;
  farmerId?: string;
  crop?: Crop;
  declaredAreaHa?: number | null;
  geometry?: Geometry | null;
  /** Originaltext der Koordinaten, falls bekannt (z. B. aus CSV), um Nachkommastellen prüfen zu können */
  rawCoordinates?: string | null;
  accuracyM?: number | null;
  expectedYieldKg?: number | null;
  plantingYear?: number | null;
}

export type DeforestationStatus = 'no_deforestation' | 'review' | 'possible_deforestation' | 'pending' | 'error';
export type Confidence = 'high' | 'medium' | 'low';
export type Traffic = 'green' | 'yellow' | 'red' | 'grey';

/** Eine Änderung aus der Offline-Outbox */
export interface SyncMutation {
  /** UUID, vom Client erzeugt – macht Push idempotent */
  mutationId: string;
  entity: SyncEntity;
  entityId: string;
  op: 'upsert' | 'delete';
  /** Version, auf der die Änderung beruht (0 = neu) */
  baseVersion: number;
  /** Nur geänderte Felder */
  data: Record<string, unknown>;
  /** Zeitpunkt der Änderung auf dem Gerät (ISO) */
  clientTs: string;
}

export const SYNC_ENTITIES = [
  'farmers', 'plots', 'consents', 'legal_documents', 'receptions', 'fieldbook_entries',
  'harvests', 'tasks', 'survey_responses', 'review_events',
] as const;
export type SyncEntity = (typeof SYNC_ENTITIES)[number];

export interface SyncPushResult {
  applied: { mutationId: string; entityId: string; version: number }[];
  duplicates: string[];
  conflicts: { mutationId: string; entityId: string; fields: string[]; serverVersion: number; resolution: 'server_kept' | 'merged' | 'manual' }[];
  rejected: { mutationId: string; reason: string }[];
}

export interface GpsFix {
  lat: number;
  lon: number;
  accuracy: number; // Meter
  ts: number; // ms
  altitude?: number | null;
}
