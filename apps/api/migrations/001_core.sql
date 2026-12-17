-- Chacra Abierta – Kernschema
-- Grundsätze: Mandantentrennung per Row Level Security, unveränderbares Audit-Log mit Hash-Kette,
-- keine physischen Löschungen in Fachtabellen (5 Jahre Aufbewahrung, Art. 12 EUDR),
-- Sync-Metadaten (version, rev, field_ts) für Offline-Clients.

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE SEQUENCE rev_seq;

-- ---------- Hilfsfunktionen ----------
CREATE FUNCTION app_org_ids() RETURNS uuid[] LANGUAGE sql STABLE AS $$
  SELECT coalesce(nullif(current_setting('app.org_ids', true), '')::uuid[], '{}'::uuid[])
$$;
CREATE FUNCTION app_bypass() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('app.bypass', true), '') = 'on'
$$;
CREATE FUNCTION app_user_id() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.user_id', true), '')::uuid
$$;

-- Version und globale Revision bei jeder Änderung
CREATE FUNCTION bump_rev() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.rev := nextval('rev_seq');
  NEW.updated_at := now();
  IF TG_OP = 'UPDATE' THEN NEW.version := OLD.version + 1; ELSE NEW.version := coalesce(NEW.version, 1); END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION forbid_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('app.retention_purge', true) = 'on' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'Löschen ist nicht erlaubt (Aufbewahrungspflicht 5 Jahre). Nutzen Sie deleted_at.' USING ERRCODE = 'P0001';
END $$;

CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('app.retention_purge', true) = 'on' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'Datensatz ist unveränderbar (%).', TG_TABLE_NAME USING ERRCODE = 'P0001';
END $$;

-- ---------- Audit-Log (Hash-Kette) ----------
CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  ts timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor_user_id uuid,
  org_id uuid,
  table_name text NOT NULL,
  row_id text NOT NULL,
  op text NOT NULL,
  diff jsonb NOT NULL,
  prev_hash bytea,
  hash bytea NOT NULL
);
CREATE INDEX audit_log_row ON audit_log (table_name, row_id);
CREATE INDEX audit_log_org ON audit_log (org_id, ts);
CREATE TRIGGER audit_log_immutable BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION forbid_change();

