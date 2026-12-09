import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createIsolatedRunner } from './local-test-runner.mjs';
import { assertJournalMatches } from './test-ledger.mjs';

const runner = createIsolatedRunner('sdl-oms-m5-');

function upgradePhase(phase, env) {
  const child = spawnSync(process.execPath, ['--experimental-strip-types', 'scripts/test-m5-upgrade.mjs', phase], {
    env, stdio: 'inherit', windowsHide: true, timeout: 60000,
  });
  assert.equal(child.status, 0, `M5 migration fixture: ${phase}`);
}

try {
  const primary = await runner.cluster('main');
  const decoy = await runner.cluster('decoy');
  const dbNames = ['v0', 'sql', 'm4ui', 'ui', 'slowui', 'upgrade', 'ahead', 'bait'].map(runner.dbName);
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

  for (const suite of ['upgrade', 'ahead']) {
    const upgradeEnv = env(suite);
    upgradePhase('m4', upgradeEnv);
    runner.npm('db:seed', upgradeEnv);
    runner.npm('db:seed:m4', upgradeEnv);
    upgradePhase('fixture', upgradeEnv);
    if (suite === 'ahead') upgradePhase('ahead', upgradeEnv);
    runner.npm('db:migrate', upgradeEnv);
    upgradePhase(suite === 'ahead' ? 'verify-ahead' : 'verify', upgradeEnv);
  }

  for (const suite of ['v0', 'sql', 'm4ui', 'ui', 'slowui']) {
    runner.npm('db:migrate', env(suite));
    runner.npm('db:seed', env(suite));
    if (suite !== 'v0') {
      runner.npm('db:seed:m4', env(suite));
      if (suite !== 'm4ui') runner.npm('db:seed:m5', env(suite));
    }
  }

  for (const suite of ['m4ui', 'ui']) await runner.usingDb(env(suite), async db => {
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

  runner.npm('test:m4:ui', env('m4ui'));
  await runner.usingDb(env('m4ui'), assertJournalMatches);
  runner.npm('test:m5:ui', env('ui'));
  await runner.usingDb(env('ui'), assertJournalMatches);

  // Delay only the next receipt for a PO with one receipt. This database runs just P1–P3.
  await runner.usingDb(env('slowui'), db => db.query(`
    CREATE FUNCTION m5_delay_second_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF (SELECT count(*) FROM goods_receipts WHERE purchase_order_id = NEW.purchase_order_id) = 1 THEN
        PERFORM pg_sleep(1.5);
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER m5_delay_second_receipt BEFORE INSERT ON goods_receipts
      FOR EACH ROW EXECUTE FUNCTION m5_delay_second_receipt();
  `));
  console.log('M5-04: chạy lại P1–P3 với trigger làm chậm phiếu thứ hai 1,5 giây.');
  runner.npm('test:m5:ui', env('slowui'), undefined, ['--', '-g', 'M5 P1-P3']);
  await runner.usingDb(env('slowui'), assertJournalMatches);
} finally {
  runner.cleanup();
}
