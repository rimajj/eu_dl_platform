// Einfacher, transaktionaler Migrations-Runner (SQL-Dateien in apps/api/migrations, alphabetisch).
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { config } from './config.js';
import { PERU_LEGAL_CATALOG } from '@chacra/shared';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../migrations');

export async function migrate(url = config.adminDatabaseUrl, log = console.log): Promise<string[]> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const done = new Set((await c.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
    const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
    const applied: string[] = [];
    for (const f of files) {
      if (done.has(f)) continue;
      const sql = await readFile(path.join(dir, f), 'utf8');
      await c.query('BEGIN');
      try {
        await c.query(sql);
        await c.query('INSERT INTO schema_migrations (name) VALUES ($1)', [f]);
        await c.query('COMMIT');
        applied.push(f);
        log(`migriert: ${f}`);
      } catch (e) {
        await c.query('ROLLBACK');
        throw new Error(`Migration ${f} fehlgeschlagen: ${(e as Error).message}`);
      }
    }
    // Passwort der Anwendungsrolle aus der Umgebung setzen
    await c.query(`ALTER ROLE chacra_app PASSWORD '${config.appDbPassword.replace(/'/g, "''")}'`);
    // Legalitäts-Katalog (Peru) einspielen/aktualisieren; von der Kooperative deaktivierte Punkte bleiben deaktiviert
    for (const r of PERU_LEGAL_CATALOG) {
      await c.query(`INSERT INTO legal_requirements (code, scope, category, any_of_group, required, validity_months, automatic, legal_basis, authority, ref, applies_if)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (code) DO UPDATE SET scope=EXCLUDED.scope, category=EXCLUDED.category, any_of_group=EXCLUDED.any_of_group,
        required=EXCLUDED.required, validity_months=EXCLUDED.validity_months, automatic=EXCLUDED.automatic, legal_basis=EXCLUDED.legal_basis, authority=EXCLUDED.authority,
        ref=EXCLUDED.ref, applies_if=EXCLUDED.applies_if`,
        [r.code, r.scope, r.category, r.anyOfGroup ?? null, r.required, r.validityMonths ?? null, r.automatic ?? false, r.legalBasis, r.authority, r.ref ?? null, r.appliesIf ? JSON.stringify(r.appliesIf) : null]);
    }
    return applied;
  } finally {
    await c.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  migrate().then(() => process.exit(0)).catch((e) => { console.error(e.message); process.exit(1); });
}
