# Abgleich Legalitätskatalog ↔ „Documento orientador“ (17.12.2026)

**Quelle:** „Documento orientador para la diligencia debida de la legalidad del café y cacao en el marco del EUDR“,
erarbeitet mit dem Grupo de Trabajo Multisectorial des MIDAGRI (RM N.º 0128-2025-MIDAGRI), EFI, Earth Innovation Institute
und GIZ (Projekt SAFE), © European Forest Institute 2026. Abgerufen über die von ADEX veröffentlichte PDF
(adexperu.org.pe, 26.05.2026). Ergänzend: EFI-Berichte „Cobertura … de los requisitos legales pertinentes para el EUDR“
(Technical Facility on Deforestation-Free Value Chains, Aug. 2026), die dieselbe Nummerierung 1.1–7.3 verwenden.

Der Leitfaden ist **nicht verbindlich** und ersetzt keine Rechtsberatung. Er bewertet je Anforderung den
„nivel de implementación“ (alto/bajo) und empfiehlt „diligencia debida aligerada“ oder „estándar“.

**Lesegrenze:** Die Textfassung der PDF war beim Abruf auf ca. 120 000 Zeichen begrenzt. Gelesen wurden Kategorien 1–5
vollständig; zu 7 (Steuern/Zoll/Korruption) nur die Überschriften aus dem EFI-Bericht. Die Normen für Kapitel 1 sind im Leitfaden
nicht einzeln genannt; die Angaben dort stammen aus dem bisherigen Katalog. **Vor dem Pilot mit der PDF selbst gegenlesen.**

Legende: ✅ abgedeckt · 🆕 neu ergänzt · ⚙️ geändert · ➖ bewusst nicht als Dokument abgebildet (Begründung)

## 1. Derechos de uso del suelo

| Nr. | Anforderung (Leitfaden) | Nachweis laut Leitfaden | Katalog |
|---|---|---|---|
| 1.1 | Individuelle Tenencia (Eigentum und/oder Besitz) | Título de propiedad (GORE-Formalisierung), Constancia de posesión (Municipalidad / Agencia Agraria), Certificado de información catastral | ✅ `TITULO_PROPIEDAD`, `CONSTANCIA_POSESION`; ⚙️ `CERTIFICADO_CATASTRAL` jetzt gültige Option der Gruppe „tenure“ (vorher nur ergänzend) |
| 1.2 | Nutzung fremden Lands | Arrendamiento, **comodato**, cesión en uso, concesión (auch mündlich) | ✅ `CONTRATO_ARRENDAMIENTO`, `CONTRATO_CESION_USO`; 🆕 `CONTRATO_COMODATO` |
| 1.3 | Kollektive Tenencia (comunidades campesinas/nativas; cesión en uso auf Wald-/Schutzland) | Gemeinschaftstitel; CCUSAF | ✅ `TITULO_COMUNIDAD_NATIVA` (gilt für nativa und campesina), `CCUSAF` |
| 1.4 | Anbau auf Gemeinschaftsland | Vereinbarung im Libro de actas; Bescheinigung der Zugehörigkeit durch die interne Autorität | ⚙️ `ACTA_COMUNAL_USO` jetzt gültige Tenencia-Option; 🆕 `CONSTANCIA_PERTENENCIA_COMUNIDAD` (Bauer, optional) |

Logik: Eine der Tenencia-Optionen genügt (Gruppe „tenure“).

## 2. Protección del medio ambiente

