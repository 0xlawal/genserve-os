-- GenServe OS schema (SQLite dialect; kept PostgreSQL-compatible in spirit:
-- TEXT PKs are uuid strings, timestamps are ISO-8601 UTC, every tenant row
-- carries business_id).

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);

-- ---------------------------------------------------------------- tenancy
CREATE TABLE IF NOT EXISTS businesses (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  is_demo INTEGER NOT NULL DEFAULT 0,
  timezone TEXT NOT NULL DEFAULT 'Africa/Lagos',
  currency TEXT NOT NULL DEFAULT 'NGN',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  role TEXT NOT NULL CHECK (role IN ('owner','dispatcher','technician','client')),
  password_hash TEXT NOT NULL,          -- scrypt: salt:hash (hex)
  is_active INTEGER NOT NULL DEFAULT 1,
  theme TEXT NOT NULL DEFAULT 'system' CHECK (theme IN ('light','dark','system')),
  last_sync_at TEXT,                    -- last successful technician sync (server receipt)
  created_at TEXT NOT NULL,
  UNIQUE (email)
);
CREATE INDEX IF NOT EXISTS idx_users_business ON users(business_id);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,          -- sha256 of the bearer token
  user_id TEXT NOT NULL REFERENCES users(id),
  device_label TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- ---------------------------------------------------------------- register
CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  name TEXT NOT NULL,
  contact_name TEXT,
  phone TEXT,
  email TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_customers_business ON customers(business_id);