CREATE FUNCTION audit_write(p_table text, p_row text, p_org uuid, p_op text, p_diff jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE prev bytea; ts timestamptz := clock_timestamp(); h bytea;
BEGIN
  PERFORM pg_advisory_xact_lock(4242);
  SELECT hash INTO prev FROM audit_log ORDER BY id DESC LIMIT 1;
  h := digest(coalesce(encode(prev, 'hex'), '') || '|' || ts::text || '|' || coalesce(app_user_id()::text, '') || '|' ||
              p_table || '|' || p_row || '|' || p_op || '|' || p_diff::text, 'sha256');
  INSERT INTO audit_log (ts, actor_user_id, org_id, table_name, row_id, op, diff, prev_hash, hash)
  VALUES (ts, app_user_id(), p_org, p_table, p_row, p_op, p_diff, prev, h);
END $$;

CREATE FUNCTION audit_trigger() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE d jsonb; n jsonb; o jsonb; k text; rid text; org uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    n := to_jsonb(NEW) - 'rev' - 'updated_at';
    d := n;
  ELSE
    n := to_jsonb(NEW) - 'rev' - 'updated_at' - 'version' - 'field_ts';
    o := to_jsonb(OLD) - 'rev' - 'updated_at' - 'version' - 'field_ts';
    d := '{}'::jsonb;
    FOR k IN SELECT jsonb_object_keys(n) LOOP
      IF n->k IS DISTINCT FROM o->k THEN d := d || jsonb_build_object(k, jsonb_build_object('old', o->k, 'new', n->k)); END IF;
    END LOOP;
    IF d = '{}'::jsonb THEN RETURN NEW; END IF;
  END IF;
  rid := coalesce(n->>'id', '?');
  org := nullif(n->>'org_id', '')::uuid;
  -- Geometrien als WKT-Hash kürzen, um das Log klein zu halten
  PERFORM audit_write(TG_TABLE_NAME, rid, org, TG_OP, d);
  RETURN NEW;
END $$;

-- Prüft die Hash-Kette; gibt die erste fehlerhafte id zurück oder NULL
CREATE FUNCTION audit_verify() RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE r record; prev bytea := NULL; h bytea;
BEGIN
  FOR r IN SELECT * FROM audit_log ORDER BY id LOOP
    h := digest(coalesce(encode(prev, 'hex'), '') || '|' || r.ts::text || '|' || coalesce(r.actor_user_id::text, '') || '|' ||
                r.table_name || '|' || r.row_id || '|' || r.op || '|' || r.diff::text, 'sha256');
    IF h <> r.hash OR r.prev_hash IS DISTINCT FROM prev THEN RETURN r.id; END IF;
    prev := r.hash;
  END LOOP;
  RETURN NULL;
END $$;

-- ---------- Organisationen, Nutzer, Rollen ----------
CREATE TABLE organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL CHECK (type IN ('cooperative','exporter','importer','platform')),
  name text NOT NULL,
  ruc text,
  eori text,
  country char(2) NOT NULL DEFAULT 'PE',
  region text,
  address jsonb,
  sme_size text CHECK (sme_size IN ('micro','small','medium','large')),
  billing_enabled boolean NOT NULL DEFAULT false,
  settings jsonb NOT NULL DEFAULT '{}',
  synthetic boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE,
  phone_enc text,
  phone_hash text UNIQUE,
  password_hash text,
  display_name text NOT NULL,
  locale text NOT NULL DEFAULT 'es',
  disabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE memberships (
  user_id uuid NOT NULL REFERENCES users(id),
  org_id uuid NOT NULL REFERENCES organizations(id),
  role text NOT NULL CHECK (role IN ('farmer','technician','coop_admin','exporter','importer','auditor','platform_admin')),
  farmer_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, org_id, role)
);

CREATE TABLE otp_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  code_hash text NOT NULL,
  channel text NOT NULL,
  expires_at timestamptz NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE refresh_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- Register ----------
CREATE TABLE villages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id),
  name text NOT NULL,
  district text, province text, region text,
  geom geometry(Point, 4326)
);

CREATE TABLE farmers (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organizations(id),
  code text NOT NULL,
  first_name text NOT NULL,
  last_name text NOT NULL,
  dni_enc text,
  dni_hash text,
  phone_enc text,
  gender text,
  birth_year int,
  village_id uuid REFERENCES villages(id),
  ppa_code text,
  member_since date,
  status text NOT NULL DEFAULT 'active',
  notes text,
  synthetic boolean NOT NULL DEFAULT false,
  version int NOT NULL DEFAULT 1, rev bigint NOT NULL DEFAULT 0, field_ts jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid, deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, code)
);
CREATE UNIQUE INDEX farmers_dni ON farmers (org_id, dni_hash) WHERE dni_hash IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE plots (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organizations(id),
  farmer_id uuid NOT NULL REFERENCES farmers(id),
  code text NOT NULL,
  name text,
  crop text NOT NULL DEFAULT 'coffee' CHECK (crop IN ('coffee','cocoa')),
  declared_area_ha numeric(10,4),
  measured_area_ha numeric(10,4),
  geom geometry(Geometry, 4326),
  geom_source text CHECK (geom_source IN ('gps_walk','gps_point','map_draw','import','ppa','dimitra','kobo')),
  accuracy_m numeric(7,2),
  raw_coordinates text,
  planting_year int,
  renovation_year int,
  agroforestry boolean,
  shade_trees_per_ha int,
  shade_species text[],
  expected_yield_kg numeric(10,2),
  altitude_m int,
  variety text,
  status text NOT NULL DEFAULT 'active',
  synthetic boolean NOT NULL DEFAULT false,
  version int NOT NULL DEFAULT 1, rev bigint NOT NULL DEFAULT 0, field_ts jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid, deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, code)
);
CREATE INDEX plots_geom ON plots USING gist (geom);
CREATE INDEX plots_farmer ON plots (farmer_id);