| Nr. | Anforderung | Nachweis / Norm laut Leitfaden | Katalog |
|---|---|---|---|
| 2.1 | Anbau in ANP nur mit Acuerdo de Conservación und nach Plan Maestro; Pufferzone: besondere Aufmerksamkeit | Acuerdo firmado por la jefatura del ANP (40 Jahre) | ✅ `SERNANP_ANP` (automatisch); 🆕 `ACUERDO_CONSERVACION_ANP` (nur wenn Parzelle im ANP). ⚙️ Liegt ein **geprüftes** Acuerdo vor, ist die Parzelle nicht mehr gesperrt (Ampel und Risiko Art. 10). ⚙️ Pufferzone → gelb statt ignoriert |
| 2.2 | Agroforst auf Wald-/Schutzland nach den Bedingungen des Titels | CCUSAF (bis 100 ha, 40 Jahre) | ✅ `CCUSAF`, `GEOSERFOR_ZONIFICACION` |
| 2.3 | Nur zugelassene Agrochemikalien | SENASA-Liste | 🆕 `DECLARACION_AGROQUIMICOS_RESIDUOS` (Bauer, jährlich); Feldbuch dokumentiert Produkte |
| 2.4* | Wassernutzung mit Lizenz/Erlaubnis, außer Regenfeldbau (secano) | Licencia / permiso de uso de agua | 🆕 `LICENCIA_USO_AGUA`, nur wenn Parzelle „con riego“ (neues Feld) |
| 2.5* | Keine Bewirtschaftung der Fajas marginales | – | 🆕 `FAJA_MARGINAL` (automatisch, sobald ANA-Daten als Referenzgebiet `faja_marginal` geladen sind; bis dahin nicht bewertet) |
| 2.6* | Abwasser (Aguas mieles, nur Kaffee) | Autorización de vertimiento (ANA) | 🆕 `AUTORIZACION_VERTIMIENTO` (Bauer, optional, nur Kaffee – nur bei Einleitung nötig) |
| 2.7* | Feste Abfälle, leere/abgelaufene Pflanzenschutzbehälter | DTA bis 5 ha; darüber Plan de Minimización y Manejo (RGASAR, D.S. 006-2024-MIDAGRI, Art. 86) | 🆕 in `DECLARACION_AGROQUIMICOS_RESIDUOS` |
| 2.8 / 2.9 | Bodenqualität (ECA), Emissionen | laut Leitfaden nicht relevant / keine Evidenz | ➖ |
| 2.10 / 2.11 | Umwandlung privater / öffentlicher Flächen nur nach Recht | Autorización de cambio de uso (ARFFS/SERFOR); Ley 29763 mod. Ley 31973 | ✅ `CAMBIO_USO_AUTORIZADO` (optional; Entwaldung nach 2020 prüft der Satellitenteil) |
| 2.12 | Umweltinstrument (IGA), wo verlangt | bis 5 ha keins; bis 10 ha DTA (in Ausarbeitung); > 10–50 ha Ficha Técnica Ambiental; > 50 ha DIA/EIA-sd/EIA-d; PAMA für laufende Tätigkeit (R.M. 00347-2024-MINAM) | 🆕 `IGA_FICHA_TECNICA` (Parzelle > 10 ha), `IGA_DIA_EIA` (> 50 ha). **Näherung:** Schwelle je Parzelle, der Leitfaden spricht von Betrieb/Predio |
| 2.13 | Artenschutz/Biodiversität | keine direkte Evidenz bei Kaffee/Kakao | ➖ (Entwaldungsprüfung + Schutzgebiete decken das Hauptrisiko) |

\* Nummern 2.4–2.7 erscheinen im Leitfaden und im EFI-Bericht in leicht unterschiedlicher Reihenfolge; der Inhalt ist derselbe.

## 3. Derechos de terceros

| Nr. | Anforderung | Katalog |
|---|---|---|
| 3.1 | Kulturerbe (Ley 28296) | 🆕 `PATRIMONIO_CULTURAL` (automatisch, wenn Referenzgebiete `patrimonio_cultural` geladen) |
| 3.2 | Recht der Gemeinschaft auf gesunde Umwelt | ➖ laut Leitfaden keine Verletzung bei Kleinbauern anzunehmen |
| 3.3 | IGA öffentlich zugänglich (SENACE) | ➖ betrifft nur Betriebe mit EIA; Nachweis über `IGA_DIA_EIA` |
| 3.4 | Wiedergutmachung bei Umweltschäden | ➖ ereignisbezogen; im Prüffall-Ablauf als Kommentar/Beleg dokumentieren |
| CLPI | Indigene Rechte / Konsultation | ✅ `TITULO_COMUNIDAD_NATIVA`, `POLITICA_DDHH_CLPI`, Überlappung mit `comunidad_nativa`/`reserva_indigena` im Risiko Art. 10 |

