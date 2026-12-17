# Entscheidungen (kurz begründet)

**D1 – Lizenz AGPL-3.0-only.** Wunschlizenz des Auftrags. Der TRACES-Client `eudr-api-client` ist AGPL-3.0, damit wäre ohnehin AGPL nötig; MIT-Code (Chacra Clara, Whisp) ist kompatibel. AGPL sorgt dafür, dass gehostete Varianten offen bleiben.

**D2 – Monorepo mit gemeinsamem Regelpaket.** Prüfregeln, Geometrie, EU-GeoJSON, Legalitätskatalog und Risikobewertung stehen einmal in `packages/shared` (TypeScript) und laufen identisch im Handy (offline) und auf dem Server. So sieht der Techniker im Feld exakt die Fehler, die später die DDS blockieren.

**D3 – API in TypeScript (Fastify), Worker in Python.** Eine Sprache für App und API (geteilte Regeln); Python nur dort, wo Geo-/Raster-Bibliotheken und Chacra-Clara-Code liegen. Fastify ist schlank (~100 MB RAM).

**D4 – Mandantentrennung in der Datenbank (Row Level Security).** Jede Abfrage läuft als Rolle `chacra_app` ohne Superuser-Rechte; RLS-Richtlinien lesen `app.org_ids` aus der Transaktion. Ein Programmierfehler in der API kann so keine fremden Kooperativendaten ausliefern. Systemaufgaben (Worker, Freigaben über Organisationsgrenzen) setzen explizit `app.bypass`.

**D5 – Sync-Design.** Client-UUIDs, Warteschlange mit `mutationId` (Push ist idempotent), Feld-genaues „last writer wins“ nach Erfassungszeit, Geometrie-Konflikte werden **nie** automatisch entschieden (manuelle Auflösung, beide Versionen bleiben erhalten). Pull über eine globale Revisionsnummer mit Sicherheitsfenster. Dateien in 256-KB-Teilen mit `Upload-Offset` (tus-ähnlich, ohne zusätzliche Abhängigkeit).

**D6 – Unveränderbarkeit.** Kein Löschen (Trigger), Prüfergebnisse/Rückverfolgungs-Verknüpfungen/Kontobuchungen nur einfügen, Korrekturen als Gegenbuchung; Änderungsprotokoll mit SHA-256-Hash-Kette (`audit_verify()`), Geometrie-Versionen in `plot_geometries`. Löschen nach Ablauf von 5 Jahren nur mit `app.retention_purge='on'` (bewusster Admin-Schritt).

**D7 – Verschlüsselung sensibler Felder.** DNI und Telefon AES-256-GCM in der Datenbank, Suche über HMAC-Blind-Index. Rollen ohne `farmer.read_pii` sehen maskierte Werte. Passwörter mit scrypt.

**D8 – Entwaldungsprüfung mit austauschbaren Quellen.** `mock` (Tests/Demo), `whisp` (Standard für Echtbetrieb, kostenlos, keine eigene Infrastruktur), `raster` (lokale Daten, ohne Internet). Klassifikation nach Chacra Clara: Verlust **nach 2020** wird getrennt von der Waldkarte 2020 bewertet; Wald 2020 allein führt nicht zu „Entwaldung“, sodass Schattenkaffee nicht automatisch als Wald gilt. Mehrere Sensoren müssen übereinstimmen für „mögliche Entwaldung“; ein einzelner Sensor → „prüfen“. Whisp-`risk_pcrop` dient als zweite Meinung.
  *Näherung:* Die Whisp-API liefert Kennzahlen pro Parzelle, nicht pro Pixel; die Sensor-Konvergenz wird aus den Spalten (z. B. `GFC_loss_year_2021…`, `RADD_year_…`, `GLAD-S2_year_…`) abgeleitet.

**D9 – Prüffall-Freigabe nur mit Belegen.** Freigabe verlangt mindestens einen Beleg (Foto, Feldbesuch oder Pflanzjahr) **und** eine Stellungnahme der Kooperative; bei „möglicher Entwaldung“ zusätzlich einen Feldbesuch. Damit ist jede Freigabe später gegenüber Behörden nachvollziehbar.

**D10 – Legalitätskatalog als Daten, abgeglichen mit dem „Documento orientador“.** Der Katalog folgt der Nummerierung 1.1–7.3 des Leitfadens (GTM MIDAGRI/EFI 2026, Feld `ref`) und liegt in der Tabelle `legal_requirements`, damit die Kooperative ihn ohne Programmierung anpassen kann. „Eines-von“-Gruppen bilden die Tenencia ab (Titel, Besitzbescheinigung, Kataster, Pacht/Comodato/Cesión, CCUSAF, Gemeinschaftstitel, Acta comunal). Pflichten, die nur unter Bedingungen gelten (Parzelle im ANP, Bewässerung, Kaffee, Fläche > 10/50 ha, Arbeitskräfte), stehen in `appliesIf`; nicht zutreffende erscheinen grau und färben die Ampel nicht, damit Kleinbauern nicht mit Pflichten großer Betriebe belastet werden. Ein geprüftes Acuerdo de conservación hebt die ANP-Sperre auf (Leitfaden 2.1). Abgleich und Lücken: docs/legalidad-abgleich.md.