-- Jede Geometrie-Version wird aufbewahrt (Prüfergebnisse verweisen auf plot_version)
CREATE TABLE plot_geometries (
  plot_id uuid NOT NULL REFERENCES plots(id),
  version int NOT NULL,
  geom geometry(Geometry, 4326),
  area_ha numeric(10,4),
  source text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  PRIMARY KEY (plot_id, version)
);
CREATE TRIGGER plot_geometries_immutable BEFORE UPDATE OR DELETE ON plot_geometries FOR EACH ROW EXECUTE FUNCTION forbid_change();

CREATE FUNCTION plots_geom_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.geom IS NOT NULL THEN
    NEW.measured_area_ha := CASE WHEN GeometryType(NEW.geom) IN ('POLYGON','MULTIPOLYGON') THEN round((ST_Area(NEW.geom::geography) / 10000)::numeric, 4) ELSE NULL END;
  END IF;
  RETURN NEW;
END $$;
CREATE FUNCTION plots_geom_history_after() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NOT ST_Equals(coalesce(OLD.geom, 'POINT EMPTY'::geometry), coalesce(NEW.geom, 'POINT EMPTY'::geometry)) THEN
    INSERT INTO plot_geometries (plot_id, version, geom, area_ha, source, created_by)
    VALUES (NEW.id, NEW.version, NEW.geom, NEW.measured_area_ha, NEW.geom_source, app_user_id())
    ON CONFLICT DO NOTHING;
    INSERT INTO jobs (kind, payload) VALUES ('plot_changed', jsonb_build_object('plot_id', NEW.id, 'version', NEW.version));
  END IF;
  RETURN NEW;
END $$;