## 4. Derechos laborales (Ley 31110, D.S. 005-2021-MIDAGRI, TUO D.Leg. 728)

Der Leitfaden weist darauf hin, dass viele Pflichten nur für **Arbeitgeber** gelten, nicht für reine Familienarbeit.

| Nr. | Anforderung | Katalog |
|---|---|---|
| 4.1 | Verträge (befristet schriftlich; mündlich begründet trotzdem Rechte) | 🆕 `REGISTRO_TRABAJADORES` (nur wenn „contrata trabajadores“, neues Feld) |
| 4.2 | Arbeitszeit 8 h / 48 h | ✅ `DECLARACION_LABORAL` |
| 4.3 | Mindestlohn (RMV) | 🆕 `REGISTRO_TRABAJADORES` |
| 4.4 / 4.5 | EsSalud/SIS, Seguro Vida Ley; Arbeitsschutz | 🆕 `SEGURO_TRABAJADORES` (nur wenn Arbeitskräfte) |
| 4.6 / 4.7 | Nichtdiskriminierung; Mutterschutz 98 Tage, Vaterschaft 10 Tage | ✅ `DECLARACION_LABORAL`, `POLITICA_LABORAL_COOP` |

## 5. Derechos humanos

| Nr. | Anforderung | Katalog |
|---|---|---|
| 5.2 | Niemand unter 18 Jahren in der Landwirtschaft (auch nicht unbezahlte Familienarbeit) | ✅ `DECLARACION_LABORAL`; 🆕 Alter in `REGISTRO_TRABAJADORES` |
| 5.3 | Freie Kündigung (30 Tage) | ✅ `DECLARACION_LABORAL` |
| 5.4 | Keine Zwangsarbeit | ✅ `DECLARACION_LABORAL`, `POLITICA_LABORAL_COOP` |
| 5.5 | Verbot sexueller Belästigung | ⚙️ Ley 27942 in `DECLARACION_LABORAL` und `POLITICA_LABORAL_COOP` ergänzt |

## 7. Normas fiscales, comerciales, aduaneras y anticorrupción (Exporteur / Kooperative)

| Nr. | Anforderung | Katalog |
|---|---|---|
| 7.1 | Exporteur zahlt Steuern und Abgaben | ✅ `RUC_ACTIVO` (⚙️ „activo y habido, obligaciones al día“) |
| 7.2 | Zollformalitäten | ✅ `CERTIFICADO_EXPORTADOR` (⚙️ + SENASA-Pflanzengesundheitszeugnis je Sendung) |
| 7.3 | Keine Korruption, kein Betrug, keine Interessenkonflikte | 🆕 `POLITICA_ANTICORRUPCION` (Pflicht) |

## Technische Umsetzung

* Katalog: `packages/shared/src/legality.ts` (Feld `ref` = Nummer im Leitfaden), beim Start in die Tabelle `legal_requirements` übernommen.
* Neue Bedingungen `appliesIf` (Schutzgebiet, Bewässerung, Kultur, Fläche, Arbeitskräfte): Nicht zutreffende Anforderungen erscheinen **grau** und färben die Ampel nicht.
* Neue Felder: Parzelle „con riego“, Bauer „contrata trabajadores“ (App-Formulare, Sync, Migration 004).
* Neue Referenzgebiete: `faja_marginal` (ANA), `patrimonio_cultural` (Ministerio de Cultura).
* Tests: `packages/shared/src/rules.test.ts` („Legalität nach Documento orientador“).

## Offen

1. Kapitel 6/7 im PDF-Original gegenlesen (Lesegrenze, s. o.).
2. Schwellen für das Umweltinstrument (2.12) je **Predio** statt je Parzelle, sobald Betriebe mit mehreren Parzellen vorkommen.
3. Fajas marginales und archäologische Stätten als Geodaten beschaffen (ANA, Ministerio de Cultura – SIGDA).
4. Gemeinsam mit einer Kooperative prüfen, welche Nachweise im Feld realistisch sind (Leitfaden empfiehlt für viele Punkte „diligencia aligerada“).
