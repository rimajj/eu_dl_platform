# Chacra Abierta

Offene, günstige Plattform für Kaffee- und Kakao-Kooperativen in Peru, damit Bauern, Kooperativen,
Exporteure und EU-Importeure die EU-Entwaldungsverordnung (EUDR, VO 2023/1115 i. d. F. 2025/2650) erfüllen.
Gedacht als Ersatz für Dimitra Connected Farmer. Lizenz: **AGPL-3.0-only**.

> Alle mitgelieferten Demodaten sind **synthetisch** (Kooperative „Demo Villa Rica (SINTÉTICA)“, 60 erfundene Farmen).

## Was drin ist

| Bereich | Kurz |
|---|---|
| Offline-App (PWA, Android-Hülle) | Bauern und Parzellen erfassen ohne Netz: Grenze ablaufen mit GPS-Glättung, Punkt mit Mittelung, Zeichnen, Lat/Lon; Fotos mit Geotag; Einwilligung mit Unterschrift; Kartenkacheln vorab laden; Warteschlange, Konfliktlösung, fortsetzbarer Upload. Spanisch, Englisch, Deutsch; Quechua vorbereitet. |
| Prüfregeln | Format, 6 Nachkommastellen, Punkt/Polygon-4-ha-Regel, Selbstüberschneidung, Überlappung, Duplikate, Dorfkoordinaten, Grad-Minuten-als-Dezimal, Fläche vs. Angabe, Ertrag/ha. Gleicher Code im Handy und auf dem Server. |
| Entwaldung | Geo-Worker (Python): Logik aus Chacra Clara (Sensor-Konvergenz, Schattenkaffee-Schutz), Whisp-API als Quelle, lokale Raster ohne Internet, Mock. Prüffälle mit Belegen und Freigabe, Neuprüfung alle 30 Tage, Alarme. |
| Legalität | Checkliste nach peruanischem Recht (konfigurierbar), Ablaufdaten, Ampel pro Parzelle/Bauer/Kooperative, automatischer Abgleich mit Schutzgebieten/Waldzonierung. |
| Rückverfolgung | Annahme → Fermentation/Trocknung/Beneficio → Exportlos. Jedes Los kennt alle möglichen Parzellen; unbekannte Herkunft und Überbuchung werden abgelehnt. |
| Importeur | EU-GeoJSON je Lieferung, PDF-Steckbrief je Parzelle, Risikobewertung Art. 10/11 (PDF+JSON), DDS-Entwurf und Einreichung über die TRACES-API V4 (Mock eingebaut), Referenzweitergabe, öffentliche Käuferseite nur mit Freigabe. |
| Betrieb | Feldbuch, Kalender mit Erinnerungen, Ernten, Umfragen, Mitgliederkonten. |
| Audit | Hash-verkettetes, unveränderbares Änderungsprotokoll, Geometrie-Versionen, Löschsperre 5 Jahre, Komplettexport je Kooperative. |

Aufbau: `packages/shared` (Regeln, TypeScript), `apps/api` (Fastify + PostgreSQL/PostGIS), `apps/web` (PWA),
`apps/android` (Capacitor-Hülle), `worker` (Python). Details: [PLAN.md](PLAN.md), Entscheidungen: [DECISIONS.md](DECISIONS.md),
Stand: [STATUS.md](STATUS.md).

## Installation auf einem Server

Voraussetzung: Linux-Server mit 2 vCPU / 4 GB RAM / 40 GB Platte, Docker mit Compose, eine Domain, die auf den Server zeigt.

```bash
git clone https://github.com/rimajj/eu_dl_platform.git && cd eu_dl_platform
cp .env.example .env
# Pflichtwerte in .env setzen (Passwörter, Schlüssel mit `openssl rand -base64 32` bzw. 48, DOMAIN)
docker compose up -d --build
docker compose logs -f api        # Migrationen laufen automatisch beim Start
```

Erster Zugang:

```bash
# Option A: synthetische Demodaten zum Ausprobieren (Passwort aller Demo-Konten: demo-chacra-2026)
docker compose exec api node apps/api/dist/seed.js
# Option B: echte Kooperative – siehe „Erste echte Kooperative“ unten
```

Danach `https://DOMAIN` öffnen. Auf Android-Handys in Chrome „Zum Startbildschirm hinzufügen“.

### Erste echte Kooperative

Ein Plattform-Admin legt Organisation und ersten Admin per SQL an (eine Web-Oberfläche dafür ist nicht nötig, das passiert einmal):

```bash
docker compose exec db psql -U postgres chacra -c "
  INSERT INTO organizations (type, name, ruc, country, region) VALUES ('cooperative','Cooperativa X','20123456789','PE','Junín') RETURNING id;"
docker compose exec api node -e "import('./apps/api/dist/crypto.js').then(async c=>console.log(await c.hashPassword(process.argv[1])))" 'PASSWORT-MIN-10-ZEICHEN'
docker compose exec db psql -U postgres chacra -c "
  WITH u AS (INSERT INTO users (email, password_hash, display_name) VALUES ('admin@coop.pe','<HASH>','Admin') RETURNING id)
  INSERT INTO memberships (user_id, org_id, role) SELECT id, '<ORG-ID>', 'coop_admin' FROM u;"
```

