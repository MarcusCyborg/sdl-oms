import 'server-only';
import { db } from '@/lib/db';
import type { ReportGrain } from '@/lib/reporting/period';

export type DemoPeriodConfig = {
  from: string;
  to: string;
  grain: ReportGrain;
  datasetVersion: string;
  environmentKind: 'local_demo' | 'demo_preview' | 'demo_live' | null;
};

function isMissingRelation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    ((error as { code?: string }).code === '42P01' || (error as { code?: string }).code === '3F000')
  );
}

export async function getDatasetEpoch(): Promise<number | null> {
  try {
    const { rows: [row] } = await db().query<{ dataset_epoch: string | null }>(
      `SELECT CASE
         WHEN to_regclass('demo_admin.dataset_state') IS NULL THEN NULL
         ELSE (SELECT dataset_epoch::text FROM demo_admin.dataset_state WHERE id = 1)
       END AS dataset_epoch`,
    );
    if (!row?.dataset_epoch) return null;
    const n = Number(row.dataset_epoch);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  } catch (error) {
    if (isMissingRelation(error)) return null;
    throw error;
  }
}

export async function getDemoPeriodConfig(): Promise<DemoPeriodConfig | null> {
  try {
    const { rows: [marker] } = await db().query<{
      demo_period_from: string;
      demo_period_to: string;
      demo_default_grain: ReportGrain;
      dataset_version: string;
      environment_kind: 'local_demo' | 'demo_preview' | 'demo_live';
    }>(
      `SELECT to_char(demo_period_from, 'YYYY-MM-DD') AS demo_period_from,
              to_char(demo_period_to, 'YYYY-MM-DD') AS demo_period_to,
              demo_default_grain,
              dataset_version,
              environment_kind
       FROM demo_admin.target_marker
       WHERE id = 1`,
    );
    if (marker) {
      return {
        from: marker.demo_period_from,
        to: marker.demo_period_to,
        grain: marker.demo_default_grain,
        datasetVersion: marker.dataset_version,
        environmentKind: marker.environment_kind,
      };
    }
  } catch (error) {
    if (!isMissingRelation(error)) throw error;
  }

  // Fallback before migration 006 or before target_marker is loaded:
  // detect the 12-week demo seed marker so demo environments default cleanly without hardcoding for non-demo DBs.
  try {
    const { rows: [seed] } = await db().query<{ version: string }>(
      `SELECT version FROM demo_seed_versions WHERE version = 'demo-12w-catalog12-v2' LIMIT 1`,
    );
    if (seed) {
      return {
        from: '2026-09-21',
        to: '2026-12-09',
        grain: 'week',
        datasetVersion: seed.version,
        environmentKind: null,
      };
    }
  } catch (error) {
    if (!isMissingRelation(error)) throw error;
  }

  return null;
}
