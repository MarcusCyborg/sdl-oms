-- A populated M4 database may already have numeric PO and receipt codes.
-- Run with the web server stopped, as with the other local schema migrations.
DO $$
DECLARE
  doc record;
  highest numeric;
  last_used bigint;
  was_called boolean;
BEGIN
  FOR doc IN SELECT * FROM (VALUES
    ('purchase_order_code_seq', 'purchase_orders', 'po_code', '^PO-([0-9]+)$'),
    ('goods_receipt_code_seq', 'goods_receipts', 'receipt_code', '^GR-([0-9]+)$')
  ) AS codes(seq, tab, col, pattern)
  LOOP
    EXECUTE format(
      'SELECT max(suffix) FROM (SELECT substring(%I FROM $1)::numeric AS suffix FROM %I) codes
       WHERE suffix <= 9223372036854775807', doc.col, doc.tab
    ) INTO highest USING doc.pattern;
    EXECUTE format('SELECT last_value, is_called FROM %I', doc.seq) INTO last_used, was_called;
    IF highest IS NOT NULL AND highest >= last_used::numeric + was_called::integer THEN
      EXECUTE format('ALTER SEQUENCE %I RESTART WITH %s', doc.seq, highest + 1);
    END IF;
  END LOOP;
END $$;