**D11 – Keine Massenbilanz.** Jede Annahme ist mit Parzellen verknüpft; Verarbeitungsschritte und Lose erben die Vereinigung aller Eingangsparzellen; Eingänge ohne Herkunft oder Überbuchung (mehr kg als verfügbar) werden abgelehnt. Ausbeute-Plausibilität (z. B. Kirsche → Pergamino) ist eine Warnung, kein Fehler.

**D12 – Risikobewertung blockiert die Einreichung.** Ist das Ergebnis nach Art. 10 nicht „vernachlässigbar“ (offene/abgelehnte Prüffälle, Regel-Fehler, Schutzgebiet, rote Legalität, fehlende Einwilligung), sperrt die API die DDS. Ein `force`-Schalter existiert nur in der API für dokumentierte Ausnahmen (z. B. nach Art.-11-Maßnahmen außerhalb der Plattform) und wird protokolliert.

**D13 – TRACES-Anbindung V4 mit Mock gleicher Schnittstelle.** `TracesGateway` mit `submitDds/getDds/amend/withdraw/echo`. Mock vergibt Referenznummern im Format `26PE…` (offensichtlich nicht offiziell). Statusabfrage frühestens 1 h nach Einreichung (EU-Vorgabe). Kein Zugang in der Bauumgebung → Mock (SETUP-CREDENTIALS.md).

**D14 – Einwilligungen.** Je Zweck ein eigener Datensatz (Register, DDS, Teilen mit Exporteur/Importeur, Satellitenprüfung, Fotos, SMS, öffentliche Käuferseite) mit Textversion, Methode, Unterschrift, Zeitpunkt; nur Widerruf ist änderbar. Freigaben an andere Organisationen prüfen die nötigen Einwilligungen serverseitig; Namen der Bauern gehen nur mit `share_importer`-Einwilligung an Importeure, sonst anonymisiert.

**D15 – Offline-PWA zuerst, Android-Hülle nur für Hintergrund-GPS.** Prüfung: Chrome auf Android liefert keine Geolocation, wenn der Bildschirm aus ist; beim Ablaufen großer Parzellen nötig. Deshalb eine Capacitor-Hülle mit `@capacitor-community/background-geolocation` (Vordergrunddienst). Die PWA hält den Bildschirm per Wake-Lock an und reicht für kleine Parzellen. Gleicher Code, `gps.ts` erkennt die Hülle.

**D16 – Kartenquelle.** Standard EOX Sentinel-2 cloudless **2016** (CC BY 4.0, Massen-Download erlaubt, Satellitenbild ist für Parzellen nützlicher als eine Straßenkarte). OSM-Kacheln verbieten Massen-Download. Eigene Quelle über `VITE_TILE_URL`. Download begrenzt auf 15 000 Kacheln je Gebiet; Speicherung in Cache Storage, Service Worker liefert offline.

**D17 – Login.** Passwort (kostenlos) oder Einmalcode über austauschbare Adapter (`console`, `twilio`, `whatsapp_cloud`). Bauern ohne E-Mail melden sich per Handynummer an. Access-Token 30 min, Refresh-Token rotierend; Tokens liegen auf dem Gerät, damit die App nach Neustart offline weiterarbeitet. Beim Abmelden wird die lokale Datenbank gelöscht (geteilte Geräte).

**D18 – Dimitra-Import.** Ein öffentliches Exportformat von Dimitra war nicht dokumentiert/abrufbar. Der Import erkennt Spalten über Synonyme (Spanisch/Englisch, z. B. `farmer_id`, `farm_name`, `polygon`, `latitude`) in CSV/XLSX/GeoJSON und meldet unbekannte Spalten als Warnung. **Annahme**, mit echtem Export prüfen.

**D19 – PPA-Daten.** PPA-Daten werden laut DL 1750 nur zwischen Behörden geteilt; die Plattform importiert daher nur, was ein Bauer selbst mitbringt (Profil `ppa`), mit Herkunft `ppa`.

**D20 – Kostenmodell.** Bauern und Kooperativen kostenlos. Abrechnung je eingereichter DDS beim Importeur, abschaltbar (`BILLING_ENABLED`, je Organisation `billing_enabled`). Nur Ereignisse werden gezählt (`billing_events`), keine Zahlungsabwicklung eingebaut.

**D21 – Keine Blockchain, kein Token.** Unveränderbarkeit über Hash-Kette und Datenbank-Trigger, Prüfbarkeit über Export.

**D22 – Betrieb mit docker-compose auf 4 GB.** PostgreSQL begrenzt auf 1,5 GB, API/Worker je 0,7 GB, Caddy für TLS. Migrationen laufen beim API-Start. Backups im eigenen Container (pg_dump + Dateien, 14 Tage täglich, 60 Monate monatlich).

**D23 – Quechua.** Alle Texte über Schlüssel (`tr()`/`t()`); `qu` fällt auf Spanisch zurück. Übersetzung durch Muttersprachler nötig, nicht maschinell erzeugt.
