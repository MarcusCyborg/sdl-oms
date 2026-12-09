ALTER TABLE purchase_orders
  ADD COLUMN IF NOT EXISTS reason text,
  ADD COLUMN IF NOT EXISTS review_note text,
  ADD COLUMN IF NOT EXISTS approved_at timestamptz;

ALTER TABLE goods_receipts
  ADD COLUMN IF NOT EXISTS idempotency_key text UNIQUE;

CREATE INDEX IF NOT EXISTS purchase_orders_status_idx ON purchase_orders (status, created_at DESC);
CREATE INDEX IF NOT EXISTS goods_receipts_po_idx ON goods_receipts (purchase_order_id, received_at DESC);

CREATE SEQUENCE IF NOT EXISTS purchase_order_code_seq START 1;
CREATE SEQUENCE IF NOT EXISTS goods_receipt_code_seq START 1;
