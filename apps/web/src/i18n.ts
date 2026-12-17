// Oberflächentexte. Spanisch ist Referenz. Quechua fällt auf Spanisch zurück, bis übersetzt
// (Schlüssel in UI.qu ergänzen). Regeltexte (rule.*, status.*) kommen aus @chacra/shared.
import { t as sharedT, type Locale, LOCALES } from '@chacra/shared';
import { useSyncExternalStore } from 'react';

type Dict = Record<string, string>;

const es: Dict = {
  app: 'Chacra Abierta', login: 'Ingresar', email_or_phone: 'Correo o celular', password: 'Contraseña',
  otp_login: 'Ingresar con código SMS/WhatsApp', send_code: 'Enviar código', code: 'Código', logout: 'Salir',
  home: 'Inicio', farmers: 'Productores', plots: 'Parcelas', maps: 'Mapas sin conexión', sync: 'Sincronizar',
  checks: 'Deforestación', legality: 'Legalidad', lots: 'Lotes y DDS', imports: 'Importar', farm: 'Gestión de finca',
  admin: 'Administración', offline: 'Sin conexión', online: 'En línea', pending: 'pendientes', files_pending: 'archivos pendientes',
  last_sync: 'Última sincronización', never: 'nunca', sync_now: 'Sincronizar ahora', search: 'Buscar',
  new_farmer: 'Nuevo productor', first_name: 'Nombres', last_name: 'Apellidos', dni: 'DNI', phone: 'Celular', village: 'Caserío',
  gender: 'Sexo', birth_year: 'Año de nacimiento', save: 'Guardar', cancel: 'Cancelar', saved_offline: 'Guardado en el equipo. Se enviará al haber señal.',
  consents: 'Consentimientos', consent_text: 'Autorizo a la cooperativa a registrar y usar mis datos para el fin indicado. Puedo revocar este permiso en cualquier momento.',
  sign_here: 'Firme aquí', clear: 'Borrar', grant: 'Registrar consentimiento', revoke: 'Revocar', revoked: 'Revocado', witness: 'Testigo',
  new_plot: 'Nueva parcela', capture: 'Capturar ubicación', mode_walk: 'Caminar el borde', mode_point: 'Punto (finca < 4 ha)', mode_draw: 'Dibujar en el mapa',
  start: 'Iniciar', stop: 'Terminar', accuracy: 'Precisión', points: 'puntos', area: 'Área', declared_area: 'Área declarada (ha)',
  crop: 'Cultivo', coffee: 'Café', cocoa: 'Cacao', planting_year: 'Año de siembra', expected_yield: 'Cosecha esperada (kg)',
  agroforestry: 'Sistema agroforestal (con sombra)', shade_trees: 'Árboles de sombra por ha', variety: 'Variedad',
  issues: 'Observaciones', no_issues: 'Sin observaciones. Lista para la DDS.', photos: 'Fotos', take_photo: 'Tomar foto',
  gps_waiting: 'Esperando señal GPS…', gps_denied: 'El GPS no está permitido. Actívelo en el navegador.', undo: 'Deshacer punto',
  wait_fixes: 'Mantenga el equipo quieto: promediando posiciones', download_area: 'Descargar zona visible', tiles: 'mosaicos',
  stored: 'Guardado', delete: 'Borrar', zoom_hint: 'Acerque el mapa a la zona de trabajo y descargue los niveles 10 a 17.',
  conflicts: 'Conflictos', rejected: 'Rechazados', outbox: 'Cola de envío', retry: 'Reintentar', resolve: 'Resolver',
  status: 'Estado', reviews: 'Revisiones', decide: 'Decidir', approve: 'Aprobar', reject: 'Rechazar', evidence: 'Evidencia',
  coop_statement: 'Declaración de la cooperativa', run_checks: 'Revisar todas las parcelas', alerts: 'Alertas',
  risk_picture: 'Panorama de riesgo', traffic: 'Semáforo', documents: 'Documentos', expires: 'Vence', verify: 'Verificar',
  receptions: 'Acopio', process: 'Proceso', new_lot: 'Nuevo lote', download_geojson: 'GeoJSON UE', risk_pdf: 'Evaluación de riesgo (PDF)',
  share: 'Compartir', dds_draft: 'Borrador DDS', submit: 'Enviar a TRACES', reference: 'Número de referencia', verification: 'Número de verificación',
  template: 'Descargar plantilla', preview: 'Vista previa', import: 'Importar', tasks: 'Tareas', fieldbook: 'Cuaderno de campo',
  harvests: 'Cosechas', surveys: 'Encuestas', accounts: 'Cuentas', calendar: 'Generar calendario', audit: 'Bitácora', export_all: 'Exportar todo',
  verify_chain: 'Verificar integridad', synthetic: 'SINTÉTICO', language: 'Idioma', loading: 'Cargando…', error: 'Error',
  online_only: 'Esta vista necesita conexión.', kg: 'kg', date: 'Fecha', farmer: 'Productor', plot: 'Parcela', notes: 'Notas',
  activity: 'Actividad', season: 'Campaña', irrigated: 'Con riego (no secano)', hires_workers: 'Contrata trabajadores fuera de la familia', add: 'Agregar', done: 'Hecho', open: 'Abierto', amount: 'Monto', balance: 'Saldo',
};

