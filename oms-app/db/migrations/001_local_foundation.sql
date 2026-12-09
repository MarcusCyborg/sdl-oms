CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name text NOT NULL,
  email text NOT NULL UNIQUE,
  role text NOT NULL CHECK (role IN ('MANAGER', 'SALES', 'WAREHOUSE'))
);

CREATE TABLE customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  phone text,
  default_ship_to text,
  default_bill_to text
);

CREATE TABLE suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  contact_info text
);

CREATE TABLE products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku text NOT NULL UNIQUE,
  name text NOT NULL,
  brand text,
  base_unit text NOT NULL CHECK (base_unit IN ('UNIT', 'PACK', 'BOTTLE')),
  reorder_point integer NOT NULL CHECK (reorder_point >= 0),
  is_active boolean NOT NULL DEFAULT true
);

CREATE TABLE product_units (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products(id),
  unit_name text NOT NULL,
  base_qty_per_unit integer NOT NULL CHECK (base_qty_per_unit > 0),
  catalogue_price numeric(14,2) NOT NULL CHECK (catalogue_price >= 0),
  UNIQUE (product_id, unit_name)
);

CREATE TABLE sales_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_code text NOT NULL UNIQUE,
  channel text NOT NULL CHECK (channel IN ('WHOLESALE', 'ECOMMERCE')),
  external_order_ref text,
  customer_id uuid NOT NULL REFERENCES customers(id),
  created_by uuid NOT NULL REFERENCES users(id),
  status text NOT NULL CHECK (status IN ('DRAFT', 'CONFIRMED', 'PACKING', 'SHIPPED', 'COMPLETED', 'RETURNED', 'CANCELLED')),
  ship_to_address text NOT NULL,
  bill_to_address text NOT NULL,
  total_amount numeric(14,2) NOT NULL CHECK (total_amount >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz
);

CREATE TABLE sales_order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sales_order_id uuid NOT NULL REFERENCES sales_orders(id),
  product_unit_id uuid NOT NULL REFERENCES product_units(id),
  base_qty_per_unit_snapshot integer NOT NULL CHECK (base_qty_per_unit_snapshot > 0),
  input_qty integer NOT NULL CHECK (input_qty > 0),
  base_qty integer NOT NULL CHECK (base_qty = input_qty * base_qty_per_unit_snapshot),
  price_per_input_unit numeric(14,2) NOT NULL CHECK (price_per_input_unit >= 0)
);

CREATE TABLE purchase_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  po_code text NOT NULL UNIQUE,
  supplier_id uuid NOT NULL REFERENCES suppliers(id),
  created_by uuid NOT NULL REFERENCES users(id),
  approved_by uuid REFERENCES users(id),
  status text NOT NULL CHECK (status IN ('DRAFT', 'PENDING_APPROVAL', 'OPEN', 'PARTIALLY_RECEIVED', 'CLOSED', 'CANCELLED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  closed_at timestamptz,
  CHECK (sent_at IS NULL OR approved_by IS NOT NULL)
);

CREATE TABLE purchase_order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_id uuid NOT NULL REFERENCES purchase_orders(id),
  product_unit_id uuid NOT NULL REFERENCES product_units(id),
  base_qty_per_unit_snapshot integer NOT NULL CHECK (base_qty_per_unit_snapshot > 0),
  input_qty integer NOT NULL CHECK (input_qty > 0),
  ordered_base_qty integer NOT NULL CHECK (ordered_base_qty = input_qty * base_qty_per_unit_snapshot)
);
CREATE INDEX purchase_order_items_unit_idx ON purchase_order_items (product_unit_id);

CREATE TABLE goods_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_code text NOT NULL UNIQUE,
  purchase_order_id uuid NOT NULL REFERENCES purchase_orders(id),
  received_by uuid NOT NULL REFERENCES users(id),
  received_at timestamptz NOT NULL DEFAULT now(),
  note text
);

