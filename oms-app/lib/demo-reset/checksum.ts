import { createHash } from 'node:crypto';

export const CANONICAL_SEQUENCE_ORDER = [
  'sales_order_code_seq',
  'invoice_code_seq',
  'shipment_code_seq',
  'purchase_order_code_seq',
  'goods_receipt_code_seq',
  'damage_record_code_seq',
  'sales_return_code_seq',
] as const;

export type CanonicalSnapshotInput = {
  version: string;
  schemaVersion: string;
  tableOrder: readonly string[];
  columns: Record<string, readonly string[]>;
  tables: Record<string, Array<Record<string, unknown>>>;
  demoSeedVersions: Array<Record<string, unknown>>;
  sequences: Record<string, { last_value: number; is_called: boolean; next_val: number }>;
};

function normalizeScalar(val: unknown): unknown {
  if (val === null || val === undefined) return null;
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'bigint') return val.toString();
  return val;
}

export function computeSnapshotChecksum(payload: CanonicalSnapshotInput): string {
  const orderedTables = payload.tableOrder.map(tbl => {
    const cols = payload.columns[tbl] ?? [];
    const rows = (payload.tables[tbl] ?? []).map(row => cols.map(c => normalizeScalar(row[c])));
    return [tbl, [...cols], rows];
  });

  const seedCols = payload.columns.demo_seed_versions ?? ['version', 'applied_at', 'scenario_seed'];
  const orderedSeeds = (payload.demoSeedVersions ?? []).map(row =>
    seedCols.map(c => normalizeScalar(row[c])),
  );

  const orderedSeqs = CANONICAL_SEQUENCE_ORDER.map(seq => {
    const s = payload.sequences[seq];
    return [seq, s ? [Number(s.last_value), Boolean(s.is_called), Number(s.next_val)] : null];
  });

  const canonical = JSON.stringify([
    payload.version,
    payload.schemaVersion,
    orderedTables,
    [...seedCols],
    orderedSeeds,
    orderedSeqs,
  ]);
  return createHash('sha256').update(canonical).digest('hex');
}
