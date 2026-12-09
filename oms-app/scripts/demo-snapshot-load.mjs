import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { connect, withTransaction } from './connect.mjs';
import { computeSnapshotChecksum, OMS_SEQUENCES, OMS_TABLES_FORWARD } from './export-demo-snapshot.mjs';

function parseArgs(argv) {
  const args = new Map();
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const eqIdx = token.indexOf('=');
    if (eqIdx > 0) {
      args.set(token.slice(2, eqIdx), token.slice(eqIdx + 1));
    } else {
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        args.set(token.slice(2), next);
        i++;
      } else {
        args.set(token.slice(2), 'true');
      }
    }
  }
  return args;
}

async function provisionRoles(client) {
  const appPassword = process.env.OMS_APP_DB_PASSWORD || '';
  const resetPassword = process.env.OMS_RESET_DB_PASSWORD || '';
  if (!appPassword || !resetPassword) {
    throw new Error('Cần đặt OMS_APP_DB_PASSWORD và OMS_RESET_DB_PASSWORD trong env khi chạy --provision-roles.');
  }

  for (const [roleName, pw] of [
    ['oms_app', appPassword],
    ['oms_reset_runner', resetPassword],
  ]) {
    const { rowCount } = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [roleName]);
    const escapedPw = pw.replaceAll("'", "''");
    if (!rowCount) {
      await client.query(`CREATE ROLE ${roleName} LOGIN PASSWORD '${escapedPw}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT`);
    } else {
      await client.query(`ALTER ROLE ${roleName} WITH LOGIN PASSWORD '${escapedPw}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT`);
    }
  }

  // Least-privilege grants for oms_app (business queries only)
  await client.query('GRANT USAGE ON SCHEMA public TO oms_app');
  await client.query('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM oms_app');
  for (const tbl of OMS_TABLES_FORWARD) {
    await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."${tbl}" TO oms_app`);
  }
  await client.query('GRANT SELECT ON TABLE public.demo_seed_versions TO oms_app');
  await client.query('GRANT SELECT ON TABLE public.schema_migrations TO oms_app');
  for (const seq of OMS_SEQUENCES) {
    await client.query(`GRANT USAGE, SELECT ON SEQUENCE public."${seq}" TO oms_app`);
  }

  await client.query('GRANT USAGE ON SCHEMA demo_admin TO oms_app');
  await client.query('REVOKE ALL ON ALL TABLES IN SCHEMA demo_admin FROM oms_app');
  await client.query('GRANT SELECT ON TABLE demo_admin.target_marker TO oms_app');
  await client.query('GRANT SELECT ON TABLE demo_admin.dataset_state TO oms_app');
  await client.query('GRANT SELECT ON TABLE demo_admin.reset_audit_log TO oms_app');
  await client.query('REVOKE ALL ON FUNCTION demo_admin.restart_oms_sequences(jsonb) FROM oms_app');

  // Least-privilege grants for oms_reset_runner (demo reset & audit only)
  await client.query('GRANT USAGE ON SCHEMA public TO oms_reset_runner');
  await client.query('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM oms_reset_runner');
  for (const tbl of OMS_TABLES_FORWARD) {
    await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."${tbl}" TO oms_reset_runner`);
  }
  await client.query('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.demo_seed_versions TO oms_reset_runner');
  await client.query('GRANT SELECT ON TABLE public.schema_migrations TO oms_reset_runner');
  for (const seq of OMS_SEQUENCES) {
    await client.query(`GRANT USAGE, SELECT ON SEQUENCE public."${seq}" TO oms_reset_runner`);
  }

  await client.query('GRANT USAGE ON SCHEMA demo_admin TO oms_reset_runner');
  await client.query('REVOKE ALL ON ALL TABLES IN SCHEMA demo_admin FROM oms_reset_runner');
  await client.query('GRANT SELECT ON TABLE demo_admin.target_marker TO oms_reset_runner');
  await client.query('GRANT SELECT ON TABLE demo_admin.baseline_snapshots TO oms_reset_runner');
  await client.query('GRANT SELECT, UPDATE ON TABLE demo_admin.dataset_state TO oms_reset_runner');
  await client.query('GRANT SELECT, INSERT, UPDATE ON TABLE demo_admin.reset_audit_log TO oms_reset_runner');
  await client.query('GRANT EXECUTE ON FUNCTION demo_admin.restart_oms_sequences(jsonb) TO oms_reset_runner');

  // Explicit RLS policies on demo_admin tables
  await client.query(`
    DROP POLICY IF EXISTS target_marker_read_app ON demo_admin.target_marker;
    CREATE POLICY target_marker_read_app ON demo_admin.target_marker
      FOR SELECT TO oms_app, oms_reset_runner USING (true);

    DROP POLICY IF EXISTS dataset_state_read_app ON demo_admin.dataset_state;
    CREATE POLICY dataset_state_read_app ON demo_admin.dataset_state
      FOR SELECT TO oms_app, oms_reset_runner USING (true);

    DROP POLICY IF EXISTS dataset_state_update_runner ON demo_admin.dataset_state;
    CREATE POLICY dataset_state_update_runner ON demo_admin.dataset_state
      FOR UPDATE TO oms_reset_runner USING (true) WITH CHECK (true);

    DROP POLICY IF EXISTS baseline_snapshots_read_runner ON demo_admin.baseline_snapshots;
    CREATE POLICY baseline_snapshots_read_runner ON demo_admin.baseline_snapshots
      FOR SELECT TO oms_reset_runner USING (true);

    DROP POLICY IF EXISTS audit_log_read_app ON demo_admin.reset_audit_log;
    CREATE POLICY audit_log_read_app ON demo_admin.reset_audit_log
      FOR SELECT TO oms_app, oms_reset_runner USING (true);

    DROP POLICY IF EXISTS audit_log_insert_runner ON demo_admin.reset_audit_log;
    CREATE POLICY audit_log_insert_runner ON demo_admin.reset_audit_log
      FOR INSERT TO oms_reset_runner WITH CHECK (true);

    DROP POLICY IF EXISTS audit_log_update_runner ON demo_admin.reset_audit_log;
    CREATE POLICY audit_log_update_runner ON demo_admin.reset_audit_log
      FOR UPDATE TO oms_reset_runner USING (true) WITH CHECK (true);
  `);
  console.log('Đã cấp quyền tối thiểu (oms_app, oms_reset_runner) và chính sách RLS trên demo_admin.');
}

