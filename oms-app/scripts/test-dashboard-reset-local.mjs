import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createIsolatedRunner } from './local-test-runner.mjs';
import { assertJournalMatches } from './test-ledger.mjs';

const snapshot = JSON.parse(readFileSync(resolve('db/snapshots/demo-12w-catalog12-v2.json'), 'utf8'));
const runner = createIsolatedRunner('sdl-oms-dash-reset-');

try {
  const primary = await runner.cluster('main');
  const uiName = runner.dbName('ui');
  await runner.provision(primary, [uiName]);

  const webPort = await runner.freePort();
  const baseEnv = {
    ...primary.env(uiName),
    OMS_TEST_WEB_PORT: String(webPort),
    OMS_APP_DB_PASSWORD: 'test_app_pw_12345',
    OMS_RESET_DB_PASSWORD: 'test_reset_pw_12345',
  };

  runner.npm('db:migrate', baseEnv);
  runner.npm('demo:snapshot:load', baseEnv, null, [
    '--',
    '--project-ref',
    'localuiref',
    '--marker-key',
    'local-ui-demo-12w-v2',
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

  const uiEnv = {
    ...baseEnv,
    OMS_TEST_APP_DATABASE_URL: appUrl.href,
    DEMO_RESET_DATABASE_URL: resetUrl.href,
    DEMO_RESET_ENABLED: 'true',
    DEMO_RESET_ALLOWED_PROJECT_REF: 'localuiref',
    DEMO_RESET_TARGET_MARKER: 'local-ui-demo-12w-v2',
    DEMO_RESET_EXPECTED_CHECKSUM: snapshot.checksum,
    DEMO_RESET_SNAPSHOT_VERSION: snapshot.version,
  };

  runner.npm('test:dashboard-reset:ui', uiEnv);

  await runner.usingDb(baseEnv, async db => {
    await assertJournalMatches(db);
    const { rows: [state] } = await db.query('SELECT dataset_epoch::int AS epoch FROM demo_admin.dataset_state WHERE id = 1');
    assert.equal(state.epoch, 3, 'Sau 2 lần khôi phục trong UI test, dataset_epoch phải tăng lên 3.');
  });
} finally {
  runner.cleanup();
}
