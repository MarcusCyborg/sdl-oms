import 'server-only';
import { db } from '../db';
import type { Role } from '../roles';
import type { ResolvedPeriod } from './period';
import {
  getExecutiveReport,
  getExecutiveReportDetails,
  getInventoryLedgerReport,
  getManagerOverview,
  getSalesOverview,
  getWarehouseOverview,
  listPurchaseOrderQueuePage,
  listSalesOrderQueuePage,
  type SalesOrderQueueKind,
} from './queries';

export async function getSalesOverviewServer() {
  return getSalesOverview(db());
}

export async function getWarehouseOverviewServer() {
  return getWarehouseOverview(db());
}

export async function getManagerOverviewServer() {
  return getManagerOverview(db());
}

export async function listSalesOrderQueuePageServer(options: {
  queue: SalesOrderQueueKind;
  role: Role;
  page?: number;
  pageSize?: number;
}) {
  return listSalesOrderQueuePage(db(), options);
}

export async function listPurchaseOrderQueuePageServer(options: {
  queue: 'pending-approval' | 'receiving';
  page?: number;
  pageSize?: number;
}) {
  return listPurchaseOrderQueuePage(db(), options);
}

export function getExecutiveReportServer(
  options: Parameters<typeof getExecutiveReport>[1],
) {
  return getExecutiveReport(db(), options);
}

export function getExecutiveReportDetailsServer(
  options: Parameters<typeof getExecutiveReportDetails>[1],
  drill?: Parameters<typeof getExecutiveReportDetails>[2],
) {
  return getExecutiveReportDetails(db(), options, drill);
}

export async function getInventoryLedgerReportServer(options: {
  period: ResolvedPeriod;
  q?: string | null;
  unit?: string | null;
  showZero?: boolean;
  page?: number;
  pageSize?: number;
  paginate?: boolean;
}) {
  return getInventoryLedgerReport(db(), options);
}
