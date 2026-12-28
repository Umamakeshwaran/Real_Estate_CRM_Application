CREATE TABLE branches (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL, city text NOT NULL, state text NOT NULL, pincode text, active boolean NOT NULL DEFAULT true
);
CREATE TABLE users (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL, email text NOT NULL UNIQUE, phone text, password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin','manager','agent')),
  branch_id int REFERENCES branches, languages text[] NOT NULL DEFAULT '{en}',
  rera_agent_no text, active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sessions (
  token_hash text PRIMARY KEY, user_id int NOT NULL REFERENCES users ON DELETE CASCADE, expires_at timestamptz NOT NULL
);
CREATE TABLE settings ( key text PRIMARY KEY, value jsonb NOT NULL );

-- kind drives behaviour; name and order are free to change.
CREATE TABLE stages (
  key text PRIMARY KEY, name text NOT NULL, position int NOT NULL,
  kind text NOT NULL CHECK (kind IN ('open','booking','won','lost','paused')), active boolean NOT NULL DEFAULT true
);
CREATE TABLE lead_sources (
  key text PRIMARY KEY, name text NOT NULL, intake_key_hash text UNIQUE, branch_id int REFERENCES branches, active boolean NOT NULL DEFAULT true
);

CREATE TABLE projects (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  branch_id int NOT NULL REFERENCES branches, name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('plots','apartments','villas','commercial')),
  description text NOT NULL DEFAULT '', address text NOT NULL, locality text NOT NULL, city text NOT NULL, state text NOT NULL, pincode text NOT NULL,
  lat double precision, lng double precision, total_acres numeric(10,3),
  rera_status text NOT NULL DEFAULT 'applied' CHECK (rera_status IN ('registered','applied','exempt')),
  rera_no text, rera_valid_until date, rera_website text, rera_exempt_reason text,
  approval_authority text, approval_no text, approval_date date, survey_nos text,
  gst_percent numeric(5,2) NOT NULL DEFAULT 0, local_unit text NOT NULL DEFAULT 'cent',
  layout jsonb NOT NULL DEFAULT '{}', active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (rera_status <> 'registered' OR (rera_no IS NOT NULL AND rera_valid_until IS NOT NULL)),
  CHECK (rera_status <> 'exempt' OR rera_exempt_reason IS NOT NULL)
);
CREATE TABLE project_phases (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, project_id int NOT NULL REFERENCES projects,
  name text NOT NULL, status text NOT NULL CHECK (status IN ('planned','under_construction','ready')), possession_date date
);
CREATE TABLE units (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id int NOT NULL REFERENCES projects, phase_id int REFERENCES project_phases, code text NOT NULL,
  status text NOT NULL DEFAULT 'available' CHECK (status IN ('available','reserved','sold','blocked')),
  area_sqft numeric(12,2) NOT NULL CHECK (area_sqft > 0), carpet_sqft numeric(12,2),
  rate_per_sqft numeric(12,2) NOT NULL CHECK (rate_per_sqft >= 0), price numeric(14,2) NOT NULL CHECK (price >= 0),
  facing text, floor int, bedrooms int, geom jsonb,
  UNIQUE (project_id, code)
);
CREATE TABLE media (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id int NOT NULL REFERENCES projects, kind text NOT NULL CHECK (kind IN ('photo','panorama','model','brochure')),
  title text NOT NULL, storage_key text NOT NULL, mime text NOT NULL, size_bytes int NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE clients (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL, phone text NOT NULL UNIQUE, email text, language text NOT NULL DEFAULT 'en',
  address text, city text, state text, pincode text,
  opted_out_at timestamptz, opt_out_channel text, erased_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE consents (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, client_id int NOT NULL REFERENCES clients,
  channel text NOT NULL DEFAULT 'ai_voice' CHECK (channel IN ('ai_voice','whatsapp','sms')),
  basis text NOT NULL CHECK (basis IN ('explicit','inquiry','booking')),
  origin text NOT NULL CHECK (origin IN ('client_initiated','agent_requested')),
  evidence text NOT NULL, notice_version text NOT NULL, dlt_ref text,
  obtained_at timestamptz NOT NULL, expires_at timestamptz, revoked_at timestamptz,
  recorded_by int REFERENCES users, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE leads (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id int NOT NULL REFERENCES clients, project_id int REFERENCES projects, branch_id int NOT NULL REFERENCES branches,
  source_key text NOT NULL REFERENCES lead_sources, campaign text, stage_key text NOT NULL REFERENCES stages DEFAULT 'new',
  assigned_to int REFERENCES users, property_type text, preferred_location text,
  budget_min numeric(14,2), budget_max numeric(14,2), requirements text, timeline text,
  interest text CHECK (interest IN ('hot','warm','cold')), lost_reason text,
  created_at timestamptz NOT NULL DEFAULT now(), stage_changed_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (budget_min IS NULL OR budget_max IS NULL OR budget_min <= budget_max)
);
CREATE INDEX ON leads (assigned_to, stage_key);
CREATE INDEX ON leads (branch_id, created_at);
CREATE INDEX ON leads (client_id);
CREATE TABLE activities (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, lead_id int NOT NULL REFERENCES leads,
  user_id int REFERENCES users, kind text NOT NULL, body text NOT NULL, meta jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON activities (lead_id, created_at DESC);
CREATE TABLE followups (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, lead_id int NOT NULL REFERENCES leads,
  kind text NOT NULL CHECK (kind IN ('call','reminder','meeting','site_visit')), title text NOT NULL,
  due_at timestamptz NOT NULL, assigned_to int REFERENCES users,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','done','cancelled','no_show')),
  client_confirmed boolean, outcome text, completed_at timestamptz, created_by int REFERENCES users, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON followups (assigned_to, status, due_at);
CREATE INDEX ON followups (lead_id);

CREATE TABLE bookings (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  lead_id int NOT NULL REFERENCES leads, unit_id int NOT NULL REFERENCES units, agent_id int REFERENCES users,
  status text NOT NULL CHECK (status IN ('hold','booked','agreement','registered','cancelled','expired')),
  price numeric(14,2) NOT NULL, gst_percent numeric(5,2) NOT NULL DEFAULT 0,
  hold_expires_at timestamptz, booked_at timestamptz, agreement_date date, agreement_no text, registered_on date,
  cancelled_at timestamptz, cancel_reason text, refund_amount numeric(14,2), created_at timestamptz NOT NULL DEFAULT now()
);
-- The database itself refuses a second live booking on one unit.
CREATE UNIQUE INDEX one_live_booking_per_unit ON bookings (unit_id) WHERE status IN ('hold','booked','agreement','registered');
CREATE TABLE payments (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, booking_id int NOT NULL REFERENCES bookings,
  amount numeric(14,2) NOT NULL CHECK (amount > 0), mode text NOT NULL CHECK (mode IN ('upi','neft','rtgs','imps','cheque','dd','home_loan')),
  reference text NOT NULL, paid_on date NOT NULL, note text, recorded_by int REFERENCES users, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (booking_id, mode, reference)
);
CREATE TABLE documents (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, booking_id int NOT NULL REFERENCES bookings,
  kind text NOT NULL, title text NOT NULL, storage_key text NOT NULL, mime text NOT NULL, size_bytes int NOT NULL,
  uploaded_by int REFERENCES users, created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE voice_calls (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, lead_id int NOT NULL REFERENCES leads, followup_id int REFERENCES followups,
  purpose text NOT NULL CHECK (purpose IN ('requirements','visit_confirm','feedback')), language text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('simulated','live')),
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','ready','dialling','in_progress','completed','no_answer','failed','blocked','cancelled')),
  scheduled_at timestamptz NOT NULL, started_at timestamptz, ended_at timestamptz,
  token text NOT NULL UNIQUE, provider_ref text, compliance jsonb NOT NULL DEFAULT '{}', state jsonb NOT NULL DEFAULT '{}',
  outcome text, summary text, block_reason text, scheduled_by int REFERENCES users, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON voice_calls (status, scheduled_at);
CREATE TABLE voice_turns (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, call_id int NOT NULL REFERENCES voice_calls,
  speaker text NOT NULL CHECK (speaker IN ('assistant','client')), text text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE audit_log (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, user_id int REFERENCES users, action text NOT NULL,
  entity text NOT NULL, entity_id text, detail jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO stages (key,name,position,kind) VALUES
 ('new','New Lead',1,'open'),('contacted','Contacted',2,'open'),('interested','Interested',3,'open'),
 ('followup','Follow-Up Scheduled',4,'open'),('site_visit','Site Visit',5,'open'),('negotiation','Negotiation',6,'open'),
 ('booking','Booking',7,'booking'),('closed','Closed',8,'won'),
 ('no_response','No Response',9,'paused'),('on_hold','On Hold',10,'paused'),('not_interested','Not Interested',11,'lost');
INSERT INTO lead_sources (key,name) VALUES
 ('website','Website'),('ads','Advertisement'),('whatsapp','WhatsApp'),('call','Phone call'),('manual','Walk-in / manual'),('referral','Referral');
INSERT INTO settings (key,value) VALUES
 ('company','{"name":"Uyron RealtyFlow","tagline":"Every plot, every promise, on record"}'),
 ('calling','{"mode":"simulated","window_start":10,"window_end":19,"max_attempts_7d":3,"a2p_declared":false,"a2p_declared_on":null,"dlt_entity_id":"","cli_promotional":"","cli_service":"","notice_version":"v1"}'),
 ('booking','{"hold_hours":48}');
