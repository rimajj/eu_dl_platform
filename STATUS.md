# Statusbericht (17.12.2026)

Ehrliche Selbstprüfung gegen den Auftrag und gegen Dimitra Connected Farmer.
Legende: ✅ fertig und getestet · 🟡 gebaut, aber nur gegen Mock/synthetische Daten oder nicht im Echtbetrieb geprüft · ❌ fehlt

## Tests (zuletzt ausgeführt am 17.12.2026)

| Suite | Ergebnis |
|---|---|
| `packages/shared` – Prüfregeln, Geometrie, GPS-Glättung, EU-GeoJSON, Legalitäts-Ampel, Risiko, Rückverfolgung (Vitest) | 43/43 bestanden |
| `apps/api` – Integration gegen echte PostGIS: Auth/OTP/Refresh-Rotation, RLS-Mandantentrennung, PII-Maskierung, Sync (Idempotenz, Konflikte, Paging, Teil-Ablehnung), fortsetzbarer Upload, Importe, Lose/GeoJSON/Baum, Überbuchung, PDFs, DDS-Ablauf gegen Mock, Freigabe nur mit Einwilligung, Prüffall-Regeln, Audit-Kette/Unveränderbarkeit, Komplettexport | 23/23 bestanden |
| `worker` – Klassifikation (Chacra-Clara-Fälle, Schattenkaffee, Konvergenz), Whisp-Zuordnung, DB-Lauf | 15/15 bestanden |
| E2E (Playwright, Chrome, Pixel-7-Emulation): Login → Daten laden → **Netz aus → App-Neustart aus Service Worker** → Bauer + Einwilligung mit Unterschrift + Parzelle per **simuliertem GPS-Ablaufen** (Fläche ≈ 1 ha geprüft) → Netz an → Sync → Daten per API auf dem Server bestätigt; Importeur: Los, Risiko, DDS-Entwurf, Sperre bei nicht vernachlässigbarem Risiko | 2/2 bestanden |

## Gegen den Auftrag

| # | Anforderung | Stand | Bemerkung |
|---|---|---|---|
| 1 | Rollen, Mandanten | ✅ | 6 Rollen + Plattform-Admin, RLS in der DB, mehrere Kooperativen |
| 2 | Bauern-/Parzellenregister | ✅ | DNI/Telefon verschlüsselt, Fotos mit Geotag, Landrechtsdokumente mit Foto |
| 3 | Offline-Erfassung | ✅/🟡 | PWA offline getestet (E2E). 🟡 Kachel-Download nur gegen gesperrten Host in der Bauumgebung ausgeführt (Logik getestet, echter Download nicht); 🟡 Android-Hülle erzeugt, **APK nicht gebaut** (kein Android SDK), Hintergrund-GPS nicht auf Gerät getestet |
| 4 | Import Kobo/ODK, GeoJSON, KML, SHP, Excel/CSV, Dimitra, PPA | ✅/🟡 | alle Formate getestet mit eigenen Beispieldateien; 🟡 **Dimitra-Exportformat angenommen** (D18), mit echtem Export prüfen |
| 5 | Prüfregeln + Fehlerliste | ✅ | 26 Regeln, gleich auf Handy und Server |
| 6 | Entwaldungsprüfung, Prüffälle, Überwachung, Alarme | ✅/🟡 | Logik/Ablauf getestet. 🟡 **Whisp-API nicht live aufgerufen** (kein Schlüssel); Spaltenzuordnung nach Whisp-Doku. 🟡 Raster-Modus nicht mit echten Rastern getestet |
| 7 | Legalität, Ampel, Risikobild | ✅/🟡 | Katalog am 17.12.2026 mit dem „Documento orientador“ abgeglichen (docs/legalidad-abgleich.md): 13 neue Anforderungen, Bedingungen für ANP, Bewässerung, Fläche, Arbeitskräfte. 🟡 Kapitel 7 nur über den EFI-Bericht abgeglichen; Umweltinstrument-Schwellen je Parzelle statt je Betrieb; Fajas marginales/Kulturerbe brauchen amtliche Geodaten; automatischer Schutzgebiets-Abgleich nur mit synthetischen Gebieten getestet. Juristische Prüfung mit einer Kooperative steht aus |
| 8 | Rückverfolgung ohne Massenbilanz | ✅ | Annahme → Schritte → Los, Ablehnung unbekannter Herkunft/Überbuchung |
| 9 | Farm-Management | ✅/🟡 | Kalender, Feldbuch, Ernte, Konten, Umfragen beantworten. 🟡 Umfragen **anlegen** nur über API (keine Editor-Oberfläche); Erinnerungen nur per SMS/WhatsApp mit Einwilligung, keine Push-Benachrichtigungen |
| 10 | Dokumente Importeur, DDS | ✅/🟡 | EU-GeoJSON, PDF-Steckbrief, Risiko PDF+JSON, Entwurf, Referenzweitergabe, Käuferseite ✅. 🟡 **TRACES nur Mock** – V4-Adapter gebaut, gegen die Acceptance-Umgebung **nicht getestet** (kein Zugang). DDS-Änderung (amend) im Adapter, aber ohne API-Route/Oberfläche. Ein TRACES-Zugang je Installation (nicht je Importeur) |
| 11 | Audit, 5 Jahre, Export | ✅ | Hash-Kette, Löschsperre, Versionen, NDJSON-Export. Automatisches Löschen nach 5 Jahren nicht eingebaut (bewusst manuell) |
| 12 | Kostenmodell | ✅ | Abrechnungsereignisse je DDS, abschaltbar; keine Zahlungsabwicklung |
| – | Login Passwort + OTP-Adapter | ✅/🟡 | Console-Adapter getestet; 🟡 Twilio/WhatsApp ungetestet (keine Zugänge) |
| – | docker-compose, Backups, Migrationen | 🟡 | Produktions-Build der API und Auslieferung der PWA nativ geprüft; Migrationen/Seed aus `dist` geprüft. **`docker build` in der Bauumgebung nicht durchgelaufen** (npm hinter dem Sandbox-Proxy), Compose-Datei per `docker compose config` geprüft. Backup-Skript nicht im Container ausgeführt |
| – | Sprachen | ✅/🟡 | ES, EN, DE vollständig für die Oberfläche; Quechua vorbereitet, **keine Übersetzung** |
| – | Synthetische Demodaten | ✅ | 60 Farmen, 78 Parzellen mit absichtlichen Fehlern, 1 Los, klar als SINTÉTICA markiert |
| – | Doku | ✅ | README, Feldleitfaden ES, SETUP-CREDENTIALS, DECISIONS, THIRD_PARTY, PLAN |