async function seedInitialDataIfEmpty(client, snapshot) {
  for (const tbl of OMS_TABLES_FORWARD) {
    const { rows: [{ cnt }] } = await client.query(`SELECT count(*)::int AS cnt FROM public."${tbl}"`);
    assert.equal(cnt, 0, `Bảng ${tbl} không trống (${cnt} dòng) — từ chối --seed-initial-data.`);
  }

  for (const tbl of snapshot.tableOrder) {
    const cols = snapshot.columns[tbl];
    const rows = snapshot.tables[tbl];
    const colList = cols.map(c => `"${c}"`).join(', ');
    for (const row of rows) {
      const placeholders = cols.map((_, idx) => `$${idx + 1}`).join(', ');
      const values = cols.map(c => row[c]);
      await client.query(`INSERT INTO public."${tbl}" (${colList}) VALUES (${placeholders})`, values);
    }
  }

  await client.query('DELETE FROM public.demo_seed_versions');
  const seedCols = snapshot.columns.demo_seed_versions;
  const seedColList = seedCols.map(c => `"${c}"`).join(', ');
  for (const row of snapshot.demoSeedVersions) {
    const placeholders = seedCols.map((_, idx) => `$${idx + 1}`).join(', ');
    const values = seedCols.map(c => row[c]);
    await client.query(`INSERT INTO public.demo_seed_versions (${seedColList}) VALUES (${placeholders})`, values);
  }

  const seqTargets = Object.fromEntries(
    Object.entries(snapshot.sequences).map(([name, info]) => [name, info.next_val]),
  );
  await client.query('SELECT demo_admin.restart_oms_sequences($1::jsonb)', [JSON.stringify(seqTargets)]);
  console.log(`Đã nạp dữ liệu khởi tạo từ snapshot ${snapshot.version} vào các bảng OMS trống.`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const snapshotPath = resolve(args.get('snapshot') ?? 'db/snapshots/demo-12w-catalog12-v2.json');
  const projectRef = args.get('project-ref') ?? process.env.OMS_PREVIEW_PROJECT_REF ?? '';
  const markerKey = args.get('marker-key') ?? '';
  const envKind = args.get('env-kind') ?? 'local_demo';
  const enableDbReset = args.get('enable-db-reset') === 'true';
  const forceSnapshot = args.get('force-snapshot') === 'true';
  const doProvisionRoles = args.get('provision-roles') === 'true';
  const doSeedInitial = args.get('seed-initial-data') === 'true';

  if (!projectRef) throw new Error('Thiếu --project-ref hoặc OMS_PREVIEW_PROJECT_REF.');
  if (!markerKey) throw new Error('Thiếu --marker-key.');
  if (!['local_demo', 'demo_preview', 'demo_live'].includes(envKind)) {
    throw new Error('env-kind phải là local_demo, demo_preview hoặc demo_live.');
  }

  const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'));
  const computed = computeSnapshotChecksum(snapshot);
  assert.equal(computed, snapshot.checksum, 'Checksum của file snapshot không khớp!');

  const client = await connect();
  try {
    await withTransaction(client, async () => {
      const { rowCount: has006 } = await client.query("SELECT 1 FROM schema_migrations WHERE version = '006'");
      assert.equal(has006, 1, 'Chưa áp dụng migration 006_demo_admin_and_reset.sql.');

      const { rows: [existingSnap] } = await client.query(
        'SELECT checksum FROM demo_admin.baseline_snapshots WHERE version = $1',
        [snapshot.version],
      );
      if (!existingSnap) {
        await client.query(
          `INSERT INTO demo_admin.baseline_snapshots
             (version, checksum, schema_version, table_manifest, row_counts, pending_po_manifest, sequence_states, payload)
           VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6::jsonb, $7::jsonb, $8::jsonb)`,
          [
            snapshot.version,
            snapshot.checksum,
            snapshot.schemaVersion,
            JSON.stringify({ tableOrder: snapshot.tableOrder, columns: snapshot.columns }),
            JSON.stringify(snapshot.rowCounts),
            JSON.stringify(snapshot.pendingPoManifest),
            JSON.stringify(snapshot.sequences),
            JSON.stringify(snapshot),
          ],
        );
        console.log(`Đã lưu snapshot ${snapshot.version} (${snapshot.checksum.slice(0, 12)}...) vào demo_admin.baseline_snapshots.`);
      } else if (forceSnapshot) {
        await client.query(
          `UPDATE demo_admin.baseline_snapshots
           SET checksum = $2, schema_version = $3, table_manifest = $4::jsonb,
               row_counts = $5::jsonb, pending_po_manifest = $6::jsonb, sequence_states = $7::jsonb, payload = $8::jsonb
           WHERE version = $1`,
          [
            snapshot.version,
            snapshot.checksum,
            snapshot.schemaVersion,
            JSON.stringify({ tableOrder: snapshot.tableOrder, columns: snapshot.columns }),
            JSON.stringify(snapshot.rowCounts),
            JSON.stringify(snapshot.pendingPoManifest),
            JSON.stringify(snapshot.sequences),
            JSON.stringify(snapshot),
          ],
        );
        console.log(`Đã cập nhật snapshot ${snapshot.version} (--force-snapshot).`);
      } else {
        assert.equal(existingSnap.checksum, snapshot.checksum, 'Snapshot trong DB đã tồn tại với checksum khác!');
        console.log(`Snapshot ${snapshot.version} đã có sẵn trong demo_admin.baseline_snapshots và khớp checksum.`);
      }

      await client.query(
        `INSERT INTO demo_admin.target_marker
           (id, marker_key, project_ref, environment_kind, dataset_version, dataset_checksum,
            demo_period_from, demo_period_to, demo_default_grain, reset_enabled_db, updated_at)
         VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, $9, now())
         ON CONFLICT (id) DO UPDATE SET
           marker_key = EXCLUDED.marker_key,
           project_ref = EXCLUDED.project_ref,
           environment_kind = EXCLUDED.environment_kind,
           dataset_version = EXCLUDED.dataset_version,
           dataset_checksum = EXCLUDED.dataset_checksum,
           demo_period_from = EXCLUDED.demo_period_from,
           demo_period_to = EXCLUDED.demo_period_to,
           demo_default_grain = EXCLUDED.demo_default_grain,
           reset_enabled_db = EXCLUDED.reset_enabled_db,
           updated_at = now()`,
        [
          markerKey,
          projectRef,
          envKind,
          snapshot.version,
          snapshot.checksum,
          snapshot.demoPeriod.from,
          snapshot.demoPeriod.to,
          snapshot.demoPeriod.grain,
          enableDbReset,
        ],
      );
      console.log(`Đã cấu hình demo_admin.target_marker (ref=${projectRef}, env=${envKind}, reset_enabled_db=${enableDbReset}).`);

      if (doSeedInitial) {
        await seedInitialDataIfEmpty(client, snapshot);
      }

      if (doProvisionRoles) {
        await provisionRoles(client);
      }
    });
  } finally {
    await client.end();
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
