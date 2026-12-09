import assert from 'node:assert/strict';
import { createIsolatedRunner } from './local-test-runner.mjs';
import { assertJournalMatches } from './test-ledger.mjs';

const runner = createIsolatedRunner('sdl-oms-reports-');

try {
  const primary = await runner.cluster('main');
  const decoy = await runner.cluster('decoy');
  const dbNames = ['sql', 'ui', 'demo12w', 'bait'].map(runner.dbName);
  const uiName = runner.dbName('ui');
  await runner.provision(primary, dbNames);
  await runner.provision(decoy, [uiName]);

  const webPort = await runner.freePort();
  const env = suffix => ({ ...primary.env(runner.dbName(suffix)), OMS_TEST_WEB_PORT: String(webPort) });

  await runner.verifyGuards(
    {
      ui: env('ui'),
      bait: env('bait'),
      decoyUi: decoy.env(uiName),
      decoyPort: decoy.port,
      primaryPort: primary.port,
      primaryDataDir: primary.dataDirectory,
      uiName,
    },
    [env('bait'), decoy.env(uiName)],
    ['db:seed:reports', 'test:reports:db', 'test:reports:ui'],
    'Reports',
  );

  for (const suite of ['sql', 'ui']) {
    runner.npm('db:migrate', env(suite));
    runner.npm('db:seed', env(suite));
    runner.npm('db:seed:reports', env(suite));
  }
  runner.npm('db:migrate', env('demo12w'));

  runner.npm('typecheck', env('sql'));
  runner.npm('build', env('sql'));

  const sqlEnv = {
    ...env('sql'),
    OMS_TEST_DEMO12W_URL: primary.env(runner.dbName('demo12w')).DATABASE_URL,
  };
  runner.npm('test:reports:db', sqlEnv);
  await runner.usingDb(env('sql'), assertJournalMatches);
  await runner.usingDb(env('demo12w'), assertJournalMatches);

  runner.npm('test:reports:ui', env('ui'));
  await runner.usingDb(env('ui'), async db => {
    await assertJournalMatches(db);
    // Print end-to-end SQL reconciliation check for TST-A
    const { rows: [tstA] } = await db.query(`
      SELECT p.sku,
        b.on_hand_qty,
        COALESCE(SUM(m.qty_delta) FILTER (WHERE m.balance_bucket = 'ON_HAND' AND m.created_at < '2026-11-01T00:00:00+07:00'), 0)::int AS nov_open,
        COALESCE(SUM(m.qty_delta) FILTER (WHERE m.balance_bucket = 'ON_HAND' AND m.movement_type = 'STOCK_IN' AND m.created_at >= '2026-11-01T00:00:00+07:00' AND m.created_at < '2026-12-01T00:00:00+07:00'), 0)::int AS nov_in,
        COALESCE(SUM(m.qty_delta) FILTER (WHERE m.balance_bucket = 'ON_HAND' AND m.movement_type = 'RETURN_RESTOCK' AND m.created_at >= '2026-11-01T00:00:00+07:00' AND m.created_at < '2026-12-01T00:00:00+07:00'), 0)::int AS nov_ret,
        COALESCE(SUM(-m.qty_delta) FILTER (WHERE m.balance_bucket = 'ON_HAND' AND m.movement_type = 'SHIP_OUT' AND m.created_at >= '2026-11-01T00:00:00+07:00' AND m.created_at < '2026-12-01T00:00:00+07:00'), 0)::int AS nov_ship,
        COALESCE(SUM(-m.qty_delta) FILTER (WHERE m.balance_bucket = 'ON_HAND' AND m.movement_type = 'WRITE_OFF' AND m.created_at >= '2026-11-01T00:00:00+07:00' AND m.created_at < '2026-12-01T00:00:00+07:00'), 0)::int AS nov_wo
      FROM products p
      JOIN inventory_balances b ON b.product_id = p.id
      LEFT JOIN stock_movements m ON m.product_id = p.id
      WHERE p.sku = 'TST-A'
      GROUP BY p.sku, b.on_hand_qty
    `);
    assert.deepEqual(tstA, {
      sku: 'TST-A',
      on_hand_qty: 11,
      nov_open: 10,
      nov_in: 6,
      nov_ret: 1,
      nov_ship: 4,
      nov_wo: 2,
    });
    console.log('PASS SQL->Ledger->UI->CSV reconciliation for TST-A:', JSON.stringify(tstA));
  });
} finally {
  runner.cleanup();
}
