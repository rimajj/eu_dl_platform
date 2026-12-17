# Fremdkomponenten, Herkunft und Lizenzen

Projektlizenz: **AGPL-3.0-only** (siehe DECISIONS.md D1). Alle unten genannten Lizenzen sind damit vereinbar.

## Übernommener oder portierter Code

| Quelle | Lizenz | Geprüft (Dez. 2026) | Was übernommen wurde | Wo |
|---|---|---|---|---|
| Chacra Clara – github.com/av-gomez/chacra-clara (© 2026 Amanda Gomez) | MIT | aktiv (Nov. 2026), saubere Struktur, Tests, klare Schwellenwerte | Klassifikationslogik „sin deforestación / revisar / posible“ mit Sensor-Konvergenz (Landsat/Sentinel-2/Sentinel-1), Naturwald-/Schattenkaffee-Logik, Renovierungs-Toleranz; Raster-Analyse je Zone; Prüfschwellen (6 Nachkommastellen, 4-ha-Regel, Überlappung > 100 m²) | `worker/chacra_worker/classify.py`, `raster.py`, `packages/shared/src/rules.ts` (Hinweise im Dateikopf) |
| Whisp – github.com/forestdatapartnership/whisp (FAO / Forest Data Partnership) | MIT | aktiv (Dez. 2026) | Entscheidungsbaum für Dauerkulturen (`risk_pcrop`) als zweite Meinung; Spaltennamen der Whisp-API; Aufruf der API | `worker/chacra_worker/providers.py` |
| eudr-api-client (npm) | AGPL-3.0 (dual, kommerziell erhältlich) | V4 unterstützt (Nov. 2026) | als Bibliothek für SOAP/WS-Security gegen TRACES | `apps/api/src/traces/gateway.ts` |
| INATrace (GIZ) – github.com/INATrace | MPL-2.0 | | **kein Code**, nur Vorbild für das Datenmodell Annahme → Verarbeitung → Los | – |
| TerraTrac, Open Foris Ground, ODK/KoboCollect, QField | div. (Apache-2.0/MIT/GPL) | | **kein Code**, nur Muster (Genauigkeitsfilter beim Ablaufen, Offline-Formulare, Warteschlange); Kobo/ODK-Exportformat für den Import | – |

## Bibliotheken (Laufzeit)

| Paket | Lizenz | Paket | Lizenz |
|---|---|---|---|
| fastify, @fastify/cors, @fastify/static, @fastify/rate-limit | MIT | pg | MIT |
| zod | MIT | jose | MIT |
| pdfkit | MIT | exceljs | MIT |
| shpjs | MIT | @tmcw/togeojson | BSD-2-Clause |
| @xmldom/xmldom | MIT | @turf/* | MIT |
| react, react-dom, react-router-dom | MIT | dexie | Apache-2.0 |
| maplibre-gl | BSD-3-Clause | workbox-*, vite-plugin-pwa | MIT |
| @capacitor/core, @capacitor/android | MIT | @capacitor-community/background-geolocation | MIT |
| psycopg 3 | LGPL-3.0 | shapely | BSD-3-Clause |
| pyproj | MIT | httpx | BSD-3-Clause |
| numpy | BSD-3-Clause | rasterio (optional) | BSD-3-Clause |

Entwicklungswerkzeuge (nicht ausgeliefert): TypeScript (Apache-2.0), Vite (MIT), Vitest (MIT), Playwright (Apache-2.0), tsx (MIT), pytest (MIT).
Container-Images: node (MIT), python (PSF), postgis/postgis (PostgreSQL License / GPL-2.0 für PostGIS, als eigenständiger Dienst genutzt), caddy (Apache-2.0).

## Daten

| Datensatz | Lizenz / Bedingungen | Nutzung |
|---|---|---|
| JRC Global Forest Cover 2020 (GFC2020, 10 m) | CC BY 4.0 | Waldkarte 2020 (über Whisp oder lokale Raster) |
| Hansen/UMD Global Forest Change | CC BY 4.0 | Verlustjahr (Landsat) |
| JRC Tropical Moist Forests (TMF) | frei mit Quellenangabe (JRC) | über Whisp |
| RADD-Alarme (WUR, Sentinel-1) | CC BY 4.0 | Alarme |
| GLAD-L / GLAD-S2 (UMD) | CC BY 4.0 | Alarme |
| ESA WorldCover 2020 | CC BY 4.0 | Nicht-Wald-Maske (lokale Raster) |
| Geobosques (MINAM) | öffentliche Daten des peruanischen Staates, Quellenangabe | Verlust Peru (lokale Raster) |
| SERNANP (ANP), GEOSERFOR (Zonierung) | öffentliche Daten des peruanischen Staates | Legalitäts-Abgleich |
| WDPA / Protected Planet | **nicht kommerziell ohne Genehmigung** | **nicht verwendet**; SERNANP ist die amtliche Quelle |
| Sentinel-2 cloudless 2016 (EOX, s2maps.eu) | CC BY 4.0 (nur die Ausgabe **2016**; spätere Jahrgänge CC BY-NC-SA) | Standard-Hintergrundkarte; Quellenangabe in der Karte |
| Planet NICFI | nur nicht-kommerziell | **nicht verwendet** |
| OpenStreetMap-Kacheln | Tile Usage Policy verbietet Massen-Download | **nicht** für Offline-Download voreingestellt |

Lizenztexte der npm- und Python-Pakete liegen in den jeweiligen Paketen (`node_modules/*/LICENSE`, `site-packages/*/LICENSE`).