Alle weiteren Nutzer (Techniker, Bauern mit Handynummer, Prüfer) legt der Kooperativen-Admin in der App unter „Administración“ an.

### Betrieb

| Aufgabe | Befehl |
|---|---|
| Update | `git pull && docker compose up -d --build` (Migrationen laufen beim Start) |
| Backup sofort | `docker compose exec backup bash /backup.sh once` |
| Backups | täglich 03:00 UTC nach `./backups/daily` (14 Tage), monatlich nach `./backups/monthly` (60 Monate = 5 Jahre). **Zusätzlich außer Haus kopieren** (z. B. `rclone` auf einen zweiten Anbieter). |
| Wiederherstellen | `docker compose exec backup bash /backup.sh restore /backups/daily/chacra-….dump` |
| Integrität Protokoll | App → Administración → „Verificar integridad“ oder `SELECT audit_verify();` (NULL = intakt) |
| Datenexport Kooperative | App → Administración → „Exportar todo“ (NDJSON) |
| Entwaldungsdaten | `DEFORESTATION_PROVIDER=whisp` + `WHISP_API_KEY` oder lokale Raster (siehe [scripts/prepare_rasters.md](scripts/prepare_rasters.md)) |
| TRACES | erst `TRACES_MODE=acceptance` (EU-Testumgebung), dann `production`; siehe [SETUP-CREDENTIALS.md](SETUP-CREDENTIALS.md) |

Speicherbedarf im Betrieb (gemessen an der Konfiguration in `docker-compose.yml`): PostgreSQL ≤ 1,5 GB, API ≤ 0,7 GB, Worker ≤ 0,7 GB, Caddy/Backup < 0,4 GB.

### Entwicklung

```bash
docker run -d --name pgdev -e POSTGRES_PASSWORD=dev -p 5432:5432 postgis/postgis:16-3.4
npm ci
npm run build -w packages/shared
(cd apps/api && npx tsx src/migrate.ts && npx tsx src/seed.ts && npx tsx watch src/main.ts)
npm run dev -w @chacra/web                  # http://localhost:5173
cd worker && pip install -r requirements.txt && DATABASE_URL=postgres://postgres:dev@localhost:5432/chacra python -m chacra_worker.main
```

Tests: `npm test` (Regeln + API-Integration gegen lokale PostGIS), `cd worker && pytest`,
`npm run build -w @chacra/web && CHROME_PATH=/usr/bin/google-chrome npm run test:e2e` (Offline-Ablauf im Browser).

## Kostenschätzung

| Posten | Kosten | Bemerkung |
|---|---|---|
| Server 2 vCPU / 4 GB (z. B. Hetzner, Contabo, OVH) | ca. 5–10 €/Monat | trägt rechnerisch mehrere 10 000 Parzellen und viele Kooperativen (Mandanten) |
| Außer-Haus-Backup (Object Storage, ~20 GB) | ca. 1–2 €/Monat | |
| Domain + TLS | ca. 1 €/Monat | TLS gratis über Let's Encrypt (Caddy) |
| Satellitendaten | 0 € | Whisp-API kostenlos mit Schlüssel; JRC, Hansen, Geobosques, RADD frei |
| SMS/WhatsApp-Codes | optional | nur beim Login per Code; Passwort-Login kostet nichts. WhatsApp-Authentifizierung je nach Land ca. 1–4 US-Cent, SMS nach Peru über Twilio teurer – Preise beim Anbieter prüfen |
| TRACES-API | 0 € | EU-Dienst |

Ergebnis: ca. **100–150 € pro Jahr** für einen Server. Pro Farm: bei 60 Farmen ca. 2 €, ab ca. 150 Farmen unter 1 €,
bei 2 000 Farmen (mehrere Kooperativen auf einem Server) ca. 0,06 €. Das Ziel „< 1 € pro Farm und Jahr“ wird also
erreicht, sobald sich ein paar Kooperativen einen Server teilen. Zum Vergleich: Dimitra Cooperative-Tarif ab ca. 100 USD pro Monat.

Optionale Abrechnung beim Importeur pro DDS (`BILLING_ENABLED=true`, Betrag in `.env`), standardmäßig aus.

## Dokumentation

* [docs/guia-tecnico-campo.md](docs/guia-tecnico-campo.md) – Kurzanleitung für Techniker (Spanisch)
* [SETUP-CREDENTIALS.md](SETUP-CREDENTIALS.md) – nötige Zugänge (TRACES, Whisp, SMS)
* [DECISIONS.md](DECISIONS.md), [THIRD_PARTY.md](THIRD_PARTY.md), [STATUS.md](STATUS.md)
* [apps/android/README.md](apps/android/README.md) – APK bauen
