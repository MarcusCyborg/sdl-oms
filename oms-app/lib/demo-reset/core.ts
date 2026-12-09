import type { Pool, PoolClient } from 'pg';
import { DEMO_RESET_LOCK_KEY, DEMO_RESET_LOCK_NS, OmsBusinessError } from '../oms-common.ts';
import { resolveReportPeriod } from '../reporting/period.ts';
import { computeSnapshotChecksum } from './checksum.ts';
import { getDemoResetConfig, getMissingEnvConditions } from './config.ts';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const OMS_TABLES_FORWARD = [
  'users',
  'customers',
  'suppliers',
  'products',
  'product_units',
  'sales_orders',
  'sales_order_items',
  'purchase_orders',
  'purchase_order_items',
  'goods_receipts',
  'goods_receipt_items',
  'invoices',
  'shipments',
  'shipment_items',
  'damage_records',
  'sales_returns',
  'sales_return_items',
  'inventory_balances',
  'stock_movements',
] as const;

export const OMS_TABLES_REVERSE = [...OMS_TABLES_FORWARD].reverse();

export const OMS_SEQUENCES = [
  'sales_order_code_seq',
  'invoice_code_seq',
  'shipment_code_seq',
  'purchase_order_code_seq',
  'goods_receipt_code_seq',
  'damage_record_code_seq',
  'sales_return_code_seq',
] as const;

const EXPECTED_SKUS = [
  'LNS217',
  'LNS233',
  'LNS246',
  'LNS247',
  'LNS259',
  'LNS260',
  'LNS264',
  'LNS269',
  'LNS274',
  'LNS_F2003',
  'LNS_F2014',
  'LNS_F2015',
].sort();

export type ManagerResetActor = {
  id: string;
  email: string;
};

type SnapshotPayload = {
  version: string;
  schemaVersion: string;
  seed: number;
  refDate: string;
  demoPeriod: { from: string; to: string; grain: string };
  tableOrder: string[];
  columns: Record<string, string[]>;
  rowCounts: Record<string, number>;
  pendingPoManifest: Array<{ id: string; po_code: string }>;
  sequences: Record<string, { last_value: number; is_called: boolean; next_val: number }>;
  demoSeedVersions: Array<Record<string, unknown>>;
  tables: Record<string, Array<Record<string, unknown>>>;
};

export type ResetAuditRow = {
  id: string;
  request_id: string;
  actor_user_id: string;
  actor_email: string | null;
  target_project_ref: string;
  snapshot_version: string;
  snapshot_checksum: string;
  status: 'IN_PROGRESS' | 'SUCCEEDED' | 'FAILED' | 'REJECTED';
  epoch_before: number | null;
  epoch_after: number | null;
  duration_ms: number | null;
  verification_summary: Record<string, unknown> | null;
  error_code: string | null;
  error_message: string | null;
  started_at: Date;
  finished_at: Date | null;
};

export type DemoToolsOverview = {
  readyToReset: boolean;
  blockingReasons: string[];
  datasetEpoch: number | null;
  lastResetAt: Date | null;
  marker: {
    projectRef: string;
    environmentKind: string;
    datasetVersion: string;
    demoPeriodFrom: string;
    demoPeriodTo: string;
    resetEnabledDb: boolean;
    checksumPrefix: string;
  } | null;
  recentAudits: ResetAuditRow[];
};

export type ExecuteResetResponse = {
  ok: boolean;
  status: 'IN_PROGRESS' | 'SUCCEEDED' | 'FAILED' | 'REJECTED';
  requestId: string;
  replayed?: boolean;
  epochBefore?: number | null;
  epochAfter?: number | null;
  durationMs?: number | null;
  verificationSummary?: Record<string, unknown> | null;
  errorCode?: string | null;
  message: string;
};

export function isMissingRelation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    ((error as { code?: string }).code === '42P01' || (error as { code?: string }).code === '3F000')
  );
}

