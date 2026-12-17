# Zugänge, die für den Echtbetrieb fehlen

Ohne diese Zugänge läuft alles mit **Mocks gleicher Schnittstelle** (Standard in `.env.example`).
Umschalten erfolgt nur über Umgebungsvariablen, kein Code ändert sich.

| Zugang | Wofür | Ohne Zugang | Variable(n) |
|---|---|---|---|
| EU Login + TRACES-Operator-Konto + Webservice-Schlüssel | DDS einreichen, Referenz-/Verifikationsnummer holen | `TRACES_MODE=mock`: simuliert SUBMITTED → AVAILABLE, Nummern sind **nicht offiziell** | `TRACES_MODE`, `TRACES_USERNAME`, `TRACES_AUTH_KEY`, `TRACES_WEBSERVICE_CLIENT_ID` |
| Whisp-API-Schlüssel (oder Google Earth Engine für eigene Raster) | Entwaldungsprüfung mit echten Satellitendaten | `DEFORESTATION_PROVIDER=mock`: deterministische Testergebnisse | `DEFORESTATION_PROVIDER`, `WHISP_API_KEY` |
| SMS (Twilio) oder WhatsApp Cloud API | Login per Einmalcode | `OTP_ADAPTER=console`: Code steht nur im Server-Log; Passwort-Login geht immer | `OTP_ADAPTER`, `TWILIO_*` bzw. `WHATSAPP_*` |
| Referenzgeodaten SERNANP, GEOSERFOR | automatischer Legalitäts-Abgleich (Schutzgebiete, Waldzonierung) | Anforderung bleibt „gelb/ungeprüft“ | Upload über `POST /api/reference-areas` (Plattform-Admin) |

## 1. EU-Informationssystem TRACES (EUDR)

Wer: der **Operator**, der die Ware in der EU in Verkehr bringt (meist der Importeur). Die Plattform reicht im Namen des
angemeldeten Importeurs ein; jeder Importeur braucht seinen eigenen Zugang. (Mehrere Importeure auf einem Server: derzeit ein
Zugang pro Installation, siehe STATUS.md.)

1. EU-Login-Konto anlegen: https://webgate.ec.europa.eu/cas
2. In TRACES als Operator registrieren (EORI-Nummer nötig): https://eudr.webcloud.ec.europa.eu/tracesnt/
3. Für die **Testumgebung (Acceptance)** gesondert registrieren und dort einen „Web-service authentication key“ erzeugen
   (Profil → Webservice-Zugang). Beschreibung: https://eudr.webcloud.ec.europa.eu/tracesnt/help/eudr-documentation/operator/
4. `.env`:
   ```
   TRACES_MODE=acceptance
   TRACES_USERNAME=<EU-Login-Benutzername>
   TRACES_AUTH_KEY=<Webservice-Schlüssel>
   TRACES_WEBSERVICE_CLIENT_ID=eudr-test
   ```
5. Test: App → DDS → oben steht der Modus; `GET /api/traces/echo` muss antworten. Eine DDS für das Demo-Los einreichen
   (Los vorher mit vernachlässigbarem Risiko).
6. Nach erfolgreichem Test Produktivzugang beantragen und `TRACES_MODE=production`, `TRACES_WEBSERVICE_CLIENT_ID=eudr-repository`.

Hinweise: Statusabfrage frühestens 1 h nach Einreichung (Scheduler beachtet das), höchstens 5 Anfragen/Sekunde,
Änderung/Rücknahme nur 72 h nach „AVAILABLE“.

## 2. Entwaldungsdaten

**Variante A – Whisp-API (empfohlen, kostenlos):**
1. Schlüssel beantragen: https://whisp.openforis.org (Konto anlegen → API key).
2. `.env`: `DEFORESTATION_PROVIDER=whisp`, `WHISP_API_KEY=…`
3. Worker neu starten: `docker compose up -d worker`. Neuprüfung aller Parzellen: App → Deforestación → „Revisar todas las parcelas“.

Die Parzellengeometrien gehen dabei an den FAO-Dienst (ohne Namen). Das steht im Einwilligungstext „Revisión satelital“.

**Variante B – lokale Raster (ohne Internet im Betrieb):** Google-Earth-Engine-Konto (kostenlos für Forschung/Non-Profit,
https://earthengine.google.com) oder direkte Downloads, dann `scripts/prepare_rasters.md` befolgen,
`DEFORESTATION_PROVIDER=raster`, `WORKER_WITH_RASTER=true`.

## 3. Einmalcodes per SMS oder WhatsApp

**WhatsApp Cloud API (meist günstiger in Peru):**
1. Meta-Business-Konto + WhatsApp-Business-Nummer: https://developers.facebook.com/docs/whatsapp/cloud-api/get-started
2. Eine Vorlage der Kategorie „Authentication“ anlegen (Name z. B. `otp_code`, Sprache `es`).
3. `.env`: `OTP_ADAPTER=whatsapp_cloud`, `WHATSAPP_TOKEN=…` (dauerhaftes System-User-Token), `WHATSAPP_PHONE_ID=…`, `WHATSAPP_TEMPLATE=otp_code`

**Twilio SMS:**
1. Konto: https://www.twilio.com, Absendernummer mit SMS-Versand nach Peru.
2. `.env`: `OTP_ADAPTER=twilio`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM`

Andere Anbieter: neuen Adapter in `apps/api/src/auth/otp.ts` ergänzen (eine Funktion `send(phone, code)`).

## 4. Referenzgeodaten für den Legalitäts-Abgleich

* SERNANP Áreas Naturales Protegidas (ANP, ACR, ACP, Zonas de Amortiguamiento): https://geo.sernanp.gob.pe (WFS/Shapefile)
* GEOSERFOR Zonificación forestal / Bosques de Producción Permanente: https://geo.serfor.gob.pe/geoserfor/
* Optional Comunidades Nativas / Reservas Indígenas (BDPI, Ministerio de Cultura)

Als GeoJSON (EPSG:4326) hochladen (Plattform-Admin):
```bash
curl -X POST https://DOMAIN/api/reference-areas -H "Authorization: Bearer <token>" -H "X-Org-Id: <platform-org>" \
  -H "Content-Type: application/json" -d '{"kind":"anp","source":"SERNANP","sourceDate":"2026-12-01","geojson": <FeatureCollection>}'
```
`kind`: `anp`, `zona_amortiguamiento`, `acr`, `acp`, `bpp`, `concesion_forestal`, `comunidad_nativa`, `reserva_indigena`, `zonificacion_forestal`.
Optional `nameProperty` (Attribut mit dem Gebietsnamen, Standard `nombre`) und `replace: true` (ersetzt frühere Daten derselben Quelle).
Das WDPA (protectedplanet.net) **nicht** für kommerzielle Nutzung verwenden (Lizenz) – die SERNANP-Daten sind die amtliche Quelle.

## 5. Schlüssel der Plattform selbst

`JWT_SECRET`, `FIELD_ENCRYPTION_KEY`, `BLIND_INDEX_KEY` einmalig erzeugen (`openssl rand -base64 32`/`48`) und
**getrennt sicher aufbewahren** (Passwortmanager). Ohne `FIELD_ENCRYPTION_KEY` sind DNI und Telefonnummern in Backups nicht lesbar.
