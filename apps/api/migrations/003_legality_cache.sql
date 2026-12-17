-- Zwischengespeicherte Legalitäts-Ampel pro Parzelle und Bauer (wird vom Dienst neu berechnet)
CREATE TABLE plot_legality (
  plot_id uuid PRIMARY KEY REFERENCES plots(id),
  org_id uuid NOT NULL,
  traffic text NOT NULL CHECK (traffic IN ('green','yellow','red','grey')),
  items jsonb NOT NULL,
  computed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE farmer_legality (
  farmer_id uuid PRIMARY KEY REFERENCES farmers(id),
  org_id uuid NOT NULL,
  traffic text NOT NULL CHECK (traffic IN ('green','yellow','red','grey')),
  items jsonb NOT NULL,
  computed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE plot_legality ENABLE ROW LEVEL SECURITY;
ALTER TABLE plot_legality FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON plot_legality USING (app_bypass() OR org_id = ANY (app_org_ids())) WITH CHECK (app_bypass() OR org_id = ANY (app_org_ids()));
ALTER TABLE farmer_legality ENABLE ROW LEVEL SECURITY;
ALTER TABLE farmer_legality FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON farmer_legality USING (app_bypass() OR org_id = ANY (app_org_ids())) WITH CHECK (app_bypass() OR org_id = ANY (app_org_ids()));
GRANT SELECT, INSERT, UPDATE, DELETE ON plot_legality, farmer_legality TO chacra_app;

-- Kooperativen-Dokumente (scope = cooperative) hängen an keiner Parzelle/keinem Bauern
CREATE INDEX legal_documents_org_scope ON legal_documents (org_id) WHERE plot_id IS NULL AND farmer_id IS NULL;

-- Neuberechnungs-Auftrag bei Dokumentänderung
CREATE FUNCTION legal_documents_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO jobs (kind, payload) VALUES ('legality_changed', jsonb_build_object('org_id', NEW.org_id, 'plot_id', NEW.plot_id, 'farmer_id', NEW.farmer_id));
  RETURN NEW;
END $$;
CREATE TRIGGER legal_documents_changed AFTER INSERT OR UPDATE ON legal_documents FOR EACH ROW EXECUTE FUNCTION legal_documents_changed();
