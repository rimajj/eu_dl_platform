-- Abgleich mit dem "Documento orientador ... café y cacao" (GTM MIDAGRI/EFI 2026):
-- Bedingte Anforderungen, Referenznummern des Leitfadens, neue Fakten an Parzelle/Bauer, weitere Referenzgebiete.
ALTER TABLE legal_requirements ADD COLUMN IF NOT EXISTS ref text;
ALTER TABLE legal_requirements ADD COLUMN IF NOT EXISTS applies_if jsonb;

-- 2.4 Wasserlizenz nur bei Bewässerung (secano = Regenfeldbau braucht keine)
ALTER TABLE plots ADD COLUMN IF NOT EXISTS irrigated boolean NOT NULL DEFAULT false;
-- 4.x Arbeitsrecht: Pflichten als Arbeitgeber nur, wenn familienfremde Arbeitskräfte beschäftigt werden
ALTER TABLE farmers ADD COLUMN IF NOT EXISTS hires_workers boolean NOT NULL DEFAULT false;

-- 2.5 Uferschutzstreifen (ANA), 3.1 archäologische Stätten (Ministerio de Cultura)
ALTER TABLE reference_areas DROP CONSTRAINT IF EXISTS reference_areas_kind_check;
ALTER TABLE reference_areas ADD CONSTRAINT reference_areas_kind_check CHECK (kind IN
  ('anp','zona_amortiguamiento','acr','acp','bpp','concesion_forestal','comunidad_nativa','reserva_indigena','zonificacion_forestal','faja_marginal','patrimonio_cultural'));