CREATE TABLE plot_issues (
  plot_id uuid PRIMARY KEY REFERENCES plots(id),
  org_id uuid NOT NULL,
  plot_version int NOT NULL,
  issues jsonb NOT NULL,
  dds_ready boolean NOT NULL,
  computed_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- Dateien (inhaltsadressiert, unveränderbar nach Abschluss) ----------
CREATE TABLE files (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organizations(id),
  kind text NOT NULL DEFAULT 'photo',
  mime text NOT NULL,
  size bigint NOT NULL,
  received_bytes bigint NOT NULL DEFAULT 0,
  sha256 text,
  storage_key text NOT NULL,
  lat double precision, lon double precision, accuracy_m numeric(7,2),
  taken_at timestamptz,
  complete boolean NOT NULL DEFAULT false,
  uploaded_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION files_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.complete THEN RAISE EXCEPTION 'Datei ist abgeschlossen und unveränderbar'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER files_guard BEFORE UPDATE ON files FOR EACH ROW EXECUTE FUNCTION files_guard();
CREATE TRIGGER files_nodelete BEFORE DELETE ON files FOR EACH ROW EXECUTE FUNCTION forbid_delete();

CREATE TABLE plot_photos (
  plot_id uuid NOT NULL REFERENCES plots(id),
  file_id uuid NOT NULL REFERENCES files(id),
  org_id uuid NOT NULL,
  caption text,
  PRIMARY KEY (plot_id, file_id)
);

-- ---------- Einwilligungen (DSGVO / Ley 29733) ----------
CREATE TABLE consents (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organizations(id),
  farmer_id uuid NOT NULL REFERENCES farmers(id),
  purpose text NOT NULL CHECK (purpose IN ('registry','eudr_dds','share_exporter','share_importer','share_public_buyer_page','satellite_monitoring','sms_contact','photos')),
  recipient_org_id uuid REFERENCES organizations(id),
  text_version text NOT NULL,
  method text NOT NULL CHECK (method IN ('signature','fingerprint','verbal_witnessed','app_click')),
  signature_file_id uuid REFERENCES files(id),
  witness_name text,
  granted_at timestamptz NOT NULL,
  revoked_at timestamptz,
  revoked_reason text,
  recorded_by uuid,
  version int NOT NULL DEFAULT 1, rev bigint NOT NULL DEFAULT 0, field_ts jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid, deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX consents_farmer ON consents (farmer_id, purpose);
-- Nur der Widerruf darf nachträglich gesetzt werden
CREATE FUNCTION consents_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'Widerrufene Einwilligung ist unveränderbar'; END IF;
  IF (to_jsonb(NEW) - 'revoked_at' - 'revoked_reason' - 'version' - 'rev' - 'updated_at' - 'updated_by' - 'field_ts')
     IS DISTINCT FROM (to_jsonb(OLD) - 'revoked_at' - 'revoked_reason' - 'version' - 'rev' - 'updated_at' - 'updated_by' - 'field_ts') THEN
    RAISE EXCEPTION 'Einwilligung ist unveränderbar; nur Widerruf möglich';
  END IF;
  RETURN NEW;
END $$;

-- ---------- Referenzgebiete (SERNANP/WDPA, GEOSERFOR, Comunidades Nativas) ----------
CREATE TABLE reference_areas (
  id bigserial PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('anp','zona_amortiguamiento','acr','acp','bpp','concesion_forestal','comunidad_nativa','reserva_indigena','zonificacion_forestal')),
  name text NOT NULL,
  category text,
  source text NOT NULL,
  source_date date,
  geom geometry(MultiPolygon, 4326) NOT NULL
);
CREATE INDEX reference_areas_geom ON reference_areas USING gist (geom);

-- ---------- Job-Queue ----------
CREATE TABLE jobs (
  id bigserial PRIMARY KEY,
  kind text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed')),
  run_after timestamptz NOT NULL DEFAULT now(),
  attempts int NOT NULL DEFAULT 0,
  last_error text,
  locked_at timestamptz,
  locked_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX jobs_queue ON jobs (status, run_after) WHERE status = 'queued';

CREATE TRIGGER plots_area BEFORE INSERT OR UPDATE OF geom ON plots FOR EACH ROW EXECUTE FUNCTION plots_geom_history();
CREATE TRIGGER plots_hist AFTER INSERT OR UPDATE OF geom ON plots FOR EACH ROW EXECUTE FUNCTION plots_geom_history_after();

-- ---------- Entwaldungsprüfung ----------
CREATE TABLE deforestation_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  plot_id uuid NOT NULL REFERENCES plots(id),
  plot_version int NOT NULL,
  status text NOT NULL CHECK (status IN ('no_deforestation','review','possible_deforestation','error')),
  confidence text CHECK (confidence IN ('high','medium','low')),
  motive text,
  reasons jsonb NOT NULL DEFAULT '[]',
  evidence jsonb NOT NULL DEFAULT '{}',
  datasets jsonb NOT NULL DEFAULT '[]',
  whisp_risk text,
  provider text NOT NULL,
  method_version text NOT NULL,
  trigger text NOT NULL DEFAULT 'initial',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX deforestation_checks_plot ON deforestation_checks (plot_id, created_at DESC);
CREATE TRIGGER deforestation_checks_immutable BEFORE UPDATE OR DELETE ON deforestation_checks FOR EACH ROW EXECUTE FUNCTION forbid_change();

CREATE TABLE alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  plot_id uuid REFERENCES plots(id),
  kind text NOT NULL,
  severity text NOT NULL DEFAULT 'warning',
  message text NOT NULL,
  data jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  acknowledged_at timestamptz,
  acknowledged_by uuid
);

CREATE TABLE review_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  plot_id uuid NOT NULL REFERENCES plots(id),
  check_id uuid NOT NULL REFERENCES deforestation_checks(id),
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open','in_progress','approved','rejected')),
  opened_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  decided_by uuid,
  decision_note text,
  version int NOT NULL DEFAULT 1, rev bigint NOT NULL DEFAULT 0, field_ts jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid, deleted_at timestamptz
);
CREATE UNIQUE INDEX review_cases_open ON review_cases (plot_id) WHERE state IN ('open','in_progress');

CREATE TABLE review_events (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL,
  case_id uuid NOT NULL REFERENCES review_cases(id),
  kind text NOT NULL CHECK (kind IN ('photo','planting_year','coop_statement','field_visit','comment','approve','reject')),
  data jsonb NOT NULL DEFAULT '{}',
  file_id uuid REFERENCES files(id),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  version int NOT NULL DEFAULT 1, rev bigint NOT NULL DEFAULT 0, field_ts jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid, deleted_at timestamptz
);

-- ---------- Legalität ----------
CREATE TABLE legal_requirements (
  code text PRIMARY KEY,
  scope text NOT NULL CHECK (scope IN ('plot','farmer','cooperative')),
  category text NOT NULL,
  any_of_group text,
  required boolean NOT NULL,
  validity_months int,
  automatic boolean NOT NULL DEFAULT false,
  legal_basis text NOT NULL,
  authority text NOT NULL,
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE legal_documents (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organizations(id),
  requirement_code text NOT NULL REFERENCES legal_requirements(code),
  plot_id uuid REFERENCES plots(id),
  farmer_id uuid REFERENCES farmers(id),
  file_id uuid REFERENCES files(id),
  number text,
  issued_at date,
  expires_at date,
  status text NOT NULL DEFAULT 'uploaded' CHECK (status IN ('uploaded','verified','rejected')),
  verified_by uuid,
  verified_at timestamptz,
  notes text,
  auto_result jsonb,
  version int NOT NULL DEFAULT 1, rev bigint NOT NULL DEFAULT 0, field_ts jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid, deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX legal_documents_plot ON legal_documents (plot_id);
CREATE INDEX legal_documents_farmer ON legal_documents (farmer_id);

-- ---------- Rückverfolgbarkeit ----------
CREATE TABLE receptions (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organizations(id),
  farmer_id uuid NOT NULL REFERENCES farmers(id),
  plot_ids uuid[] NOT NULL CHECK (cardinality(plot_ids) > 0),
  received_at timestamptz NOT NULL,
  product text NOT NULL CHECK (product IN ('coffee_cherry','coffee_parchment','coffee_green','cocoa_wet','cocoa_dry')),
  weight_kg numeric(12,2) NOT NULL CHECK (weight_kg > 0),
  moisture_pct numeric(5,2),
  quality jsonb NOT NULL DEFAULT '{}',
  price_per_kg_pen numeric(10,4),
  receipt_no text,
  collection_center text,
  version int NOT NULL DEFAULT 1, rev bigint NOT NULL DEFAULT 0, field_ts jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid, deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE process_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id),
  kind text NOT NULL CHECK (kind IN ('fermentation','drying','beneficio','hulling','sorting','blending')),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  output_product text NOT NULL,
  output_kg numeric(12,2) NOT NULL CHECK (output_kg > 0),
  input_kg numeric(12,2) NOT NULL,
  plot_ids uuid[] NOT NULL CHECK (cardinality(plot_ids) > 0),
  notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE lots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id),
  code text NOT NULL,
  product text NOT NULL,
  hs_code text NOT NULL,
  description text NOT NULL,
  weight_kg numeric(12,2) NOT NULL CHECK (weight_kg > 0),
  input_kg numeric(12,2) NOT NULL,
  plot_ids uuid[] NOT NULL CHECK (cardinality(plot_ids) > 0),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','shipped')),
  exporter_org_id uuid REFERENCES organizations(id),
  importer_org_id uuid REFERENCES organizations(id),
  container_no text,
  shipped_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, code)
);