export async function getDemoToolsOverviewWithPool(readPool: Pool): Promise<DemoToolsOverview> {
  const config = getDemoResetConfig();
  const blockingReasons = getMissingEnvConditions(config);

  let datasetEpoch: number | null = null;
  let lastResetAt: Date | null = null;
  let marker: DemoToolsOverview['marker'] = null;
  let recentAudits: ResetAuditRow[] = [];

  try {
    const { rows: [stateRow] } = await readPool.query<{
      dataset_epoch: string;
      last_reset_at: Date | null;
    }>('SELECT dataset_epoch::text, last_reset_at FROM demo_admin.dataset_state WHERE id = 1');
    if (stateRow) {
      datasetEpoch = Number(stateRow.dataset_epoch);
      lastResetAt = stateRow.last_reset_at;
    }

    const { rows: [markerRow] } = await readPool.query<{
      marker_key: string;
      project_ref: string;
      environment_kind: string;
      dataset_version: string;
      dataset_checksum: string;
      demo_period_from: string;
      demo_period_to: string;
      reset_enabled_db: boolean;
    }>(
      `SELECT marker_key, project_ref, environment_kind, dataset_version, dataset_checksum,
              to_char(demo_period_from, 'YYYY-MM-DD') AS demo_period_from,
              to_char(demo_period_to, 'YYYY-MM-DD') AS demo_period_to,
              reset_enabled_db
       FROM demo_admin.target_marker
       WHERE id = 1`,
    );

    if (markerRow) {
      marker = {
        projectRef: markerRow.project_ref,
        environmentKind: markerRow.environment_kind,
        datasetVersion: markerRow.dataset_version,
        demoPeriodFrom: markerRow.demo_period_from,
        demoPeriodTo: markerRow.demo_period_to,
        resetEnabledDb: markerRow.reset_enabled_db,
        checksumPrefix: markerRow.dataset_checksum.slice(0, 12),
      };

      if (!markerRow.reset_enabled_db) {
        blockingReasons.push('DB đích chưa bật cờ reset_enabled_db trong demo_admin.target_marker');
      }
      if (config.allowedProjectRef && markerRow.project_ref !== config.allowedProjectRef) {
        blockingReasons.push('Project ref trong DB không khớp DEMO_RESET_ALLOWED_PROJECT_REF');
      }
      if (config.targetMarker && markerRow.marker_key !== config.targetMarker) {
        blockingReasons.push('Target marker trong DB không khớp DEMO_RESET_TARGET_MARKER');
      }
      if (config.snapshotVersion && markerRow.dataset_version !== config.snapshotVersion) {
        blockingReasons.push('Version bộ mẫu trong DB không khớp DEMO_RESET_SNAPSHOT_VERSION');
      }
      if (config.expectedChecksum && markerRow.dataset_checksum !== config.expectedChecksum) {
        blockingReasons.push('Checksum bộ mẫu trong DB không khớp DEMO_RESET_EXPECTED_CHECKSUM');
      }
    } else {
      blockingReasons.push('Chưa nạp demo_admin.target_marker trên DB đích');
    }

    const { rows: audits } = await readPool.query<ResetAuditRow>(
      `SELECT id, request_id, actor_user_id, actor_email, target_project_ref,
              snapshot_version, snapshot_checksum, status,
              epoch_before::int AS epoch_before, epoch_after::int AS epoch_after,
              duration_ms, verification_summary, error_code, error_message,
              started_at, finished_at
       FROM demo_admin.reset_audit_log
       ORDER BY started_at DESC
       LIMIT 10`,
    );
    recentAudits = audits;
  } catch (error) {
    if (isMissingRelation(error)) {
      blockingReasons.push('Chưa áp dụng migration 006_demo_admin_and_reset.sql trên DB');
    } else {
      blockingReasons.push('Không đọc được trạng thái demo_admin từ DB');
    }
  }

  return {
    readyToReset: blockingReasons.length === 0,
    blockingReasons,
    datasetEpoch,
    lastResetAt,
    marker,
    recentAudits,
  };
}

export async function getResetAuditByRequestIdWithPool(
  pool: Pool,
  requestId: string,
): Promise<ResetAuditRow | null> {
  if (!UUID_PATTERN.test(requestId)) {
    throw new OmsBusinessError('INVALID_INPUT', 'requestId không hợp lệ.');
  }
  const { rows: [row] } = await pool.query<ResetAuditRow>(
    `SELECT id, request_id, actor_user_id, actor_email, target_project_ref,
            snapshot_version, snapshot_checksum, status,
            epoch_before::int AS epoch_before, epoch_after::int AS epoch_after,
            duration_ms, verification_summary, error_code, error_message,
            started_at, finished_at
     FROM demo_admin.reset_audit_log
     WHERE request_id = $1`,
    [requestId],
  );
  return row ?? null;
}

