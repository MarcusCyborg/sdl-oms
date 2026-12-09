import assert from 'node:assert/strict';
import { createIsolatedRunner } from './local-test-runner.mjs';
import { assertJournalMatches } from './test-ledger.mjs';

const runner = createIsolatedRunner('sdl-oms-m5-');

try {
  const primary = await runner.cluster('main');
  const decoy = await runner.cluster('decoy');
  const dbNames = ['v0', 'sql', 'ui', 'bait'].map(runner.dbName);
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
    ['db:seed:m4', 'db:seed:m5', 'test:m4:db', 'test:m5:db', 'test:m4:ui', 'test:m5:ui'],
    'M5',
  );

  for (const suite of ['v0', 'sql', 'ui']) {
    runner.npm('db:migrate', env(suite));
    runner.npm('db:seed', env(suite));
    if (suite !== 'v0') {
      runner.npm('db:seed:m4', env(suite));
      runner.npm('db:seed:m5', env(suite));
    }
  }

  await runner.usingDb(env('ui'), async db => {
    const result = await db.query("UPDATE products SET reorder_point = 7 WHERE sku = 'S-NUOC' RETURNING id");
    assert.equal(result.rowCount, 1);
    const price = await db.query('UPDATE product_units SET catalogue_price = 10000 WHERE product_id = $1 AND base_qty_per_unit = 1', [result.rows[0].id]);
    assert.equal(price.rowCount, 1);
  });

  runner.npm('typecheck', env('v0'));
  runner.npm('build', env('v0'));
  runner.npm('db:verify', env('v0'));
  runner.npm('test:v0', env('v0'));
  await runner.usingDb(env('v0'), async db => {
    const { rows } = await db.query(`SELECT p.reorder_point, pu.catalogue_price
      FROM products p JOIN product_units pu ON pu.product_id = p.id
      WHERE p.sku = 'S-NUOC' AND pu.base_qty_per_unit = 1`);
    assert.deepEqual(rows, [{ reorder_point: 3, catalogue_price: '6000.00' }]);
    await assertJournalMatches(db);
  });

  runner.npm('test:m4:db', env('sql'));
  runner.npm('test:m5:db', env('sql'));
  await runner.usingDb(env('sql'), assertJournalMatches);

  runner.npm('test:m5:ui', env('ui'));
  await runner.usingDb(env('ui'), assertJournalMatches);
} finally {
  runner.cleanup();
}