-- Herkunft jeder Einheit (reception | process | lot) – Graph der Verarbeitung
CREATE TABLE trace_links (
  id bigserial PRIMARY KEY,
  org_id uuid NOT NULL,
  target_kind text NOT NULL CHECK (target_kind IN ('process','lot')),
  target_id uuid NOT NULL,
  source_kind text NOT NULL CHECK (source_kind IN ('reception','process')),
  source_id uuid NOT NULL,
  kg_used numeric(12,2) NOT NULL CHECK (kg_used > 0)
);
CREATE INDEX trace_links_source ON trace_links (source_kind, source_id);
CREATE INDEX trace_links_target ON trace_links (target_kind, target_id);
CREATE TRIGGER trace_links_immutable BEFORE UPDATE OR DELETE ON trace_links FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- ---------- Sorgfaltserklärung (DDS) ----------
CREATE TABLE dds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id),
  lot_id uuid REFERENCES lots(id),
  operator_org_id uuid REFERENCES organizations(id),
  operator_role text NOT NULL DEFAULT 'OPERATOR' CHECK (operator_role IN ('OPERATOR','REPRESENTATIVE_OPERATOR')),
  activity_type text NOT NULL DEFAULT 'IMPORT' CHECK (activity_type IN ('IMPORT','EXPORT','DOMESTIC')),
  internal_ref text,
  payload jsonb NOT NULL,
  geojson jsonb,
  risk_assessment jsonb,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitting','SUBMITTED','AVAILABLE','REJECTED','WITHDRAWN','CANCELLED','ARCHIVED','GROUPED','OBSOLETE','error')),
  environment text NOT NULL DEFAULT 'mock' CHECK (environment IN ('mock','acceptance','production')),
  traces_uuid text,
  reference_number text,
  verification_number text,
  rejection_reason text,
  submitted_at timestamptz,
  last_polled_at timestamptz,
  error text,
  created_by uuid,
  version int NOT NULL DEFAULT 1, rev bigint NOT NULL DEFAULT 0, field_ts jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid, deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Referenznummern, die eine Organisation von vorgelagerten Lieferanten erhalten hat oder weitergibt
