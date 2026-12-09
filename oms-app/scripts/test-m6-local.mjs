import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createIsolatedRunner } from './local-test-runner.mjs';
import { assertJournalMatches } from './test-ledger.mjs';

const runner = createIsolatedRunner('sdl-oms-m6-');

function upgradePhase(suite, phase, env) {
  const child = spawnSync(process.execPath, ['--experimental-strip-types', `scripts/test-${suite}-upgrade.mjs`, phase], {
    env, stdio: 'inherit', windowsHide: true, timeout: 60000,
  });
  assert.equal(child.status, 0, `${suite} migration fixture: ${phase}`);
}

try {
  const primary = await runner.cluster('main');
  const decoy = await runner.cluster('decoy');
  const dbNames = ['v0', 'sql', 'm4ui', 'm5ui', 'slowui', 'ui', 'upgrade', 'm5upgrade', 'm5ahead', 'bait'].map(runner.dbName);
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
    ['db:seed:m4', 'db:seed:m5', 'db:seed:m6', 'test:m4:db', 'test:m5:db', 'test:m6:db', 'test:m4:ui', 'test:m5:ui', 'test:m6:ui'],
    'M6',
  );

  // Kiểm nâng cấp từ DB đã có chứng từ M5 thật -> migration 005
  {
    const upgradeEnv = env('upgrade');
    upgradePhase('m6', 'm5', upgradeEnv);
    runner.npm('db:seed', upgradeEnv);
    runner.npm('db:seed:m4', upgradeEnv);
    runner.npm('db:seed:m5', upgradeEnv);
    upgradePhase('m6', 'fixture', upgradeEnv);
    runner.npm('db:migrate', upgradeEnv);
    upgradePhase('m6', 'verify', upgradeEnv);
  }

  // Keep both M5 code allocation regressions covered after all current migrations.
  for (const suffix of ['m5upgrade', 'm5ahead']) {
    const upgradeEnv = env(suffix);
    upgradePhase('m5', 'm4', upgradeEnv);
    runner.npm('db:seed', upgradeEnv);
    runner.npm('db:seed:m4', upgradeEnv);
    upgradePhase('m5', 'fixture', upgradeEnv);
    if (suffix === 'm5ahead') upgradePhase('m5', 'ahead', upgradeEnv);
    runner.npm('db:migrate', upgradeEnv);
    upgradePhase('m5', suffix === 'm5ahead' ? 'verify-ahead' : 'verify', upgradeEnv);
  }

  for (const suite of ['v0', 'sql', 'm4ui', 'm5ui', 'slowui', 'ui']) {
    runner.npm('db:migrate', env(suite));
    runner.npm('db:seed', env(suite));
    if (suite !== 'v0') {
      runner.npm('db:seed:m4', env(suite));
      if (suite !== 'm4ui') {
        runner.npm('db:seed:m5', env(suite));
        if (suite === 'sql' || suite === 'ui') {
          runner.npm('db:seed:m6', env(suite));
        }
      }
    }
  }

  for (const suite of ['m4ui', 'm5ui']) {
    await runner.usingDb(env(suite), async db => {
      const result = await db.query("UPDATE products SET reorder_point = 7 WHERE sku = 'S-NUOC' RETURNING id");
      assert.equal(result.rowCount, 1);
      const price = await db.query('UPDATE product_units SET catalogue_price = 10000 WHERE product_id = $1 AND base_qty_per_unit = 1', [result.rows[0].id]);
      assert.equal(price.rowCount, 1);
    });
  }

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
  runner.npm('test:m6:db', env('sql'));
  await runner.usingDb(env('sql'), assertJournalMatches);

  runner.npm('test:m4:ui', env('m4ui'));
  await runner.usingDb(env('m4ui'), assertJournalMatches);

  runner.npm('test:m5:ui', env('m5ui'));
  await runner.usingDb(env('m5ui'), assertJournalMatches);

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

  runner.npm('test:m6:ui', env('ui'));
  await runner.usingDb(env('ui'), assertJournalMatches);
} finally {
  runner.cleanup();
}
