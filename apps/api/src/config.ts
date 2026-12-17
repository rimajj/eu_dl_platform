// Konfiguration ausschließlich über Umgebungsvariablen (siehe .env.example).
function env(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`Umgebungsvariable ${name} fehlt`);
  return v;
}

export const config = {
  port: Number(env('PORT', '3000')),
  databaseUrl: env('DATABASE_URL', 'postgres://chacra_app:change-me@localhost:5432/chacra'),
  adminDatabaseUrl: env('ADMIN_DATABASE_URL', 'postgres://postgres:dev@localhost:5432/chacra'),
  appDbPassword: env('APP_DB_PASSWORD', 'change-me'),
  jwtSecret: env('JWT_SECRET', 'dev-only-secret-change-me-dev-only-secret'),
  /** 32 Byte Base64 – Schlüssel für Feldverschlüsselung (DNI, Telefon) */
  fieldKey: env('FIELD_ENCRYPTION_KEY', 'ZGV2LW9ubHktZmllbGQta2V5LWNoYW5nZS1tZS0zMmI='),
  /** Schlüssel für Blind-Index (Suche nach DNI ohne Klartext) */
  blindIndexKey: env('BLIND_INDEX_KEY', 'dev-only-blind-index-key'),
  storageDir: env('STORAGE_DIR', './data/files'),
  publicUrl: env('PUBLIC_URL', 'http://localhost:3000'),
  webDist: process.env.WEB_DIST ?? '',
  otpAdapter: env('OTP_ADAPTER', 'console') as 'console' | 'twilio' | 'whatsapp_cloud',
  tracesMode: env('TRACES_MODE', 'mock') as 'mock' | 'acceptance' | 'production',
  tracesUsername: process.env.TRACES_USERNAME ?? '',
  tracesAuthKey: process.env.TRACES_AUTH_KEY ?? '',
  tracesClientId: process.env.TRACES_WEBSERVICE_CLIENT_ID ?? 'eudr-test',
  billing: {
    enabled: env('BILLING_ENABLED', 'false') === 'true',
    perDdsEur: Number(env('BILLING_PER_DDS_EUR', '5')),
    perShipmentEur: Number(env('BILLING_PER_SHIPMENT_EUR', '0')),
  },
  corsOrigin: env('CORS_ORIGIN', '*'),
  maxUploadBytes: Number(env('MAX_UPLOAD_BYTES', String(20 * 1024 * 1024))),
  logLevel: env('LOG_LEVEL', 'info'),
};