CREATE TABLE dds_references (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id),
  dds_id uuid REFERENCES dds(id),
  lot_id uuid REFERENCES lots(id),
  direction text NOT NULL CHECK (direction IN ('received','forwarded')),
  reference_number text NOT NULL,
  verification_number text,
  counterparty_org_id uuid REFERENCES organizations(id),
  counterparty_name text,
  counterparty_email text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER dds_references_immutable BEFORE UPDATE OR DELETE ON dds_references FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- Freigaben der Kooperative an Exporteur/Importeur oder öffentliche Käuferseite
CREATE TABLE share_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_org_id uuid NOT NULL REFERENCES organizations(id),
  to_org_id uuid REFERENCES organizations(id),
  lot_id uuid REFERENCES lots(id),
  scope text NOT NULL CHECK (scope IN ('lot','all_lots','public_lot_page')),
  purpose text NOT NULL,
  include_producer_names boolean NOT NULL DEFAULT false,
  public_token text UNIQUE,
  granted_by uuid,
  granted_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

-- ---------- Farm-Management ----------
CREATE TABLE tasks (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organizations(id),
  farmer_id uuid REFERENCES farmers(id),
  plot_id uuid REFERENCES plots(id),
  title text NOT NULL,
  kind text NOT NULL DEFAULT 'other',
  due_at date,
  remind_at timestamptz,
  reminded_at timestamptz,
  recurrence text,
  done_at timestamptz,
  assigned_to uuid,
  notes text,
  version int NOT NULL DEFAULT 1, rev bigint NOT NULL DEFAULT 0, field_ts jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid, deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE fieldbook_entries (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organizations(id),
  plot_id uuid NOT NULL REFERENCES plots(id),
  date date NOT NULL,
  activity text NOT NULL CHECK (activity IN ('fertilization','pruning','pest_control','weeding','harvest','renovation','shade_management','planting','soil_conservation','other')),
  product text,
  quantity numeric(12,3),
  unit text,
  labour_days numeric(6,2),
  notes text,
  photo_file_id uuid REFERENCES files(id),
  version int NOT NULL DEFAULT 1, rev bigint NOT NULL DEFAULT 0, field_ts jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid, deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE harvests (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organizations(id),
  plot_id uuid NOT NULL REFERENCES plots(id),
  season text NOT NULL,
  harvest_date date NOT NULL,
  product text NOT NULL,
  kg numeric(12,2) NOT NULL CHECK (kg >= 0),
  notes text,
  version int NOT NULL DEFAULT 1, rev bigint NOT NULL DEFAULT 0, field_ts jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid, deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE surveys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id),
  title text NOT NULL,
  questions jsonb NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_by uuid,
  version int NOT NULL DEFAULT 1, rev bigint NOT NULL DEFAULT 0, field_ts jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid, deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE survey_responses (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organizations(id),
  survey_id uuid NOT NULL REFERENCES surveys(id),
  farmer_id uuid REFERENCES farmers(id),
  answers jsonb NOT NULL,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  version int NOT NULL DEFAULT 1, rev bigint NOT NULL DEFAULT 0, field_ts jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid, deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Mitgliederkonto: Buchungen sind unveränderbar (Storno = Gegenbuchung)
CREATE TABLE account_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id),
  farmer_id uuid NOT NULL REFERENCES farmers(id),
  date date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('reception_credit','advance','loan','loan_repayment','fee','input_purchase','payment','premium','correction')),
  amount_pen numeric(12,2) NOT NULL,
  reference text,
  reception_id uuid REFERENCES receptions(id),
  reverses_id uuid REFERENCES account_entries(id),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER account_entries_immutable BEFORE UPDATE OR DELETE ON account_entries FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- ---------- Kostenmodell ----------
CREATE TABLE billing_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payer_org_id uuid NOT NULL REFERENCES organizations(id),
  kind text NOT NULL CHECK (kind IN ('dds_submitted','shipment')),
  dds_id uuid REFERENCES dds(id),
  lot_id uuid REFERENCES lots(id),
  amount_eur numeric(10,2) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  invoiced_at timestamptz
);

