# PLAN – Chacra Abierta: Open-Source-EUDR-Plattform für Kaffee und Kakao in Peru

Stand der Recherche: 16.12.2026. Alle Regeln unten wurden gegen die genannten Quellen geprüft;
was nicht geprüft werden konnte, ist als **Annahme** markiert.

## 1. Rechtlicher und technischer Rahmen (geprüft)

| Thema | Stand | Quelle |
|---|---|---|
| Geltungsbeginn | 30.12.2026 (große/mittlere), 30.06.2027 (Kleinst-/Kleinunternehmen). Der Simplification Review der Kommission (Mai 2026) hat den Text nicht erneut geändert. | VO (EU) 2025/2650, eur-lex.europa.eu/eli/reg/2025/2650/oj; Kommission, Simplification Review Mai 2026 |
| Wer reicht ein | Nur der Operator, der erstmals in Verkehr bringt bzw. importiert. Nachgelagerte Operatoren und Händler müssen keine DDS mehr abgeben, aber Geschäftspartner und Referenznummern aufbewahren. | VO 2025/2650; Chambers-Zusammenfassung des Reviews |
| Peru | Standardrisiko. Damit keine vereinfachte Erklärung (nur für Kleinst-/Klein-Primärerzeuger in Ländern mit geringem Risiko). Volle Sorgfaltspflicht Art. 8–11. | Durchführungsverordnung Länder-Benchmarking |
| EU-Informationssystem | SOAP + WS-Security (UsernameToken, PasswordDigest, Timestamp) + Header `WebServiceClientId`. Aktuelle Version **V4** (`EUDRDueDiligenceStatementServiceV4`): `submitDds`, `amendDds`, `withdrawDds`, `getDds`, `getDdsByInternalReference`. Antworten liefern `uuid`, später `referenceNumber` + `verificationNumber`, Status `SUBMITTED/AVAILABLE/REJECTED/WITHDRAWN/…`. Amend/Withdraw nur 72 h. Bündelung über `groupedDeclarations`. Echo-Service für Verbindungstest. | eudr.webcloud.ec.europa.eu/tracesnt/help/eudr-documentation/operator/ (API V4, Samples V4) |
| GeoJSON | WGS84, lon/lat, Dezimalgrad; System kürzt auf 6 Nachkommastellen. Erlaubt: Point, MultiPoint, Polygon, MultiPolygon, GeometryCollection. Keine Löcher, keine Selbstüberschneidung, keine LineStrings. Properties `ProducerName`, `ProducerCountry` (ISO2), `ProductionPlace`, `Area` (ha; fehlt → 4). Max. 25 MB pro DDS. Polygon Pflicht über 4 ha. | geojson-description.html, validation-rules.html |
| Legalität Peru | „Documento orientador … legalidad del café y cacao“ (GTM MIDAGRI/EFI, 2026) – rund 40 relevante Normen. Volltext konnte aus dieser Umgebung nicht geladen werden (**Annahme**: Checkliste nach den im Auftrag genannten Dokumenten + Peru-Gesetzen, als konfigurierbare Daten, damit die Kooperative sie an den Leitfaden anpassen kann). | gob.pe, MIDAGRI-Bericht „Perú hacia el cumplimiento…“ |
| Aufbewahrung | 5 Jahre (Art. 12/13). | VO 2023/1115 |

## 2. Wiederverwendete Quellen (Details in THIRD_PARTY.md)

* **Chacra Clara** (MIT, Nov. 2026, gute Codequalität, klare Schwellen): Status-Logik „sin / revisar / posible“ mit Sensor-Konvergenz, Schattenkaffee-Schutz, Renovierungs-Toleranz → in den Python-Geo-Worker portiert. Prüfregeln (6 Nachkommastellen, 4-ha-Regel, Überlappung > 100 m², Max-Fläche) übernommen.
* **Whisp** (MIT, aktiv, Dez. 2026): Entscheidungsbaum `risk_pcrop` (Dauerkulturen: Kaffee/Kakao) → als zweite Meinung und als Provider über die Whisp-API.
* **eudr-api-client** (npm, AGPL-3.0, V4-Unterstützung, Nov. 2026) → Adapter für TRACES.
* **INATrace** (MPL-2.0): nur Datenmodell-Vorbild (Acopio → Verarbeitung → Lot), kein Code übernommen.
* TerraTrac / Ground / ODK / QField: Muster (Ablaufen mit Genauigkeitsfilter, Formular-Offline, Warteschlange).

## 3. Architektur

```
 Android-Handy (PWA, optional Capacitor-Hülle)            Server (1 VM, 4 GB RAM)
 ┌──────────────────────────────────┐          ┌──────────────────────────────────────────┐
 │ React + Vite PWA                 │  HTTPS   │ caddy (TLS, statische PWA, Tile-Cache)    │
 │  • Service Worker (Workbox)      │◄────────►│ api  (Node 22, Fastify, TypeScript)      │
 │  • IndexedDB (Dexie): Daten,     │  /sync   │  • Auth (Passwort + OTP-Adapter)          │
 │    Outbox, Fotos, Kacheln        │          │  • RBAC pro Rolle & Mandant               │
 │  • MapLibre GL + Offline-Kacheln │          │  • Sync push/pull, Datei-Upload resumable │
 │  • GPS-Ablaufen + Glättung       │          │  • PDF/GeoJSON/DDS, TRACES-Adapter        │
 │  • gemeinsame Prüfregeln (TS)    │          │ worker (Python 3.12)                      │
 └──────────────────────────────────┘          │  • Job-Queue in Postgres (SKIP LOCKED)    │
                                               │  • Entwaldung: Whisp-API / lokale COGs /  │
                                               │    Mock → Klassifikation (Chacra Clara)   │
                                               │  • Schutzgebiete/GEOSERFOR via PostGIS    │
                                               │  • periodische Neuprüfung, Alarme         │
                                               │ postgres 16 + PostGIS 3.4                 │
                                               │ backup (pg_dump täglich, 35 Tage + Monats)│
                                               └──────────────────────────────────────────┘
```