const en: Dict = {
  login: 'Sign in', email_or_phone: 'Email or mobile', password: 'Password', otp_login: 'Sign in with SMS/WhatsApp code', send_code: 'Send code', code: 'Code',
  logout: 'Sign out', home: 'Home', farmers: 'Farmers', plots: 'Plots', maps: 'Offline maps', sync: 'Sync', checks: 'Deforestation', legality: 'Legality',
  lots: 'Lots & DDS', imports: 'Import', farm: 'Farm management', admin: 'Administration', offline: 'Offline', online: 'Online', pending: 'pending',
  files_pending: 'files pending', last_sync: 'Last sync', never: 'never', sync_now: 'Sync now', search: 'Search', new_farmer: 'New farmer',
  first_name: 'First names', last_name: 'Last names', phone: 'Mobile', village: 'Village', gender: 'Gender', birth_year: 'Birth year', save: 'Save', cancel: 'Cancel',
  saved_offline: 'Saved on this device. Will be sent when online.', consents: 'Consents',
  consent_text: 'I authorise the cooperative to record and use my data for the stated purpose. I can revoke this at any time.',
  sign_here: 'Sign here', clear: 'Clear', grant: 'Record consent', revoke: 'Revoke', revoked: 'Revoked', witness: 'Witness', new_plot: 'New plot',
  capture: 'Capture location', mode_walk: 'Walk the boundary', mode_point: 'Point (farm < 4 ha)', mode_draw: 'Draw on map', start: 'Start', stop: 'Finish',
  accuracy: 'Accuracy', points: 'points', area: 'Area', declared_area: 'Declared area (ha)', crop: 'Crop', coffee: 'Coffee', cocoa: 'Cocoa',
  planting_year: 'Planting year', expected_yield: 'Expected harvest (kg)', agroforestry: 'Agroforestry (shade)', shade_trees: 'Shade trees per ha', variety: 'Variety',
  issues: 'Issues', no_issues: 'No issues. Ready for the DDS.', photos: 'Photos', take_photo: 'Take photo', gps_waiting: 'Waiting for GPS…',
  gps_denied: 'GPS not allowed. Enable it in the browser.', undo: 'Undo point', wait_fixes: 'Hold still: averaging positions', download_area: 'Download visible area',
  tiles: 'tiles', stored: 'Stored', delete: 'Delete', zoom_hint: 'Zoom to the work area and download levels 10 to 17.', conflicts: 'Conflicts', rejected: 'Rejected',
  outbox: 'Outbox', retry: 'Retry', resolve: 'Resolve', status: 'Status', reviews: 'Reviews', decide: 'Decide', approve: 'Approve', reject: 'Reject',
  evidence: 'Evidence', coop_statement: 'Cooperative statement', run_checks: 'Check all plots', alerts: 'Alerts', risk_picture: 'Risk picture', traffic: 'Traffic light',
  documents: 'Documents', expires: 'Expires', verify: 'Verify', receptions: 'Collection', process: 'Process', new_lot: 'New lot', download_geojson: 'EU GeoJSON',
  risk_pdf: 'Risk assessment (PDF)', share: 'Share', dds_draft: 'DDS draft', submit: 'Submit to TRACES', reference: 'Reference number',
  verification: 'Verification number', template: 'Download template', preview: 'Preview', import: 'Import', tasks: 'Tasks', fieldbook: 'Field book',
  harvests: 'Harvests', surveys: 'Surveys', accounts: 'Accounts', calendar: 'Generate calendar', audit: 'Audit log', export_all: 'Export everything',
  verify_chain: 'Verify integrity', synthetic: 'SYNTHETIC', language: 'Language', loading: 'Loading…', error: 'Error', online_only: 'This view needs a connection.',
  irrigated: 'Irrigated (not rain-fed)', hires_workers: 'Hires non-family workers', date: 'Date', farmer: 'Farmer', plot: 'Plot', notes: 'Notes', activity: 'Activity', season: 'Season', add: 'Add', done: 'Done', open: 'Open', amount: 'Amount', balance: 'Balance',
};

