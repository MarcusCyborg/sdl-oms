CREATE TABLE IF NOT EXISTS public.demo_seed_versions (
  version text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now(),
  scenario_seed bigint
);

CREATE SCHEMA IF NOT EXISTS demo_admin;

REVOKE ALL ON SCHEMA demo_admin FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON SCHEMA demo_admin FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON SCHEMA demo_admin FROM authenticated';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS demo_admin.target_marker (
  id smallint PRIMARY KEY CHECK (id = 1),
  marker_key text NOT NULL,
  project_ref text NOT NULL,
  environment_kind text NOT NULL CHECK (environment_kind IN ('local_demo', 'demo_preview', 'demo_live')),
  dataset_version text NOT NULL,
  dataset_checksum text NOT NULL,
  demo_period_from date NOT NULL,
  demo_period_to date NOT NULL,
  demo_default_grain text NOT NULL CHECK (demo_default_grain IN ('day', 'week', 'month')),
  reset_enabled_db boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS demo_admin.baseline_snapshots (
  version text PRIMARY KEY,
  checksum text NOT NULL,
  schema_version text NOT NULL,
  table_manifest jsonb NOT NULL,
  row_counts jsonb NOT NULL,
  pending_po_manifest jsonb NOT NULL,
  sequence_states jsonb NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS demo_admin.dataset_state (
  id smallint PRIMARY KEY CHECK (id = 1),
  dataset_epoch bigint NOT NULL DEFAULT 1,
  last_reset_at timestamptz,
  last_reset_id uuid
);

INSERT INTO demo_admin.dataset_state (id, dataset_epoch)
VALUES (1, 1)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS demo_admin.reset_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid UNIQUE NOT NULL,
  actor_user_id text NOT NULL,
  actor_email text,
  target_project_ref text NOT NULL,
  snapshot_version text NOT NULL,
  snapshot_checksum text NOT NULL,
  status text NOT NULL CHECK (status IN ('IN_PROGRESS', 'SUCCEEDED', 'FAILED', 'REJECTED')),
  epoch_before bigint,
  epoch_after bigint,
  duration_ms integer,
  verification_summary jsonb,
  error_code text,
  error_message text,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

CREATE INDEX IF NOT EXISTS reset_audit_log_started_idx
  ON demo_admin.reset_audit_log (started_at DESC);

ALTER TABLE demo_admin.target_marker ENABLE ROW LEVEL SECURITY;
ALTER TABLE demo_admin.baseline_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE demo_admin.dataset_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE demo_admin.reset_audit_log ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON ALL TABLES IN SCHEMA demo_admin FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA demo_admin FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA demo_admin FROM authenticated';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION demo_admin.restart_oms_sequences(seq_targets jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  allowed_seqs text[] := ARRAY[
    'sales_order_code_seq',
    'invoice_code_seq',
    'shipment_code_seq',
    'purchase_order_code_seq',
    'goods_receipt_code_seq',
    'damage_record_code_seq',
    'sales_return_code_seq'
  ];
  seq_name text;
  key_count integer;
  raw_val text;
  next_val bigint;
BEGIN
  IF seq_targets IS NULL OR jsonb_typeof(seq_targets) <> 'object' THEN
    RAISE EXCEPTION 'seq_targets phải là jsonb object hợp lệ';
  END IF;

  SELECT count(*)::integer INTO key_count FROM jsonb_object_keys(seq_targets);
  IF key_count <> array_length(allowed_seqs, 1) THEN
    RAISE EXCEPTION 'seq_targets phải chứa đúng % sequence được phép', array_length(allowed_seqs, 1);
  END IF;

  FOR seq_name IN SELECT jsonb_object_keys(seq_targets)
  LOOP
    IF NOT (seq_name = ANY(allowed_seqs)) THEN
      RAISE EXCEPTION 'Sequence không thuộc danh sách cho phép: %', seq_name;
    END IF;
  END LOOP;

  FOREACH seq_name IN ARRAY allowed_seqs
  LOOP
    raw_val := seq_targets ->> seq_name;
    IF raw_val IS NULL OR raw_val !~ '^[0-9]+$' THEN
      RAISE EXCEPTION 'Giá trị sequence không hợp lệ cho %: %', seq_name, raw_val;
    END IF;
    next_val := raw_val::bigint;
    IF next_val < 1 THEN
      RAISE EXCEPTION 'Giá trị sequence phải >= 1 cho %: %', seq_name, next_val;
    END IF;
    EXECUTE format('ALTER SEQUENCE public.%I RESTART WITH %s', seq_name, next_val);
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION demo_admin.restart_oms_sequences(jsonb) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION demo_admin.restart_oms_sequences(jsonb) FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION demo_admin.restart_oms_sequences(jsonb) FROM authenticated';
  END IF;
END $$;
