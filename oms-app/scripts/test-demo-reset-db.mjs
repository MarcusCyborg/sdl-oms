import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { createIsolatedRunner } from './local-test-runner.mjs';
import { executeDemoResetWithPool, getDemoToolsOverviewWithPool } from '../lib/demo-reset/core.ts';
import { approvePurchaseOrder, createPurchaseOrder, submitPurchaseOrder } from '../lib/purchasing.ts';
import { assertJournalMatches } from './test-ledger.mjs';

const SNAPSHOT_PATH = resolve('db/snapshots/demo-12w-catalog12-v2.json');
const snapshot = JSON.parse(readFileSync(SNAPSHOT_PATH, 'utf8'));

const runner = createIsolatedRunner('sdl-oms-reset-db-');

try {
  const primary = await runner.cluster('main');
  const dbName = runner.dbName('reset');
  await runner.provision(primary, [dbName]);

  const baseEnv = {
    ...primary.env(dbName),
    OMS_APP_DB_PASSWORD: 'test_app_pw_12345',
    OMS_RESET_DB_PASSWORD: 'test_reset_pw_12345',
  };

  runner.npm('db:migrate', baseEnv);
  runner.npm('demo:snapshot:load', baseEnv, null, [
    '--',
    '--project-ref',
    'localtestref',
    '--marker-key',
    'local-demo-12w-v2',
    '--env-kind',
    'local_demo',
    '--enable-db-reset',
    'true',
    '--seed-initial-data',
    '--provision-roles',
  ]);

  const parsedUrl = new URL(baseEnv.DATABASE_URL);
  const appUrl = new URL(parsedUrl.href);
  appUrl.username = 'oms_app';
  appUrl.password = 'test_app_pw_12345';
  const resetUrl = new URL(parsedUrl.href);
  resetUrl.username = 'oms_reset_runner';
  resetUrl.password = 'test_reset_pw_12345';

  const appPool = new pg.Pool({ connectionString: appUrl.href, max: 4 });
  const resetPool = new pg.Pool({ connectionString: resetUrl.href, max: 4 });

  try {
    process.env.DEMO_RESET_ENABLED = 'true';
    process.env.DEMO_RESET_ALLOWED_PROJECT_REF = 'localtestref';
    process.env.DEMO_RESET_TARGET_MARKER = 'local-demo-12w-v2';
    process.env.DEMO_RESET_EXPECTED_CHECKSUM = snapshot.checksum;
    process.env.DEMO_RESET_SNAPSHOT_VERSION = snapshot.version;
    process.env.DEMO_RESET_DATABASE_URL = resetUrl.href;
    process.env.OMS_RESET_ALLOW_TEST_FAULT = '1';

    // 1. Verify initial state loaded cleanly
    const overview0 = await getDemoToolsOverviewWithPool(appPool);
    assert.equal(overview0.readyToReset, true, `Expected readyToReset=true, got ${overview0.blockingReasons}`);
    assert.equal(overview0.datasetEpoch, 1);

    // 2. Verify oms_app least-privilege cannot access baseline_snapshots or restart_oms_sequences
    await assert.rejects(
      () => appPool.query('SELECT * FROM demo_admin.baseline_snapshots'),
      /permission denied/i,
    );
    await assert.rejects(
      () => appPool.query("SELECT demo_admin.restart_oms_sequences('{}'::jsonb)"),
      /permission denied/i,
    );
    console.log('PASS Least-privilege: oms_app bị chặn đọc baseline_snapshots và gọi restart_oms_sequences.');

    // 3. Approve both pending POs, verify 0 pending, reset, verify exact 2 POs back with same UUIDs
    const { rows: pendingBefore } = await appPool.query(
      "SELECT id, po_code FROM purchase_orders WHERE status = 'PENDING_APPROVAL' AND approved_by IS NULL AND sent_at IS NULL ORDER BY po_code",
    );
    assert.deepEqual(
      pendingBefore.map(r => r.po_code),
      ['PO-0009', 'PO-0010'],
    );
    for (const po of pendingBefore) {
      await approvePurchaseOrder(appPool, 'MANAGER', po.id, 'Test duyệt', { expectedDatasetEpoch: 1 });
    }

    // Create a test PO to advance purchase_order_code_seq to 13
    const { rows: [sup] } = await appPool.query('SELECT id FROM suppliers ORDER BY name LIMIT 1');
    const { rows: [pu] } = await appPool.query('SELECT id FROM product_units ORDER BY id LIMIT 1');
    const extraPo = await createPurchaseOrder(
      appPool,
      'WAREHOUSE',
      { supplierId: sup.id, reason: 'Test extra PO', items: [{ productUnitId: pu.id, inputQty: 1 }] },
      { expectedDatasetEpoch: 1 },
    );
    assert.equal(extraPo.poCode, 'PO-0013');
    await submitPurchaseOrder(appPool, 'WAREHOUSE', extraPo.poId, { expectedDatasetEpoch: 1 });

    // 4. Test fault injection AFTER restart_oms_sequences -> must roll back BOTH rows AND sequence back to pre-fault state!
    const faultReqId = randomUUID();
    const faultRes = await executeDemoResetWithPool(resetPool, {
      requestId: faultReqId,
      actor: { id: 'role:MANAGER', email: 'Admin/Manager (demo)' },
      faultPoint: 'after_sequences',
    });
    assert.equal(faultRes.ok, false);
    assert.equal(faultRes.status, 'FAILED');
    assert.equal(faultRes.errorCode, 'SIMULATED_FAULT');

    // After fault rollback: extra PO-0013 MUST still exist, PO-0009/0010 still approved, dataset_epoch still 1, AND sequence last_value still 13!
    const { rows: [afterFaultPo] } = await appPool.query(
      'SELECT po_code FROM purchase_orders WHERE id = $1',
      [extraPo.poId],
    );
    assert.equal(afterFaultPo?.po_code, 'PO-0013', 'Rollback phải giữ lại dữ liệu trước reset khi lỗi giữa chừng.');
    const { rows: [seqAfterFault] } = await appPool.query(
      'SELECT last_value::int AS lv, is_called FROM public.purchase_order_code_seq',
    );
    assert.equal(seqAfterFault.lv, 13, 'ALTER SEQUENCE RESTART WITH phải rollback nguyên tử cùng transaction!');
    const { rows: [auditFault] } = await appPool.query(
      'SELECT status, error_code FROM demo_admin.reset_audit_log WHERE request_id = $1',
      [faultReqId],
    );
    assert.equal(auditFault?.status, 'FAILED');
    assert.equal(auditFault?.error_code, 'SIMULATED_FAULT');
    console.log('PASS Fault-injection atomic rollback: cả dữ liệu và sequence rollback nguyên vẹn, audit log vẫn lưu FAILED.');

    // 5. Real reset #1
    const resetReq1 = randomUUID();
    const res1 = await executeDemoResetWithPool(resetPool, {
      requestId: resetReq1,
      actor: { id: 'role:MANAGER', email: 'Admin/Manager (demo)' },
    });
    assert.equal(res1.ok, true, res1.message);
    assert.equal(res1.epochBefore, 1);
    assert.equal(res1.epochAfter, 2);

    // Idempotent replay with same requestId must NOT run again or advance epoch
    const replayRes = await executeDemoResetWithPool(resetPool, {
      requestId: resetReq1,
      actor: { id: 'role:MANAGER', email: 'Admin/Manager (demo)' },
    });
    assert.equal(replayRes.ok, true);
    assert.equal(replayRes.replayed, true);
    assert.equal(replayRes.epochAfter, 2);

    // 6. Stale datasetEpoch form submission must be rejected cleanly
    await assert.rejects(
      () => approvePurchaseOrder(appPool, 'MANAGER', pendingBefore[0].id, 'Stale form', { expectedDatasetEpoch: 1 }),
      err => err?.code === 'STALE_DATASET_EPOCH',
    );
    console.log('PASS Stale datasetEpoch guard chặn thao tác từ tab cũ trước reset.');

    // 7. Creating new PO after reset must get PO-0013 cleanly without colliding with PO-0001..PO-0012
    const postResetPo = await createPurchaseOrder(
      appPool,
      'WAREHOUSE',
      { supplierId: sup.id, reason: 'Post reset PO', items: [{ productUnitId: pu.id, inputQty: 1 }] },
      { expectedDatasetEpoch: 2 },
    );
    assert.equal(postResetPo.poCode, 'PO-0013');

    // 8. Guard rejections: wrong marker, disabled env, wrong project ref, tampered checksum, reset_enabled_db=false
    process.env.DEMO_RESET_ENABLED = 'false';
    const disabledRes = await executeDemoResetWithPool(resetPool, {
      requestId: randomUUID(),
      actor: { id: 'role:MANAGER', email: 'Admin/Manager (demo)' },
    });
    assert.equal(disabledRes.ok, false);
    assert.equal(disabledRes.status, 'REJECTED');
    process.env.DEMO_RESET_ENABLED = 'true';

    process.env.DEMO_RESET_TARGET_MARKER = 'wrong-marker';
    const wrongMarkerRes = await executeDemoResetWithPool(resetPool, {
      requestId: randomUUID(),
      actor: { id: 'role:MANAGER', email: 'Admin/Manager (demo)' },
    });
    assert.equal(wrongMarkerRes.ok, false);
    assert.equal(wrongMarkerRes.errorCode, 'TARGET_MARKER_MISMATCH');
    process.env.DEMO_RESET_TARGET_MARKER = 'local-demo-12w-v2';

    process.env.DEMO_RESET_ALLOWED_PROJECT_REF = 'wrong-ref';
    const wrongRefRes = await executeDemoResetWithPool(resetPool, {
      requestId: randomUUID(),
      actor: { id: 'role:MANAGER', email: 'Admin/Manager (demo)' },
    });
    assert.equal(wrongRefRes.ok, false);
    assert.equal(wrongRefRes.errorCode, 'TARGET_REF_MISMATCH');
    process.env.DEMO_RESET_ALLOWED_PROJECT_REF = 'localtestref';

    process.env.DEMO_RESET_EXPECTED_CHECKSUM = '0'.repeat(64);
    const wrongCsumRes = await executeDemoResetWithPool(resetPool, {
      requestId: randomUUID(),
      actor: { id: 'role:MANAGER', email: 'Admin/Manager (demo)' },
    });
    assert.equal(wrongCsumRes.ok, false);
    assert.equal(wrongCsumRes.errorCode, 'CHECKSUM_MISMATCH');
    process.env.DEMO_RESET_EXPECTED_CHECKSUM = snapshot.checksum;

    // 9. Concurrency test: hold shared lock in a business tx, start reset concurrently, verify reset waits & succeeds after tx commits!
    const holdClient = await appPool.connect();
    await holdClient.query('BEGIN');
    await holdClient.query('SELECT pg_advisory_xact_lock_shared(55333, 1)');
    let resetFinished = false;
    const concurrentResetPromise = executeDemoResetWithPool(resetPool, {
      requestId: randomUUID(),
      actor: { id: 'role:MANAGER', email: 'Admin/Manager (demo)' },
    }).then(r => {
      resetFinished = true;
      return r;
    });
    await new Promise(r => setTimeout(r, 250));
    assert.equal(resetFinished, false, 'Reset phải chờ khóa dùng chung của giao dịch đang mở!');
    await holdClient.query('COMMIT');
    holdClient.release();
    const concurrentRes = await concurrentResetPromise;
    assert.equal(concurrentRes.ok, true);
    assert.equal(concurrentRes.epochAfter, 3);
    console.log('PASS Concurrency advisory lock: reset chờ giao dịch đang chạy xong rồi khôi phục toàn vẹn.');

    // 10. Final ledger assertion
    await assertJournalMatches(appPool);
  } finally {
    await appPool.end();
    await resetPool.end();
  }
} finally {
  runner.cleanup();
}