const de: Dict = {
  login: 'Anmelden', email_or_phone: 'E-Mail oder Handy', password: 'Passwort', otp_login: 'Mit SMS/WhatsApp-Code anmelden', send_code: 'Code senden', code: 'Code',
  logout: 'Abmelden', home: 'Start', farmers: 'Bauern', plots: 'Parzellen', maps: 'Offline-Karten', sync: 'Synchronisieren', checks: 'Entwaldung', legality: 'Legalität',
  lots: 'Lose & DDS', imports: 'Import', farm: 'Betrieb', admin: 'Verwaltung', offline: 'Offline', online: 'Online', pending: 'ausstehend', files_pending: 'Dateien ausstehend',
  last_sync: 'Letzte Synchronisierung', never: 'nie', sync_now: 'Jetzt synchronisieren', search: 'Suchen', new_farmer: 'Neuer Bauer', first_name: 'Vornamen',
  last_name: 'Nachnamen', phone: 'Handy', village: 'Dorf', gender: 'Geschlecht', birth_year: 'Geburtsjahr', save: 'Speichern', cancel: 'Abbrechen',
  saved_offline: 'Auf dem Gerät gespeichert. Wird bei Netz gesendet.', consents: 'Einwilligungen',
  consent_text: 'Ich erlaube der Kooperative, meine Daten für den genannten Zweck zu erfassen und zu nutzen. Ich kann das jederzeit widerrufen.',
  sign_here: 'Hier unterschreiben', clear: 'Löschen', grant: 'Einwilligung erfassen', revoke: 'Widerrufen', revoked: 'Widerrufen', witness: 'Zeuge',
  new_plot: 'Neue Parzelle', capture: 'Lage erfassen', mode_walk: 'Grenze ablaufen', mode_point: 'Punkt (unter 4 ha)', mode_draw: 'Auf Karte zeichnen', start: 'Start',
  stop: 'Fertig', accuracy: 'Genauigkeit', points: 'Punkte', area: 'Fläche', declared_area: 'Angegebene Fläche (ha)', crop: 'Kultur', coffee: 'Kaffee', cocoa: 'Kakao',
  planting_year: 'Pflanzjahr', expected_yield: 'Erwartete Ernte (kg)', agroforestry: 'Agroforst (Schatten)', shade_trees: 'Schattenbäume je ha', variety: 'Sorte',
  issues: 'Hinweise', no_issues: 'Keine Hinweise. Bereit für die DDS.', photos: 'Fotos', take_photo: 'Foto aufnehmen', gps_waiting: 'Warte auf GPS…',
  gps_denied: 'GPS nicht erlaubt. Im Browser freigeben.', undo: 'Punkt zurück', wait_fixes: 'Gerät ruhig halten: Positionen werden gemittelt',
  download_area: 'Sichtbaren Bereich laden', tiles: 'Kacheln', stored: 'Gespeichert', delete: 'Löschen', zoom_hint: 'Auf das Arbeitsgebiet zoomen und Stufen 10 bis 17 laden.',
  conflicts: 'Konflikte', rejected: 'Abgelehnt', outbox: 'Warteschlange', retry: 'Erneut', resolve: 'Auflösen', status: 'Status', reviews: 'Prüffälle', decide: 'Entscheiden',
  approve: 'Freigeben', reject: 'Ablehnen', evidence: 'Nachweise', coop_statement: 'Erklärung der Kooperative', run_checks: 'Alle Parzellen prüfen', alerts: 'Warnungen',
  risk_picture: 'Risikobild', traffic: 'Ampel', documents: 'Dokumente', expires: 'Läuft ab', verify: 'Prüfen', receptions: 'Annahme', process: 'Verarbeitung',
  new_lot: 'Neues Los', download_geojson: 'EU-GeoJSON', risk_pdf: 'Risikobewertung (PDF)', share: 'Teilen', dds_draft: 'DDS-Entwurf', submit: 'An TRACES senden',
  reference: 'Referenznummer', verification: 'Verifikationsnummer', template: 'Vorlage laden', preview: 'Vorschau', import: 'Importieren', tasks: 'Aufgaben',
  fieldbook: 'Feldbuch', harvests: 'Ernten', surveys: 'Umfragen', accounts: 'Konten', calendar: 'Kalender erzeugen', audit: 'Protokoll', export_all: 'Alles exportieren',
  verify_chain: 'Integrität prüfen', synthetic: 'SYNTHETISCH', language: 'Sprache', loading: 'Lädt…', error: 'Fehler', online_only: 'Diese Ansicht braucht Netz.',
  irrigated: 'Bewässert (kein Regenfeldbau)', hires_workers: 'Beschäftigt familienfremde Arbeitskräfte', date: 'Datum', farmer: 'Bauer', plot: 'Parzelle', notes: 'Notizen', activity: 'Tätigkeit', season: 'Saison', add: 'Hinzufügen', done: 'Erledigt', open: 'Offen',
  amount: 'Betrag', balance: 'Saldo',
};

const qu: Dict = {
  // Quechua: bereit für Übersetzung durch Muttersprachler. Fehlende Schlüssel → Spanisch.
};

const UI: Record<Locale, Dict> = { es, en, de, qu };

let locale: Locale = (localStorage.getItem('locale') as Locale) || (navigator.language.slice(0, 2) as Locale);
if (!LOCALES.includes(locale)) locale = 'es';
const subs = new Set<() => void>();

export function setLocale(l: Locale) { locale = l; localStorage.setItem('locale', l); document.documentElement.lang = l; subs.forEach((s) => s()); }
export function getLocale() { return locale; }
export function useLocale(): Locale {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, () => locale);
}

export function tr(key: string, params?: Record<string, string | number>): string {
  const s = UI[locale][key] ?? (locale === 'de' ? UI.en[key] : undefined) ?? es[key];
  if (s) return params ? s.replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? '')) : s;
  return sharedT(locale, key, params);
}

export function missingUiKeys(l: Locale) { return Object.keys(es).filter((k) => !(k in UI[l])); }
