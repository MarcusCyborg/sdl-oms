import { createIsolatedRunner } from './local-test-runner.mjs';
import { assertJournalMatches } from './test-ledger.mjs';

const runner = createIsolatedRunner('sdl-oms-exports-');

try {
  const primary = await runner.cluster('main');
  const dbNames = ['ui'].map(runner.dbName);
  await runner.provision(primary, dbNames);

  const webPort = await runner.freePort();
  const env = { ...primary.env(runner.dbName('ui')), OMS_TEST_WEB_PORT: String(webPort) };

  runner.npm('db:migrate', env);
  runner.npm('db:seed', env);
  runner.npm('db:seed:reports', env);

  runner.npm('typecheck', env);
  runner.npm('build', env);

  runner.npm('test:exports:ui', env);
  await runner.usingDb(env, assertJournalMatches);
} finally {
  runner.cleanup();
}