async function insertBatchRows(
  client: PoolClient,
  table: string,
  cols: string[],
  rows: Array<Record<string, unknown>>,
) {
  if (rows.length === 0) return;
  const colSql = cols.map(c => `"${c}"`).join(', ');
  const chunkSize = Math.max(1, Math.min(100, Math.floor(60000 / Math.max(1, cols.length))));
  for (let offset = 0; offset < rows.length; offset += chunkSize) {
    const chunk = rows.slice(offset, offset + chunkSize);
    const values: unknown[] = [];
    const tuples: string[] = [];
    for (const row of chunk) {
      const placeholders: string[] = [];
      for (const col of cols) {
        values.push(row[col] ?? null);
        placeholders.push(`$${values.length}`);
      }
      tuples.push(`(${placeholders.join(', ')})`);
    }
    await client.query(`INSERT INTO public."${table}" (${colSql}) VALUES ${tuples.join(', ')}`, values);
  }
}

async function verifyRestoredDatabaseInTx(
  client: PoolClient,
  snapshot: SnapshotPayload,
): Promise<Record<string, unknown>> {
  for (const tbl of OMS_TABLES_FORWARD) {
    const { rows: [{ cnt }] } = await client.query<{ cnt: number }>(`SELECT count(*)::int AS cnt FROM public."${tbl}"`);
    if (cnt !== snapshot.rowCounts[tbl]) {
      throw new OmsBusinessError(
        'VERIFICATION_FAILED',
        `Số dòng bảng ${tbl} sau khôi phục (${cnt}) không khớp mẫu (${snapshot.rowCounts[tbl]}).`,
      );
    }
  }

  const { rows: skuRows } = await client.query<{ sku: string }>('SELECT sku FROM public.products ORDER BY sku COLLATE "C"');
  const actualSkus = skuRows.map(r => r.sku).sort();
  if (
    actualSkus.length !== EXPECTED_SKUS.length ||
    actualSkus.some((sku, idx) => sku !== EXPECTED_SKUS[idx])
  ) {
    throw new OmsBusinessError('VERIFICATION_FAILED', 'Danh mục SKU sau khôi phục không khớp đúng 12 SKU mẫu.');
  }

  const { rows: pendingPos } = await client.query<{ id: string; po_code: string }>(
    `SELECT id, po_code
     FROM public.purchase_orders
     WHERE status = 'PENDING_APPROVAL' AND approved_by IS NULL AND sent_at IS NULL
     ORDER BY created_at ASC, po_code ASC`,
  );
  if (
    pendingPos.length !== snapshot.pendingPoManifest.length ||
    pendingPos.some(
      (po, idx) =>
        po.id !== snapshot.pendingPoManifest[idx]?.id || po.po_code !== snapshot.pendingPoManifest[idx]?.po_code,
    )
  ) {
    throw new OmsBusinessError('VERIFICATION_FAILED', 'Danh sách PO chờ duyệt sau khôi phục không khớp bộ mẫu gốc.');
  }

  const { rows: ledgerDiffs } = await client.query<{ sku: string }>(
    `SELECT p.sku
     FROM public.products p
     LEFT JOIN public.inventory_balances b ON b.product_id = p.id
     LEFT JOIN public.stock_movements m ON m.product_id = p.id
     GROUP BY p.id, p.sku, b.on_hand_qty, b.reserved_qty, b.quarantine_qty, b.returned_damaged_qty
     HAVING b.on_hand_qty IS NULL
       OR b.on_hand_qty < 0 OR b.reserved_qty < 0 OR b.quarantine_qty < 0 OR b.returned_damaged_qty < 0
       OR b.reserved_qty + b.quarantine_qty > b.on_hand_qty
       OR b.on_hand_qty <> COALESCE(SUM(m.qty_delta) FILTER (WHERE m.balance_bucket = 'ON_HAND'), 0)::int
       OR b.reserved_qty <> COALESCE(SUM(m.qty_delta) FILTER (WHERE m.balance_bucket = 'RESERVED'), 0)::int
       OR b.quarantine_qty <> COALESCE(SUM(m.qty_delta) FILTER (WHERE m.balance_bucket = 'QUARANTINE'), 0)::int
       OR b.returned_damaged_qty <> COALESCE(SUM(m.qty_delta) FILTER (WHERE m.balance_bucket = 'RETURNED_DAMAGED'), 0)::int`,
  );
  if (ledgerDiffs.length > 0) {
    throw new OmsBusinessError(
      'VERIFICATION_FAILED',
      `Phát hiện chênh lệch sổ kho sau khôi phục ở SKU: ${ledgerDiffs.map(r => r.sku).join(', ')}.`,
    );
  }

  const { rows: [orphanRow] } = await client.query<{ cnt: number }>(
    `SELECT count(*)::int AS cnt
     FROM public.stock_movements m
     WHERE (m.ref_type = 'GOODS_RECEIPT' AND NOT EXISTS (SELECT 1 FROM public.goods_receipts gr WHERE gr.id = m.ref_id))
        OR (m.ref_type = 'SALES_ORDER' AND NOT EXISTS (SELECT 1 FROM public.sales_orders so WHERE so.id = m.ref_id))
        OR (m.ref_type = 'SHIPMENT' AND NOT EXISTS (SELECT 1 FROM public.shipments shp WHERE shp.id = m.ref_id))
        OR (m.ref_type = 'DAMAGE_RECORD' AND NOT EXISTS (SELECT 1 FROM public.damage_records dmg WHERE dmg.id = m.ref_id))
        OR (m.ref_type = 'SALES_RETURN' AND NOT EXISTS (SELECT 1 FROM public.sales_returns sr WHERE sr.id = m.ref_id))`,
  );
  if (orphanRow.cnt > 0) {
    throw new OmsBusinessError('VERIFICATION_FAILED', 'Có dòng nhật ký kho trỏ sai chứng từ sau khôi phục.');
  }

  const seqChecks = [
    ['sales_order_code_seq', 'sales_orders', 'order_code', '^SO-([0-9]+)$'],
    ['invoice_code_seq', 'invoices', 'invoice_code', '^INV-([0-9]+)$'],
    ['shipment_code_seq', 'shipments', 'shipment_code', '^SHP-([0-9]+)$'],
    ['purchase_order_code_seq', 'purchase_orders', 'po_code', '^PO-([0-9]+)$'],
    ['goods_receipt_code_seq', 'goods_receipts', 'receipt_code', '^GR-([0-9]+)$'],
    ['damage_record_code_seq', 'damage_records', 'damage_code', '^DMG-([0-9]+)$'],
    ['sales_return_code_seq', 'sales_returns', 'return_code', '^RET-([0-9]+)$'],
  ] as const;
  for (const [seq, tab, col, pattern] of seqChecks) {
    const { rows: [seqRow] } = await client.query<{ last_value: string; is_called: boolean }>(
      `SELECT last_value::text AS last_value, is_called FROM public."${seq}"`,
    );
    const { rows: [maxRow] } = await client.query<{ highest: string | null }>(
      `SELECT max(substring("${col}" FROM $1)::bigint)::text AS highest FROM public."${tab}"`,
      [pattern],
    );
    const nextNum = Number(seqRow.last_value) + (seqRow.is_called ? 1 : 0);
    const maxNum = maxRow.highest ? Number(maxRow.highest) : 0;
    if (nextNum <= maxNum) {
      throw new OmsBusinessError(
        'VERIFICATION_FAILED',
        `Sequence ${seq} (kế tiếp ${nextNum}) có nguy cơ trùng mã hiện có (${maxNum}).`,
      );
    }
  }

  const periodRes = resolveReportPeriod(
    { preset: 'custom', from: snapshot.demoPeriod.from, to: snapshot.demoPeriod.to },
    new Date('2026-12-09T12:00:00+07:00'),
  );
  if (!periodRes.ok) throw new OmsBusinessError('VERIFICATION_FAILED', periodRes.error);

  const { rows: [soStats] } = await client.query<{ total: number; wholesale: number; ecommerce: number }>(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE channel = 'WHOLESALE')::int AS wholesale,
            count(*) FILTER (WHERE channel = 'ECOMMERCE')::int AS ecommerce
     FROM public.sales_orders
     WHERE created_at >= $1 AND created_at < $2`,
    [periodRes.period.startInclusive, periodRes.period.endExclusive],
  );
  if (soStats.total !== 38 || soStats.wholesale !== 20 || soStats.ecommerce !== 18) {
    throw new OmsBusinessError(
      'VERIFICATION_FAILED',
      `Số đơn kỳ mẫu sau khôi phục (${soStats.total} = ${soStats.wholesale} + ${soStats.ecommerce}) không khớp 38 = 20 + 18.`,
    );
  }

  const { rows: [lns259] } = await client.query<{
    opening_h: number;
    stock_in: number;
    return_restock: number;
    ship_out: number;
    write_off: number;
    closing_h: number;
  }>(
    `SELECT
       COALESCE(SUM(m.qty_delta) FILTER (WHERE m.created_at < $1), 0)::int AS opening_h,
       COALESCE(SUM(m.qty_delta) FILTER (WHERE m.created_at >= $1 AND m.created_at < $2 AND m.movement_type = 'STOCK_IN'), 0)::int AS stock_in,
       COALESCE(SUM(m.qty_delta) FILTER (WHERE m.created_at >= $1 AND m.created_at < $2 AND m.movement_type = 'RETURN_RESTOCK'), 0)::int AS return_restock,
       COALESCE(SUM(-m.qty_delta) FILTER (WHERE m.created_at >= $1 AND m.created_at < $2 AND m.movement_type = 'SHIP_OUT'), 0)::int AS ship_out,
       COALESCE(SUM(-m.qty_delta) FILTER (WHERE m.created_at >= $1 AND m.created_at < $2 AND m.movement_type = 'WRITE_OFF'), 0)::int AS write_off,
       COALESCE(SUM(m.qty_delta) FILTER (WHERE m.created_at < $2), 0)::int AS closing_h
     FROM public.products p
     LEFT JOIN public.stock_movements m ON m.product_id = p.id AND m.balance_bucket = 'ON_HAND'
     WHERE p.sku = 'LNS259'
     GROUP BY p.id`,
    [periodRes.period.startInclusive, periodRes.period.endExclusive],
  );
  if (
    !lns259 ||
    lns259.opening_h !== 24 ||
    lns259.stock_in !== 108 ||
    lns259.return_restock !== 2 ||
    lns259.ship_out !== 59 ||
    lns259.write_off !== 2 ||
    lns259.closing_h !== 73
  ) {
    throw new OmsBusinessError(
      'VERIFICATION_FAILED',
      `Đối soát LNS259 sau khôi phục không khớp 24 + 108 + 2 - 59 - 2 = 73 (thực tế: ${JSON.stringify(lns259)}).`,
    );
  }

  return {
    skuCount: actualSkus.length,
    salesOrders: soStats,
    lns259,
    pendingPos: pendingPos.map(p => p.po_code),
  };
}

export async function executeDemoResetWithPool(
  pool: Pool,
  options: {
    requestId: string;
    actor: ManagerResetActor;
    faultPoint?: 'after_sequences' | null;
  },
): Promise<ExecuteResetResponse> {
  const { requestId, actor, faultPoint = null } = options;
  if (!UUID_PATTERN.test(requestId)) {
    return {
      ok: false,
      status: 'REJECTED',
      requestId,
      errorCode: 'INVALID_REQUEST_ID',
      message: 'Mã yêu cầu khôi phục (requestId) không hợp lệ.',
    };
  }

  const config = getDemoResetConfig();
  const missingReasons = getMissingEnvConditions(config);
  if (missingReasons.length > 0) {
    return {
      ok: false,
      status: 'REJECTED',
      requestId,
      errorCode: 'RESET_DISABLED',
      message: `Tính năng khôi phục demo đang tắt hoặc thiếu cấu hình: ${missingReasons[0]}.`,
    };
  }

  const startedAtMs = Date.now();

  const auditClient = await pool.connect();
  try {
    const { rowCount: inserted } = await auditClient.query(
      `INSERT INTO demo_admin.reset_audit_log
         (request_id, actor_user_id, actor_email, target_project_ref, snapshot_version, snapshot_checksum, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'IN_PROGRESS')
       ON CONFLICT (request_id) DO NOTHING`,
      [
        requestId,
        actor.id,
        actor.email || null,
        config.allowedProjectRef,
        config.snapshotVersion,
        config.expectedChecksum,
      ],
    );
    if (!inserted) {
      const { rows: [existing] } = await auditClient.query<ResetAuditRow>(
        `SELECT id, request_id, actor_user_id, actor_email, target_project_ref,
                snapshot_version, snapshot_checksum, status,
                epoch_before::int AS epoch_before, epoch_after::int AS epoch_after,
                duration_ms, verification_summary, error_code, error_message,
                started_at, finished_at
         FROM demo_admin.reset_audit_log
         WHERE request_id = $1`,
        [requestId],
      );
      if (existing) {
        return {
          ok: existing.status === 'SUCCEEDED',
          status: existing.status,
          requestId,
          replayed: true,
          epochBefore: existing.epoch_before,
          epochAfter: existing.epoch_after,
          durationMs: existing.duration_ms,
          verificationSummary: existing.verification_summary,
          errorCode: existing.error_code,
          message:
            existing.status === 'SUCCEEDED'
              ? 'Yêu cầu khôi phục này đã hoàn tất trước đó (không chạy trùng).'
              : existing.status === 'IN_PROGRESS'
                ? 'Yêu cầu khôi phục này đang được xử lý.'
                : existing.error_message || 'Yêu cầu khôi phục trước đó đã bị từ chối hoặc thất bại.',
        };
      }
    }
  } finally {
    auditClient.release();
  }

  let epochBefore: number | null = null;
  let epochAfter: number | null = null;
  let verificationSummary: Record<string, unknown> | null = null;
  let finalStatus: 'SUCCEEDED' | 'FAILED' | 'REJECTED' = 'FAILED';
  let errorCode: string | null = null;
  let errorMessage = 'Không thể khôi phục bộ mẫu demo.';

  const txClient = await pool.connect();
  let inTx = false;
  try {
    await txClient.query('BEGIN');
    inTx = true;
    await txClient.query("SET LOCAL lock_timeout = '10s'");
    await txClient.query("SET LOCAL statement_timeout = '30s'");
    await txClient.query('SELECT pg_advisory_xact_lock($1, $2)', [DEMO_RESET_LOCK_NS, DEMO_RESET_LOCK_KEY]);

    const { rows: [stateRow] } = await txClient.query<{ dataset_epoch: string }>(
      'SELECT dataset_epoch::text FROM demo_admin.dataset_state WHERE id = 1 FOR UPDATE',
    );
    if (!stateRow) {
      finalStatus = 'REJECTED';
      throw new OmsBusinessError('MISSING_STATE', 'Thiếu bản ghi demo_admin.dataset_state.');
    }
    epochBefore = Number(stateRow.dataset_epoch);

    const { rows: [marker] } = await txClient.query<{
      marker_key: string;
      project_ref: string;
      dataset_version: string;
      dataset_checksum: string;
      reset_enabled_db: boolean;
    }>(
      `SELECT marker_key, project_ref, dataset_version, dataset_checksum, reset_enabled_db
       FROM demo_admin.target_marker
       WHERE id = 1`,
    );
    if (!marker) {
      finalStatus = 'REJECTED';
      throw new OmsBusinessError('MISSING_TARGET_MARKER', 'Thiếu demo_admin.target_marker trên DB đích.');
    }
    if (!marker.reset_enabled_db) {
      finalStatus = 'REJECTED';
      throw new OmsBusinessError('DB_RESET_DISABLED', 'DB đích đang khóa khôi phục (reset_enabled_db = false).');
    }
    if (marker.project_ref !== config.allowedProjectRef) {
      finalStatus = 'REJECTED';
      throw new OmsBusinessError('TARGET_REF_MISMATCH', 'Project ref của DB đích không khớp cấu hình cho phép.');
    }
    if (marker.marker_key !== config.targetMarker) {
      finalStatus = 'REJECTED';
      throw new OmsBusinessError('TARGET_MARKER_MISMATCH', 'Target marker của DB đích không khớp cấu hình cho phép.');
    }
    if (marker.dataset_version !== config.snapshotVersion) {
      finalStatus = 'REJECTED';
      throw new OmsBusinessError('VERSION_MISMATCH', 'Phiên bản bộ mẫu trên DB đích không khớp.');
    }
    if (marker.dataset_checksum !== config.expectedChecksum) {
      finalStatus = 'REJECTED';
      throw new OmsBusinessError('CHECKSUM_MISMATCH', 'Checksum marker trên DB đích không khớp.');
    }

    const { rowCount: has006 } = await txClient.query(
      "SELECT 1 FROM public.schema_migrations WHERE version = '006'",
    );
    if (has006 !== 1) {
      finalStatus = 'REJECTED';
      throw new OmsBusinessError('SCHEMA_VERSION_MISMATCH', 'Thiếu migration 006 trên DB đích.');
    }

    const { rows: [snapRow] } = await txClient.query<{
      checksum: string;
      payload: SnapshotPayload;
    }>(
      'SELECT checksum, payload FROM demo_admin.baseline_snapshots WHERE version = $1',
      [config.snapshotVersion],
    );
    if (!snapRow) {
      finalStatus = 'REJECTED';
      throw new OmsBusinessError('MISSING_SNAPSHOT', 'Không tìm thấy snapshot mẫu gốc trong demo_admin.baseline_snapshots.');
    }
    const recomputedChecksum = computeSnapshotChecksum(snapRow.payload);
    if (snapRow.checksum !== config.expectedChecksum || recomputedChecksum !== config.expectedChecksum) {
      finalStatus = 'REJECTED';
      throw new OmsBusinessError('SNAPSHOT_CHECKSUM_MISMATCH', 'Checksum nội dung snapshot gốc không hợp lệ.');
    }

    const snapshot = snapRow.payload;

    for (const tbl of OMS_TABLES_REVERSE) {
      await txClient.query(`DELETE FROM public."${tbl}"`);
    }
    await txClient.query('DELETE FROM public.demo_seed_versions');

    for (const tbl of OMS_TABLES_FORWARD) {
      const cols = snapshot.columns[tbl];
      const rows = snapshot.tables[tbl] ?? [];
      await insertBatchRows(txClient, tbl, cols, rows);
    }
    await insertBatchRows(
      txClient,
      'demo_seed_versions',
      snapshot.columns.demo_seed_versions,
      snapshot.demoSeedVersions,
    );

    const seqTargets = Object.fromEntries(
      OMS_SEQUENCES.map(seq => [seq, snapshot.sequences[seq]?.next_val ?? 1]),
    );
    await txClient.query('SELECT demo_admin.restart_oms_sequences($1::jsonb)', [JSON.stringify(seqTargets)]);

    if (faultPoint === 'after_sequences' && process.env.OMS_RESET_ALLOW_TEST_FAULT === '1') {
      throw new OmsBusinessError(
        'SIMULATED_FAULT',
        'Lỗi giả lập sau bước restart sequence để kiểm chứng rollback nguyên tử.',
      );
    }

    verificationSummary = await verifyRestoredDatabaseInTx(txClient, snapshot);

    const { rows: [updatedState] } = await txClient.query<{ dataset_epoch: string }>(
      `UPDATE demo_admin.dataset_state
       SET dataset_epoch = dataset_epoch + 1,
           last_reset_at = now(),
           last_reset_id = $1
       WHERE id = 1
       RETURNING dataset_epoch::text`,
      [requestId],
    );
    epochAfter = Number(updatedState.dataset_epoch);

    await txClient.query('COMMIT');
    inTx = false;
    finalStatus = 'SUCCEEDED';
    errorMessage = 'Đã khôi phục bộ mẫu 12 tuần (38 đơn bán, LNS259 = 73 gói, 2 PO chờ duyệt).';
  } catch (error) {
    if (inTx) {
      await txClient.query('ROLLBACK').catch(() => {});
    }
    if (error instanceof OmsBusinessError) {
      errorCode = error.code;
      errorMessage = error.message;
    } else {
      console.error('Demo reset failed:', error);
      errorCode = 'RESET_TX_FAILED';
      errorMessage = 'Khôi phục dữ liệu gặp sự cố và đã hoàn tác toàn bộ thay đổi.';
    }
  } finally {
    txClient.release();
  }

  const durationMs = Date.now() - startedAtMs;
  const finishClient = await pool.connect();
  try {
    await finishClient.query(
      `UPDATE demo_admin.reset_audit_log
       SET status = $2,
           epoch_before = $3,
           epoch_after = $4,
           duration_ms = $5,
           verification_summary = $6::jsonb,
           error_code = $7,
           error_message = $8,
           finished_at = now()
       WHERE request_id = $1`,
      [
        requestId,
        finalStatus,
        epochBefore,
        epochAfter,
        durationMs,
        verificationSummary ? JSON.stringify(verificationSummary) : null,
        errorCode,
        finalStatus === 'SUCCEEDED' ? null : errorMessage,
      ],
    );
  } finally {
    finishClient.release();
  }

  return {
    ok: finalStatus === 'SUCCEEDED',
    status: finalStatus,
    requestId,
    epochBefore,
    epochAfter,
    durationMs,
    verificationSummary,
    errorCode,
    message: errorMessage,
  };
}
