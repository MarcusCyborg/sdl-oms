CREATE TABLE damage_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  damage_code text NOT NULL UNIQUE,
  product_id uuid NOT NULL REFERENCES products(id),
  reported_by uuid NOT NULL REFERENCES users(id),
  approved_by uuid REFERENCES users(id),
  qty_base integer NOT NULL CHECK (qty_base > 0),
  reason text NOT NULL,
  status text NOT NULL CHECK (status IN ('QUARANTINED', 'WRITTEN_OFF', 'RELEASED')),
  idempotency_key text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolution_note text,
  CHECK (
    (status = 'QUARANTINED' AND resolved_at IS NULL AND approved_by IS NULL)
    OR (status <> 'QUARANTINED' AND resolved_at IS NOT NULL AND approved_by IS NOT NULL)
  )
);

CREATE INDEX damage_records_product_idx ON damage_records (product_id, created_at DESC);
CREATE INDEX damage_records_status_idx ON damage_records (status, created_at DESC);

CREATE TABLE sales_returns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  return_code text NOT NULL UNIQUE,
  shipment_id uuid NOT NULL UNIQUE REFERENCES shipments(id),
  processed_by uuid NOT NULL REFERENCES users(id),
  status text NOT NULL CHECK (status IN ('PROCESSED')),
  note text,
  idempotency_key text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  damaged_written_off_by uuid REFERENCES users(id),
  damaged_written_off_at timestamptz,
  damaged_write_off_note text,
  CHECK ((damaged_written_off_by IS NULL) = (damaged_written_off_at IS NULL))
);

CREATE INDEX sales_returns_created_idx ON sales_returns (created_at DESC);

CREATE TABLE sales_return_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sales_return_id uuid NOT NULL REFERENCES sales_returns(id),
  shipment_item_id uuid NOT NULL REFERENCES shipment_items(id),
  sellable_base_qty integer NOT NULL CHECK (sellable_base_qty >= 0),
  damaged_base_qty integer NOT NULL CHECK (damaged_base_qty >= 0),
  reason text,
  CHECK (sellable_base_qty + damaged_base_qty > 0)
);

CREATE INDEX sales_return_items_return_idx ON sales_return_items (sales_return_id);
CREATE INDEX sales_return_items_shipment_line_idx ON sales_return_items (shipment_item_id);

CREATE SEQUENCE IF NOT EXISTS damage_record_code_seq START 1;
CREATE SEQUENCE IF NOT EXISTS sales_return_code_seq START 1;
