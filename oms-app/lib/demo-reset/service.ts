import 'server-only';
import { db } from '@/lib/db';
import {
  executeDemoResetWithPool,
  getDemoToolsOverviewWithPool,
  getResetAuditByRequestIdWithPool,
  type DemoToolsOverview,
  type ExecuteResetResponse,
  type ManagerResetActor,
  type ResetAuditRow,
} from './core';
import { hasResetDbConfig, resetDb } from './db';

export type { DemoToolsOverview, ExecuteResetResponse, ManagerResetActor, ResetAuditRow };

export async function getDemoToolsOverview(): Promise<DemoToolsOverview> {
  return getDemoToolsOverviewWithPool(db());
}

export async function getResetAuditByRequestId(requestId: string): Promise<ResetAuditRow | null> {
  const pool = hasResetDbConfig() ? resetDb() : db();
  return getResetAuditByRequestIdWithPool(pool, requestId);
}

export async function executeDemoReset(options: {
  requestId: string;
  actor: ManagerResetActor;
  faultPoint?: 'after_sequences' | null;
}): Promise<ExecuteResetResponse> {
  return executeDemoResetWithPool(resetDb(), options);
}