CREATE TABLE IF NOT EXISTS sites (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  customer_id TEXT NOT NULL REFERENCES customers(id),
  name TEXT NOT NULL,
  address TEXT,
  access_notes TEXT,
  contact_name TEXT,
  contact_phone TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sites_business ON sites(business_id);
CREATE INDEX IF NOT EXISTS idx_sites_customer ON sites(customer_id);

CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  site_id TEXT NOT NULL REFERENCES sites(id),
  label TEXT NOT NULL,                  -- e.g. "Main office 250 kVA"
  manufacturer TEXT,
  model TEXT,
  serial_number TEXT,
  rated_capacity_kva REAL,
  engine_details TEXT,
  installed_on TEXT,                    -- date, blank if unknown
  current_meter_reading REAL,           -- operating hours at last recorded reading
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assets_business ON assets(business_id);
CREATE INDEX IF NOT EXISTS idx_assets_site ON assets(site_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_assets_serial
  ON assets(business_id, serial_number) WHERE serial_number IS NOT NULL AND serial_number <> '';

CREATE TABLE IF NOT EXISTS imports (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  kind TEXT NOT NULL CHECK (kind IN ('customers','assets')),
  file_name TEXT NOT NULL,
  row_count INTEGER NOT NULL,
  problem_count INTEGER NOT NULL DEFAULT 0,
  imported_by TEXT NOT NULL REFERENCES users(id),
  imported_at TEXT NOT NULL
);

-- ---------------------------------------------------------------- agreements & schedules
CREATE TABLE IF NOT EXISTS agreements (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  customer_id TEXT NOT NULL REFERENCES customers(id),
  name TEXT NOT NULL,
  start_date TEXT NOT NULL,             -- date
  end_date TEXT NOT NULL,               -- date
  scope TEXT,
  billing_note TEXT,
  visit_cadence_days INTEGER,           -- calendar-interval maintenance visits
  service_hours_allowance REAL,
  owner_user_id TEXT REFERENCES users(id),
  reminder_window_days INTEGER NOT NULL DEFAULT 14,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agreements_business ON agreements(business_id);

CREATE TABLE IF NOT EXISTS agreement_assets (
  agreement_id TEXT NOT NULL REFERENCES agreements(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES assets(id),
  PRIMARY KEY (agreement_id, asset_id)
);

-- ---------------------------------------------------------------- checklists (versioned)
CREATE TABLE IF NOT EXISTS checklist_templates (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS checklist_versions (
  id TEXT PRIMARY KEY,
  template_id TEXT NOT NULL REFERENCES checklist_templates(id),
  version INTEGER NOT NULL,
  items_json TEXT NOT NULL,             -- [{key,label,kind:'pass_fail'|'value'|'note'}...]
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  UNIQUE (template_id, version)
);

-- ---------------------------------------------------------------- work orders
CREATE TABLE IF NOT EXISTS work_orders (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  ref TEXT NOT NULL,                    -- human ref e.g. WO-0142
  kind TEXT NOT NULL CHECK (kind IN ('maintenance','breakdown','inspection','installation','followup')),
  status TEXT NOT NULL CHECK (status IN
    ('new','scheduled','in_progress','waiting_parts','waiting_customer','completed','invoiced','closed','cancelled')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal','urgent')),
  customer_id TEXT NOT NULL REFERENCES customers(id),
  site_id TEXT NOT NULL REFERENCES sites(id),
  agreement_id TEXT REFERENCES agreements(id),
  checklist_version_id TEXT REFERENCES checklist_versions(id),
  technician_id TEXT REFERENCES users(id),
  scheduled_date TEXT,                  -- date
  scheduled_time TEXT,                  -- "HH:mm" local
  access_instructions TEXT,
  agreed_scope TEXT,
  cancel_reason TEXT,
  due_date TEXT,                        -- next due date once completed (maintenance)
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  base_version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (business_id, ref)
);
CREATE INDEX IF NOT EXISTS idx_wo_business ON work_orders(business_id);
CREATE INDEX IF NOT EXISTS idx_wo_technician ON work_orders(business_id, technician_id);
CREATE INDEX IF NOT EXISTS idx_wo_status ON work_orders(business_id, status);

CREATE TABLE IF NOT EXISTS work_order_assets (
  work_order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES assets(id),
  PRIMARY KEY (work_order_id, asset_id)
);

-- Append-only history: status changes, reschedules, assignments, corrections.
CREATE TABLE IF NOT EXISTS work_order_events (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  work_order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL REFERENCES users(id),
  event_type TEXT NOT NULL,             -- status_change|assigned|rescheduled|note|correction|report_shared
  detail_json TEXT NOT NULL,            -- {from,to,reason,date,...}
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_woe_wo ON work_order_events(work_order_id);

-- Field capture ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS readings (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  work_order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES assets(id),
  kind TEXT NOT NULL,                   -- meter_start|meter_end|voltage|pressure|custom
  label TEXT NOT NULL,
  value TEXT NOT NULL,                  -- numeric or short text
  recorded_by TEXT NOT NULL REFERENCES users(id),
  recorded_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS checklist_results (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  work_order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  item_key TEXT NOT NULL,
  result_json TEXT NOT NULL,            -- {value} or {pass:true} or {note}
  recorded_by TEXT NOT NULL REFERENCES users(id),
  recorded_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS findings (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  work_order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  recommendation TEXT,
  recorded_by TEXT NOT NULL REFERENCES users(id),
  recorded_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS parts (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  name TEXT NOT NULL,
  sku TEXT,
  unit_cost REAL,                       -- internal only; never on client reports
  created_at TEXT NOT NULL,
  UNIQUE (business_id, name)
);

CREATE TABLE IF NOT EXISTS part_usages (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  work_order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  part_id TEXT NOT NULL REFERENCES parts(id),
  quantity REAL NOT NULL,
  recorded_by TEXT NOT NULL REFERENCES users(id),
  recorded_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  work_order_id TEXT REFERENCES work_orders(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('photo','document')),
  storage_key TEXT NOT NULL,
  mime TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  share_in_report INTEGER NOT NULL DEFAULT 0,
  uploaded_by TEXT NOT NULL REFERENCES users(id),
  uploaded_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS acknowledgements (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  work_order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  accepted_by_name TEXT NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('signature','typed')),
  signature_png TEXT,                   -- storage key when signed
  accepted_at TEXT NOT NULL
);

-- ---------------------------------------------------------------- money (status tracking only)
CREATE TABLE IF NOT EXISTS estimates (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  work_order_id TEXT REFERENCES work_orders(id),
  ref TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft','sent','approved','declined','expired')),
  total REAL,
  valid_until TEXT,
  follow_up_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, ref)
);

CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  work_order_id TEXT REFERENCES work_orders(id),
  ref TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft','sent','partly_paid','paid','overdue','voided')),
  total REAL,
  balance REAL,
  follow_up_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, ref)
);

-- ---------------------------------------------------------------- offline sync
CREATE TABLE IF NOT EXISTS sync_operations (
  id TEXT PRIMARY KEY,                  -- client-generated uuid: idempotency key
  business_id TEXT NOT NULL REFERENCES businesses(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  work_order_id TEXT NOT NULL REFERENCES work_orders(id),
  op_type TEXT NOT NULL,                -- reading|checklist_result|finding|part_usage|acknowledgement|arrival|status
  payload_json TEXT NOT NULL,
  client_timestamp TEXT NOT NULL,
  base_version INTEGER NOT NULL,
  received_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_conflicts (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  work_order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  field TEXT NOT NULL,
  server_value_json TEXT NOT NULL,
  client_value_json TEXT NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0,
  resolved_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);

-- ---------------------------------------------------------------- audit
CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  actor_id TEXT REFERENCES users(id),
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  detail_json TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_business ON audit_events(business_id, created_at);