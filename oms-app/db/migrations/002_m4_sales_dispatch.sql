CREATE TABLE invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_code text NOT NULL UNIQUE,
  sales_order_id uuid NOT NULL UNIQUE REFERENCES sales_orders(id),
  status text NOT NULL CHECK (status IN ('ISSUED', 'VOID')),
  total_amount numeric(14,2) NOT NULL CHECK (total_amount >= 0),
  issued_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz
);

CREATE TABLE shipments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_code text NOT NULL UNIQUE,
  sales_order_id uuid NOT NULL UNIQUE REFERENCES sales_orders(id),
  dispatched_by uuid NOT NULL REFERENCES users(id),
  carrier_method text NOT NULL,
  tracking_code text,
  dispatched_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE shipment_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id uuid NOT NULL REFERENCES shipments(id),
  sales_order_item_id uuid NOT NULL REFERENCES sales_order_items(id),
  shipped_base_qty integer NOT NULL CHECK (shipped_base_qty > 0),
  UNIQUE (shipment_id, sales_order_item_id)
);

CREATE INDEX sales_order_items_order_idx ON sales_order_items (sales_order_id);
CREATE INDEX sales_order_items_unit_idx ON sales_order_items (product_unit_id);
CREATE INDEX shipment_items_order_line_idx ON shipment_items (sales_order_item_id);
CREATE INDEX stock_movements_sales_item_idx ON stock_movements (sales_order_item_id) WHERE sales_order_item_id IS NOT NULL;

CREATE SEQUENCE IF NOT EXISTS sales_order_code_seq START 1;
CREATE SEQUENCE IF NOT EXISTS invoice_code_seq START 1;
CREATE SEQUENCE IF NOT EXISTS shipment_code_seq START 1;
