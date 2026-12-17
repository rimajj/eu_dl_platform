// Rechte pro Rolle. Mandantentrennung erzwingt zusätzlich die Datenbank (RLS).
import type { Role } from '@chacra/shared';

export type Action =
  | 'farmer.read' | 'farmer.write' | 'farmer.read_pii'
  | 'plot.read' | 'plot.write'
  | 'consent.write'
  | 'check.read' | 'check.run' | 'review.write' | 'review.decide'
  | 'legal.read' | 'legal.write' | 'legal.verify'
  | 'trace.read' | 'trace.write'
  | 'lot.read' | 'lot.write' | 'share.write'
  | 'dds.read' | 'dds.write' | 'dds.submit'
  | 'farm.read' | 'farm.write' | 'survey.write' | 'account.read' | 'account.write'
  | 'audit.read' | 'export.full' | 'org.admin' | 'import.run';

const ALL: Action[] = ['farmer.read', 'farmer.write', 'farmer.read_pii', 'plot.read', 'plot.write', 'consent.write', 'check.read', 'check.run', 'review.write', 'review.decide', 'legal.read', 'legal.write', 'legal.verify', 'trace.read', 'trace.write', 'lot.read', 'lot.write', 'share.write', 'dds.read', 'dds.write', 'dds.submit', 'farm.read', 'farm.write', 'survey.write', 'account.read', 'account.write', 'audit.read', 'export.full', 'org.admin', 'import.run'];

export const PERMISSIONS: Record<Role, Action[]> = {
  platform_admin: ALL,
  coop_admin: ALL,
  technician: ['farmer.read', 'farmer.write', 'farmer.read_pii', 'plot.read', 'plot.write', 'consent.write', 'check.read', 'review.write', 'legal.read', 'legal.write', 'trace.read', 'trace.write', 'lot.read', 'farm.read', 'farm.write', 'account.read', 'import.run'],
  // Bauer: nur eigene Daten (zusätzlich gefiltert über memberships.farmer_id)
  farmer: ['farmer.read', 'plot.read', 'check.read', 'legal.read', 'farm.read', 'farm.write', 'account.read'],
  exporter: ['lot.read', 'lot.write', 'dds.read', 'dds.write', 'trace.read', 'check.read', 'legal.read', 'share.write'],
  importer: ['lot.read', 'dds.read', 'dds.write', 'dds.submit', 'check.read', 'legal.read'],
  auditor: ['farmer.read', 'plot.read', 'check.read', 'legal.read', 'trace.read', 'lot.read', 'dds.read', 'farm.read', 'account.read', 'audit.read'],
};

export function can(roles: Role[], action: Action): boolean {
  return roles.some((r) => PERMISSIONS[r]?.includes(action));
}