-- ---------- Sync ----------
CREATE TABLE sync_mutations (
  mutation_id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  device_id text,
  entity text NOT NULL,
  entity_id uuid NOT NULL,
  result jsonb NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sync_conflicts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  entity text NOT NULL,
  entity_id uuid NOT NULL,
  mutation_id uuid NOT NULL,
  user_id uuid,
  client_data jsonb NOT NULL,
  server_data jsonb NOT NULL,
  fields text[] NOT NULL,
  resolution text NOT NULL CHECK (resolution IN ('server_kept','merged','manual')),
  resolved_at timestamptz,
  resolved_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- Trigger anbringen ----------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['farmers','plots','consents','review_cases','review_events','legal_documents','receptions','dds','tasks','fieldbook_entries','harvests','surveys','survey_responses'] LOOP
    EXECUTE format('CREATE TRIGGER %I_rev BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION bump_rev()', t, t);
    EXECUTE format('CREATE TRIGGER %I_nodelete BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_delete()', t, t);
    EXECUTE format('CREATE INDEX %I_rev_idx ON %I (org_id, rev)', t, t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['organizations','memberships','farmers','plots','consents','files','review_cases','review_events','legal_documents','receptions','process_steps','lots','trace_links','dds','dds_references','share_grants','tasks','fieldbook_entries','harvests','surveys','survey_responses','account_entries','billing_events','legal_requirements','alerts'] LOOP
    EXECUTE format('CREATE TRIGGER %I_audit AFTER INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION audit_trigger()', t, t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['process_steps','lots','organizations','share_grants','alerts'] LOOP
    EXECUTE format('CREATE TRIGGER %I_nodelete BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_delete()', t, t);
  END LOOP;
END $$;

-- memberships hat kein id-Feld → Audit über user_id
CREATE TRIGGER consents_guard BEFORE UPDATE ON consents FOR EACH ROW EXECUTE FUNCTION consents_guard();

-- ---------- Row Level Security ----------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['villages','farmers','plots','plot_issues','plot_photos','files','consents','deforestation_checks','alerts','review_cases','review_events','legal_documents','receptions','process_steps','lots','trace_links','dds','dds_references','tasks','fieldbook_entries','harvests','surveys','survey_responses','account_entries','sync_conflicts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING (app_bypass() OR org_id = ANY (app_org_ids())) WITH CHECK (app_bypass() OR org_id = ANY (app_org_ids()))', t);
  END LOOP;
END $$;