Monorepo (npm-Workspaces):

* `packages/shared` – Typen, **Prüfregeln und Geometrie** (laufen identisch offline im Handy und im Server), GeoJSON-Export, i18n-Kataloge (es, en, de; qu vorbereitet).
* `apps/api` – Fastify-API, SQL-Migrationen, Seeds, PDF, TRACES-Adapter.
* `apps/web` – PWA.
* `apps/android` – Capacitor-Hülle (Hintergrund-GPS).
* `worker` – Python-Geo-Worker.

## 4. Datenmodell (Kern)

* `organizations` (type: cooperative | exporter | importer | platform) – Mandanten.
* `users`, `memberships(user, org, role)` – Rollen: farmer, technician, coop_admin, exporter, importer, auditor.
* `farmers` (org, Code, Name, DNI verschlüsselt + Blind-Index, Telefon verschlüsselt, Geschlecht, Dorf, PPA-Code).
* `plots` (farmer, Code, Kultur, declared_area_ha, geom 4326, geom_source, accuracy_m, planting_year, renovation_year, agroforestry, shade_species, expected_yield_kg, `version`).
* `plot_issues` (berechnete Prüfregel-Ergebnisse, je Version).
* `files` (Fotos/Dokumente, sha256, Geotag, inhaltsadressiert, unveränderbar).
* `consents` (farmer, purpose, recipient_org, granted_at, revoked_at, signature_file, Evidenz) – append-only.
* `deforestation_checks` (plot, plot_version, status, confidence, reasons[], evidence jsonb, data_versions, provider) – append-only, versioniert.
* `review_cases` + `review_events` (Fotos, Pflanzjahr, Stellungnahme, Freigabe).
* `legal_requirements` (Katalog, konfigurierbar) + `legal_documents` (plot/farmer, requirement, file, issued, expires, verified_by).
* Rückverfolgbarkeit: `receptions` (Acopio: farmer, Parzellen, kg, Qualität), `process_steps` (Fermentation/Trocknung/Beneficio, inputs→outputs), `lots` (Export-Lot). Jede Einheit trägt die **Menge der möglichen Parzellen** (`lot_plots`), errechnet durch Vereinigung der Eingänge; Vermischung mit unbekannter Herkunft ist per Constraint verboten.
* `dds` (Lot, Payload, Status, uuid, reference_number, verification_number, Historie) + `dds_shares` (Weitergabe an nachgelagerte Käufer).
* Farm-Management: `tasks`, `fieldbook_entries`, `harvests`, `surveys`, `survey_responses`, `account_entries`.
* `audit_log` – Hash-Kette, `UPDATE/DELETE` per Trigger verboten. Fachtabellen mit Löschsperre < 5 Jahre.
* `sync_mutations` (Idempotenz), `sync_conflicts`, globale `rev`-Sequenz für Pull.
* `billing_events` (pro DDS/Lieferung, abschaltbar).

## 5. Meilensteine

| M | Inhalt | Abnahme |
|---|---|---|
| M1 | Register, Offline-Erfassung (GPS-Ablaufen, Punkt, Zeichnen), Kachel-Download, Fotos, Einwilligung, Sync, Prüfregeln, Import | Unit-Tests Prüfregeln, Integrationstest Sync, E2E offline |
| M2 | Entwaldungsprüfung, Review-Ablauf, Neuprüfung + Alarme | Worker-Tests Klassifikation |
| M3 | Legalität: Checkliste, Ablaufdaten, Ampel, Risikobild Kooperative, Schutzgebiets-Abgleich | Tests Ampellogik |
| M4 | Acopio → Prozess → Lot, GeoJSON pro Lieferung, PDF-Steckbrief, Risikobewertung Art. 10/11 | Tests Parzellenmenge, GeoJSON-Validität |
| M5 | DDS-Entwurf, TRACES-Adapter (V4) + Mock, Referenzweitergabe, Käuferseite | Integrationstest gegen Mock |
| M6 | Kalender, Feldbuch, Ernte, Umfragen, Mitgliederkonten | API-Tests |
| M7 | Härtung: Rate-Limits, Verschlüsselung, Backups, Export, Doku, STATUS | Gesamttestlauf |

## 6. Kostenziel

Ziel < 1 € pro Farm und Jahr: Eine 4-GB-VM (ca. 6–8 €/Monat bei Hetzner/Contabo) trägt rechnerisch mehrere 10 000 Parzellen. Bei 2 000 Farmen ≈ 0,05 €/Farm/Jahr Server + Backups. Satellitendaten sind frei (Whisp-API kostenlos mit Schlüssel, JRC/Hansen/Geobosques frei). SMS optional (WhatsApp/SMS-Kosten fallen nur beim Login per Code an; Passwort-Login kostet nichts). Details im README.