## Gegen Dimitra Connected Farmer (öffentlich beschriebener Funktionsumfang)

| Dimitra | Chacra Abierta |
|---|---|
| Farmer-/Parzellenregister, Polygon-Mapping offline | ✅ (plus GPS-Glättung, Punkt-Mittelung, Live-Prüfregeln) |
| Satelliten-Entwaldungsprüfung | ✅ mehrere Quellen, Konvergenzlogik, Prüffall-Ablauf mit Belegpflicht |
| EUDR-Due-Diligence-Berichte, GeoJSON | ✅ plus Risiko Art. 10/11 als PDF+JSON, Sperre bei Risiko |
| Rückverfolgung, Lieferketten | ✅ parzellengenau, ohne Massenbilanz |
| Farm-Management (Kalender, Aufgaben, Erträge), Umfragen | ✅/🟡 (Umfrage-Editor fehlt) |
| Mitgliederfinanzen/Zahlungen | 🟡 Konten und Buchungen, **keine** Anbindung an Mobile Money/Banken |
| Wetter-/Agrarberatung, Marktpreise, KI-Diagnose | ❌ nicht gebaut (nicht EUDR-relevant) |
| Zertifizierungsmodule (Fairtrade, Bio), Schulungsinhalte | ❌ nicht gebaut |
| Native Apps iOS/Android | 🟡 PWA (Android/iOS-Browser) + Android-Hülle; kein iOS-App-Store-Paket |
| Direkte TRACES-Einreichung | 🟡 gebaut, nur gegen Mock getestet (Dimitra: produktiv) |
| Datenhoheit, offene Lizenz, Selbst-Hosting | ✅ (Dimitra: proprietär) |
| Legalitäts-Checkliste nach peruanischem Recht | ✅/🟡 (siehe Nr. 7) |

## Nächste Schritte vor einem Pilot

1. TRACES-Acceptance-Zugang einrichten und eine DDS echt einreichen (SETUP-CREDENTIALS.md §1).
2. Whisp-Schlüssel holen, 60 echte Parzellen prüfen und Ergebnisse mit Feldwissen vergleichen.
3. Legalitätskatalog mit einer Kooperative und einer peruanischen Fachperson gegenlesen (Abgleich mit dem Leitfaden: docs/legalidad-abgleich.md); SERNANP/SERFOR/ANA-Geodaten laden.
4. APK bauen und auf 2–3 billigen Android-Handys im Feld testen (Ablaufen 30+ Minuten, Bildschirm aus).
5. Echten Dimitra-Export (mit Einwilligung) importieren und Spaltenzuordnung anpassen.
6. Server aufsetzen (`docker compose up`), Backup außer Haus einrichten, Wiederherstellung einmal üben.
7. Quechua-Texte durch Muttersprachler; Sicherheitsprüfung durch Dritte.