CREATE TABLE goods_receipt_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  goods_receipt_id uuid NOT NULL REFERENCES goods_receipts(id),
  po_item_id uuid NOT NULL REFERENCES purchase_order_items(id),
  received_unit_id uuid NOT NULL REFERENCES product_units(id),
  base_qty_per_unit_snapshot integer NOT NULL CHECK (base_qty_per_unit_snapshot > 0),
  input_qty integer NOT NULL CHECK (input_qty > 0),
  received_base_qty integer NOT NULL CHECK (received_base_qty = input_qty * base_qty_per_unit_snapshot)
);
CREATE INDEX goods_receipt_items_line_idx ON goods_receipt_items (po_item_id);
CREATE INDEX goods_receipt_items_header_idx ON goods_receipt_items (goods_receipt_id);

CREATE TABLE inventory_balances (
  product_id uuid PRIMARY KEY REFERENCES products(id),
  on_hand_qty integer NOT NULL DEFAULT 0 CHECK (on_hand_qty >= 0),
  reserved_qty integer NOT NULL DEFAULT 0 CHECK (reserved_qty >= 0),
  quarantine_qty integer NOT NULL DEFAULT 0 CHECK (quarantine_qty >= 0),
  returned_damaged_qty integer NOT NULL DEFAULT 0 CHECK (returned_damaged_qty >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (reserved_qty + quarantine_qty <= on_hand_qty)
);

CREATE TABLE stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products(id),
  movement_type text NOT NULL,
  qty_delta integer NOT NULL CHECK (qty_delta <> 0),
  balance_bucket text NOT NULL CHECK (balance_bucket IN ('ON_HAND', 'RESERVED', 'QUARANTINE', 'RETURNED_DAMAGED')),
  ref_type text NOT NULL CHECK (ref_type IN ('SALES_ORDER', 'SHIPMENT', 'GOODS_RECEIPT', 'DAMAGE_RECORD', 'SALES_RETURN')),
  sales_order_item_id uuid REFERENCES sales_order_items(id),
  ref_id uuid NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (balance_bucket <> 'RESERVED' OR sales_order_item_id IS NOT NULL),
  CHECK (CASE movement_type
    WHEN 'STOCK_IN' THEN balance_bucket = 'ON_HAND' AND qty_delta > 0 AND ref_type = 'GOODS_RECEIPT'
    WHEN 'RESERVE' THEN balance_bucket = 'RESERVED' AND qty_delta > 0 AND ref_type = 'SALES_ORDER'
    WHEN 'RELEASE' THEN balance_bucket = 'RESERVED' AND qty_delta < 0 AND ref_type IN ('SALES_ORDER', 'DAMAGE_RECORD')
    WHEN 'SHIP_OUT' THEN balance_bucket IN ('ON_HAND', 'RESERVED') AND qty_delta < 0 AND ref_type = 'SHIPMENT'
    WHEN 'QUARANTINE' THEN balance_bucket = 'QUARANTINE' AND ref_type = 'DAMAGE_RECORD'
    WHEN 'WRITE_OFF' THEN qty_delta < 0 AND ((balance_bucket IN ('ON_HAND', 'QUARANTINE') AND ref_type = 'DAMAGE_RECORD') OR (balance_bucket = 'RETURNED_DAMAGED' AND ref_type = 'SALES_RETURN'))
    WHEN 'RETURN_RESTOCK' THEN balance_bucket = 'ON_HAND' AND qty_delta > 0 AND ref_type = 'SALES_RETURN'
    WHEN 'RETURN_DAMAGED' THEN balance_bucket = 'RETURNED_DAMAGED' AND qty_delta > 0 AND ref_type = 'SALES_RETURN'
    ELSE false END)
);
CREATE INDEX stock_movements_product_time_idx ON stock_movements (product_id, created_at DESC);
CREATE INDEX stock_movements_reference_idx ON stock_movements (ref_type, ref_id);
