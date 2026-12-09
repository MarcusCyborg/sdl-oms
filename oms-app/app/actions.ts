'use server';

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { db } from '@/lib/db';
import { orderUrl, shipmentUrl } from '@/lib/format';
import { isRole, roleCookie } from '@/lib/roles';
import {
  OmsBusinessError,
  completeSalesOrder,
  confirmSalesOrder,
  createDraftOrder,
  dispatchSalesOrder,
  startPackingOrder,
  updateDraftOrder,
  type DraftLineInput,
  type OrderChannel,
  type ShortageItem,
} from '@/lib/sales-dispatch';
import { getRole } from '@/lib/session';

export type ActionState = {
  ok: boolean;
  message?: string;
  shortages?: ShortageItem[];
} | null;

export async function switchRole(form: FormData) {
  const role = form.get('role');
  if (isRole(role)) {
    (await cookies()).set(roleCookie, role, { httpOnly: true, sameSite: 'lax', path: '/' });
  }
}

function parseDraftLines(formData: FormData): DraftLineInput[] {
  const rawJson = formData.get('linesJson');
  if (typeof rawJson === 'string' && rawJson.trim()) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      throw new OmsBusinessError('INVALID_INPUT', 'Dữ liệu dòng hàng không hợp lệ.');
    }
    if (!Array.isArray(parsed)) throw new OmsBusinessError('INVALID_INPUT', 'Dữ liệu dòng hàng không hợp lệ.');
    return parsed.map((row: Record<string, unknown>) => ({
      productUnitId: String(row.productUnitId ?? ''),
      inputQty: Number(row.inputQty),
      pricePerInputUnit: row.pricePerInputUnit === '' || row.pricePerInputUnit === null || row.pricePerInputUnit === undefined
        ? null
        : String(row.pricePerInputUnit),
    }));
  }
  const unitIds = formData.getAll('productUnitId').map(String);
  const qtys = formData.getAll('inputQty').map(Number);
  const prices = formData.getAll('pricePerInputUnit').map(String);
  return unitIds.map((productUnitId, index) => ({
    productUnitId,
    inputQty: qtys[index] ?? 0,
    pricePerInputUnit: prices[index] ?? null,
  }));
}

function toActionError(error: unknown): ActionState {
  if (error instanceof OmsBusinessError) {
    return { ok: false, message: error.message };
  }
  console.error(error);
  return { ok: false, message: 'Không thể xử lý yêu cầu do lỗi dữ liệu hoặc hệ thống.' };
}

function revalidateOrderPaths(orderCode?: string) {
  revalidatePath('/');
  revalidatePath('/don-ban');
  if (orderCode) revalidatePath(orderUrl(orderCode));
}

export async function saveOrderAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const role = await getRole();
  const orderId = String(formData.get('orderId') ?? '').trim();
  const intent = String(formData.get('intent') ?? 'draft');
  const channel = String(formData.get('channel') ?? '') as OrderChannel;
  const externalOrderRef = String(formData.get('externalOrderRef') ?? '');
  const customerId = String(formData.get('customerId') ?? '');
  const shipToAddress = String(formData.get('shipToAddress') ?? '');
  const billToAddress = String(formData.get('billToAddress') ?? '');

  let targetUrl: string | null = null;
  try {
    const items = parseDraftLines(formData);
    const payload = { channel, externalOrderRef, customerId, shipToAddress, billToAddress, items };
    const saved = orderId
      ? await updateDraftOrder(db(), role, orderId, payload)
      : await createDraftOrder(db(), role, payload);

    if (intent === 'confirm') {
      const confirmed = await confirmSalesOrder(db(), role, saved.orderId);
      revalidateOrderPaths(saved.orderCode);
      targetUrl = confirmed.ok
        ? `${orderUrl(saved.orderCode)}?notice=confirmed`
        : `${orderUrl(saved.orderCode)}?shortage=1`;
    } else {
      revalidateOrderPaths(saved.orderCode);
      targetUrl = `${orderUrl(saved.orderCode)}?notice=saved`;
    }
  } catch (error) {
    return toActionError(error);
  }
  redirect(targetUrl);
}

export async function confirmOrderAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const role = await getRole();
  const orderId = String(formData.get('orderId') ?? '').trim();

  let targetUrl: string | null = null;
  try {
    const result = await confirmSalesOrder(db(), role, orderId);
    revalidateOrderPaths(result.orderCode);
    if (!result.ok) {
      return {
        ok: false,
        message: 'Không đủ tồn khả dụng cho toàn đơn. Đơn giữ nguyên trạng thái Nháp và không cấp invoice.',
        shortages: result.shortages,
      };
    }
    targetUrl = `${orderUrl(result.orderCode)}?notice=confirmed`;
  } catch (error) {
    return toActionError(error);
  }
  redirect(targetUrl);
}

export async function startPackingAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const role = await getRole();
  const orderId = String(formData.get('orderId') ?? '').trim();

  let targetUrl: string | null = null;
  try {
    const result = await startPackingOrder(db(), role, orderId);
    revalidateOrderPaths(result.orderCode);
    targetUrl = `${orderUrl(result.orderCode)}?notice=packing`;
  } catch (error) {
    return toActionError(error);
  }
  redirect(targetUrl);
}

export async function dispatchOrderAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const role = await getRole();
  const orderId = String(formData.get('orderId') ?? '').trim();
  const carrierMethod = String(formData.get('carrierMethod') ?? '');
  const trackingCode = String(formData.get('trackingCode') ?? '');

  let targetUrl: string | null = null;
  try {
    const result = await dispatchSalesOrder(db(), role, orderId, { carrierMethod, trackingCode });
    revalidateOrderPaths(result.orderCode);
    revalidatePath(shipmentUrl(result.shipmentCode));
    targetUrl = result.alreadyDispatched
      ? `${orderUrl(result.orderCode)}?notice=already-dispatched`
      : `${orderUrl(result.orderCode)}?notice=dispatched`;
  } catch (error) {
    return toActionError(error);
  }
  redirect(targetUrl);
}

export async function completeOrderAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const role = await getRole();
  const orderId = String(formData.get('orderId') ?? '').trim();
  const shipmentCode = String(formData.get('shipmentCode') ?? '').trim();

  let targetUrl: string | null = null;
  try {
    const result = await completeSalesOrder(db(), role, orderId);
    revalidateOrderPaths(result.orderCode);
    if (shipmentCode) {
      revalidatePath(shipmentUrl(shipmentCode));
      targetUrl = `${shipmentUrl(shipmentCode)}?notice=completed`;
    } else {
      targetUrl = `${orderUrl(result.orderCode)}?notice=completed`;
    }
  } catch (error) {
    return toActionError(error);
  }
  redirect(targetUrl);
}
