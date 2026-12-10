'use server';

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { db } from '@/lib/db';
import {
  damageListUrl,
  damageUrl,
  orderUrl,
  poListUrl,
  poUrl,
  receiptUrl,
  returnListUrl,
  returnUrl,
  shipmentUrl,
  skuUrl,
} from '@/lib/format';
import { OmsBusinessError } from '@/lib/oms-common';
import {
  approvePurchaseOrder,
  closePurchaseOrderEarly,
  createPurchaseOrder,
  receiveGoodsReceipt,
  returnPurchaseOrderForRevision,
  sendPurchaseOrder,
  submitPurchaseOrder,
  updatePurchaseOrderDraft,
  type GoodsReceiptLineInput,
  type PurchaseOrderLineInput,
} from '@/lib/purchasing';
import {
  createDamageRecord,
  createSalesReturn,
  replenishOrderReservations,
  writeOffDamageRecord,
  writeOffSalesReturnDamaged,
  type SalesReturnLineInput,
} from '@/lib/returns-damage';
import { isRole, roleCookie } from '@/lib/roles';
import {
  cancelSalesOrder,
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
    revalidatePath('/', 'layout');
    revalidatePath('/catalogue');
    revalidatePath('/bao-cao');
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

function parseDatasetEpoch(formData: FormData): number | null {
  const raw = formData.get('datasetEpoch');
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const n = Number(raw.trim());
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function toActionError(error: unknown): ActionState {
  if (error instanceof OmsBusinessError) {
    return { ok: false, message: error.message };
  }
  console.error(error);
  return { ok: false, message: 'Không thể xử lý yêu cầu do lỗi dữ liệu hoặc hệ thống.' };
}

function revalidateOrderPaths(orderCode?: string, invoiceCode?: string | null) {
  revalidatePath('/', 'layout');
  revalidatePath('/');
  revalidatePath('/catalogue');
  revalidatePath('/bao-cao');
  revalidatePath('/don-ban');
  revalidatePath('/don-mua');
  revalidatePath(damageListUrl);
  revalidatePath(returnListUrl);
  if (orderCode) revalidatePath(orderUrl(orderCode));
  if (invoiceCode) revalidatePath(`/hoa-don/${encodeURIComponent(invoiceCode)}`);
}

function revalidatePurchasingPaths(poCode?: string, receiptCode?: string) {
  revalidatePath('/', 'layout');
  revalidatePath('/');
  revalidatePath('/catalogue');
  revalidatePath('/bao-cao');
  revalidatePath(poListUrl);
  revalidatePath('/phieu-nhap');
  revalidatePath('/don-ban');
  revalidatePath(damageListUrl);
  if (poCode) revalidatePath(poUrl(poCode));
  if (receiptCode) revalidatePath(receiptUrl(receiptCode));
}

function parsePoLines(formData: FormData): PurchaseOrderLineInput[] {
  const rawJson = formData.get('linesJson');
  if (typeof rawJson === 'string' && rawJson.trim()) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      throw new OmsBusinessError('INVALID_INPUT', 'Dữ liệu dòng đề nghị mua không hợp lệ.');
    }
    if (!Array.isArray(parsed)) throw new OmsBusinessError('INVALID_INPUT', 'Dữ liệu dòng đề nghị mua không hợp lệ.');
    return parsed.map((row: Record<string, unknown>) => ({
      productUnitId: String(row.productUnitId ?? ''),
      inputQty: Number(row.inputQty),
    }));
  }
  const unitIds = formData.getAll('productUnitId').map(String);
  const qtys = formData.getAll('inputQty').map(Number);
  return unitIds.map((productUnitId, index) => ({
    productUnitId,
    inputQty: qtys[index] ?? 0,
  }));
}

function parseReceiptLines(formData: FormData): GoodsReceiptLineInput[] {
  const rawJson = formData.get('linesJson');
  const parseRow = (poItemId: string, receivedUnitId: string, rawQty: unknown): GoodsReceiptLineInput | null => {
    const str = String(rawQty ?? '').trim();
    if (str === '' || str === '0') return null;
    const inputQty = Number(str);
    if (!Number.isSafeInteger(inputQty) || inputQty <= 0) {
      throw new OmsBusinessError('INVALID_INPUT', 'Số thực nhận phải là số nguyên dương (hoặc để 0 nếu chưa nhận dòng này).');
    }
    return { poItemId, receivedUnitId, inputQty };
  };

  if (typeof rawJson === 'string' && rawJson.trim()) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      throw new OmsBusinessError('INVALID_INPUT', 'Dữ liệu dòng nhận hàng không hợp lệ.');
    }
    if (!Array.isArray(parsed)) throw new OmsBusinessError('INVALID_INPUT', 'Dữ liệu dòng nhận hàng không hợp lệ.');
    const items: GoodsReceiptLineInput[] = [];
    for (const row of parsed as Array<Record<string, unknown>>) {
      const item = parseRow(String(row.poItemId ?? ''), String(row.receivedUnitId ?? ''), row.inputQty);
      if (item) items.push(item);
    }
    return items;
  }

  const poItemIds = formData.getAll('poItemId').map(String);
  const unitIds = formData.getAll('receivedUnitId').map(String);
  const rawQtys = formData.getAll('inputQty');
  const items: GoodsReceiptLineInput[] = [];
  for (let i = 0; i < poItemIds.length; i++) {
    const item = parseRow(poItemIds[i] ?? '', unitIds[i] ?? '', rawQtys[i]);
    if (item) items.push(item);
  }
  return items;
}

function parseReturnQty(raw: unknown, label: string): number {
  const str = String(raw ?? '').trim();
  if (str === '') return 0;
  const num = Number(str);
  if (!Number.isSafeInteger(num) || num < 0) {
    throw new OmsBusinessError('INVALID_INPUT', `${label} phải là số nguyên không âm.`);
  }
  return num;
}

function parseReturnLines(formData: FormData): SalesReturnLineInput[] {
  const rawJson = formData.get('linesJson');
  if (typeof rawJson === 'string' && rawJson.trim()) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      throw new OmsBusinessError('INVALID_INPUT', 'Dữ liệu dòng hàng trả không hợp lệ.');
    }
    if (!Array.isArray(parsed)) {
      throw new OmsBusinessError('INVALID_INPUT', 'Dữ liệu dòng hàng trả không hợp lệ.');
    }
    const items: SalesReturnLineInput[] = [];
    for (let i = 0; i < parsed.length; i++) {
      const row = parsed[i] as Record<string, unknown>;
      const sellableBaseQty = parseReturnQty(row.sellableBaseQty, `Số lượng tốt dòng ${i + 1}`);
      const damagedBaseQty = parseReturnQty(row.damagedBaseQty, `Số lượng hỏng dòng ${i + 1}`);
      if (sellableBaseQty === 0 && damagedBaseQty === 0) continue;
      items.push({
        shipmentItemId: String(row.shipmentItemId ?? ''),
        sellableBaseQty,
        damagedBaseQty,
        reason: typeof row.reason === 'string' ? row.reason : null,
      });
    }
    return items;
  }

  const shipmentItemIds = formData.getAll('shipmentItemId').map(String);
  const sellableRaw = formData.getAll('sellableBaseQty');
  const damagedRaw = formData.getAll('damagedBaseQty');
  const reasons = formData.getAll('reason').map(String);
  const items: SalesReturnLineInput[] = [];
  for (let i = 0; i < shipmentItemIds.length; i++) {
    const sellableBaseQty = parseReturnQty(sellableRaw[i], `Số lượng tốt dòng ${i + 1}`);
    const damagedBaseQty = parseReturnQty(damagedRaw[i], `Số lượng hỏng dòng ${i + 1}`);
    if (sellableBaseQty === 0 && damagedBaseQty === 0) continue;
    items.push({
      shipmentItemId: shipmentItemIds[i] ?? '',
      sellableBaseQty,
      damagedBaseQty,
      reason: reasons[i] ?? null,
    });
  }
  return items;
}

export async function saveOrderAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const role = await getRole();
  const txOptions = { expectedDatasetEpoch: parseDatasetEpoch(formData) };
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
      ? await updateDraftOrder(db(), role, orderId, payload, txOptions)
      : await createDraftOrder(db(), role, payload, txOptions);

    if (intent === 'confirm') {
      const confirmed = await confirmSalesOrder(db(), role, saved.orderId, txOptions);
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
  const txOptions = { expectedDatasetEpoch: parseDatasetEpoch(formData) };
  const orderId = String(formData.get('orderId') ?? '').trim();

  let targetUrl: string | null = null;
  try {
    const result = await confirmSalesOrder(db(), role, orderId, txOptions);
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
  const txOptions = { expectedDatasetEpoch: parseDatasetEpoch(formData) };
  const orderId = String(formData.get('orderId') ?? '').trim();

  let targetUrl: string | null = null;
  try {
    const result = await startPackingOrder(db(), role, orderId, txOptions);
    revalidateOrderPaths(result.orderCode);
    targetUrl = `${orderUrl(result.orderCode)}?notice=packing`;
  } catch (error) {
    return toActionError(error);
  }
  redirect(targetUrl);
}

export async function dispatchOrderAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const role = await getRole();
  const txOptions = { expectedDatasetEpoch: parseDatasetEpoch(formData) };
  const orderId = String(formData.get('orderId') ?? '').trim();
  const carrierMethod = String(formData.get('carrierMethod') ?? '');
  const trackingCode = String(formData.get('trackingCode') ?? '');

  let targetUrl: string | null = null;
  try {
    const result = await dispatchSalesOrder(db(), role, orderId, { carrierMethod, trackingCode }, txOptions);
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
  const txOptions = { expectedDatasetEpoch: parseDatasetEpoch(formData) };
  const orderId = String(formData.get('orderId') ?? '').trim();
  const shipmentCode = String(formData.get('shipmentCode') ?? '').trim();

  let targetUrl: string | null = null;
  try {
    const result = await completeSalesOrder(db(), role, orderId, txOptions);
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

export async function cancelOrderAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const role = await getRole();
  const txOptions = { expectedDatasetEpoch: parseDatasetEpoch(formData) };
  const orderId = String(formData.get('orderId') ?? '').trim();

  let targetUrl: string | null = null;
  try {
    const result = await cancelSalesOrder(db(), role, orderId, txOptions);
    revalidateOrderPaths(result.orderCode, result.invoiceCode);
    targetUrl = result.alreadyCancelled
      ? `${orderUrl(result.orderCode)}?notice=already-cancelled`
      : `${orderUrl(result.orderCode)}?notice=cancelled`;
  } catch (error) {
    return toActionError(error);
  }
  redirect(targetUrl);
}

export async function savePurchaseOrderAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const role = await getRole();
  const txOptions = { expectedDatasetEpoch: parseDatasetEpoch(formData) };
  const poId = String(formData.get('poId') ?? '').trim();
  const intent = String(formData.get('intent') ?? 'draft');
  const supplierId = String(formData.get('supplierId') ?? '');
  const reason = String(formData.get('reason') ?? '');

  let targetUrl: string | null = null;
  try {
    const items = parsePoLines(formData);
    const payload = { supplierId, reason, items };
    const saved = poId
      ? await updatePurchaseOrderDraft(db(), role, poId, payload, txOptions)
      : await createPurchaseOrder(db(), role, payload, txOptions);

    if (intent === 'submit') {
      await submitPurchaseOrder(db(), role, saved.poId, txOptions);
      revalidatePurchasingPaths(saved.poCode);
      targetUrl = `${poUrl(saved.poCode)}?notice=submitted`;
    } else {
      revalidatePurchasingPaths(saved.poCode);
      targetUrl = `${poUrl(saved.poCode)}?notice=saved`;
    }
  } catch (error) {
    return toActionError(error);
  }
  redirect(targetUrl);
}

export async function submitPurchaseOrderAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const role = await getRole();
  const txOptions = { expectedDatasetEpoch: parseDatasetEpoch(formData) };
  const poId = String(formData.get('poId') ?? '').trim();

  let targetUrl: string | null = null;
  try {
    const result = await submitPurchaseOrder(db(), role, poId, txOptions);
    revalidatePurchasingPaths(result.poCode);
    targetUrl = `${poUrl(result.poCode)}?notice=submitted`;
  } catch (error) {
    return toActionError(error);
  }
  redirect(targetUrl);
}

export async function returnPurchaseOrderAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const role = await getRole();
  const txOptions = { expectedDatasetEpoch: parseDatasetEpoch(formData) };
  const poId = String(formData.get('poId') ?? '').trim();
  const reviewNote = String(formData.get('reviewNote') ?? '');

  let targetUrl: string | null = null;
  try {
    const result = await returnPurchaseOrderForRevision(db(), role, poId, reviewNote, txOptions);
    revalidatePurchasingPaths(result.poCode);
    targetUrl = `${poUrl(result.poCode)}?notice=returned`;
  } catch (error) {
    return toActionError(error);
  }
  redirect(targetUrl);
}

export async function approvePurchaseOrderAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const role = await getRole();
  const txOptions = { expectedDatasetEpoch: parseDatasetEpoch(formData) };
  const poId = String(formData.get('poId') ?? '').trim();
  const reviewNote = String(formData.get('reviewNote') ?? '');

  let targetUrl: string | null = null;
  try {
    const result = await approvePurchaseOrder(db(), role, poId, reviewNote, txOptions);
    revalidatePurchasingPaths(result.poCode);
    targetUrl = `${poUrl(result.poCode)}?notice=${result.alreadyApproved ? 'already-approved' : 'approved'}`;
  } catch (error) {
    return toActionError(error);
  }
  redirect(targetUrl);
}

export async function sendPurchaseOrderAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const role = await getRole();
  const txOptions = { expectedDatasetEpoch: parseDatasetEpoch(formData) };
  const poId = String(formData.get('poId') ?? '').trim();

  let targetUrl: string | null = null;
  try {
    const result = await sendPurchaseOrder(db(), role, poId, txOptions);
    revalidatePurchasingPaths(result.poCode);
    targetUrl = `${poUrl(result.poCode)}?notice=${result.alreadySent ? 'already-sent' : 'sent'}`;
  } catch (error) {
    return toActionError(error);
  }
  redirect(targetUrl);
}

export async function receiveGoodsReceiptAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const role = await getRole();
  const txOptions = { expectedDatasetEpoch: parseDatasetEpoch(formData) };
  const poId = String(formData.get('poId') ?? '').trim();
  const idempotencyKey = String(formData.get('idempotencyKey') ?? '').trim();
  const note = String(formData.get('note') ?? '');

  let targetUrl: string | null = null;
  try {
    const items = parseReceiptLines(formData);
    const result = await receiveGoodsReceipt(db(), role, poId, { idempotencyKey, note, items }, txOptions);
    revalidatePurchasingPaths(result.poCode, result.receiptCode);
    targetUrl = `${poUrl(result.poCode)}?notice=${result.alreadyRecorded ? 'already-received' : 'received'}&receipt=${encodeURIComponent(result.receiptCode)}`;
  } catch (error) {
    return toActionError(error);
  }
  redirect(targetUrl);
}

export async function closePurchaseOrderAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const role = await getRole();
  const txOptions = { expectedDatasetEpoch: parseDatasetEpoch(formData) };
  const poId = String(formData.get('poId') ?? '').trim();

  let targetUrl: string | null = null;
  try {
    const result = await closePurchaseOrderEarly(db(), role, poId, txOptions);
    revalidatePurchasingPaths(result.poCode);
    targetUrl = `${poUrl(result.poCode)}?notice=${result.alreadyClosed ? 'already-closed' : 'closed'}`;
  } catch (error) {
    return toActionError(error);
  }
  redirect(targetUrl);
}

export async function createSalesReturnAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const role = await getRole();
  const txOptions = { expectedDatasetEpoch: parseDatasetEpoch(formData) };
  const shipmentId = String(formData.get('shipmentId') ?? '').trim();
  const idempotencyKey = String(formData.get('idempotencyKey') ?? '').trim();
  const note = String(formData.get('note') ?? '');

  let targetUrl: string | null = null;
  try {
    const items = parseReturnLines(formData);
    const result = await createSalesReturn(db(), role, shipmentId, { idempotencyKey, note, items }, txOptions);
    revalidateOrderPaths(result.orderCode);
    revalidatePath(shipmentUrl(result.shipmentCode));
    revalidatePath(returnUrl(result.returnCode));
    targetUrl = `${returnUrl(result.returnCode)}?notice=${result.alreadyRecorded ? 'already-returned' : 'created'}`;
  } catch (error) {
    return toActionError(error);
  }
  redirect(targetUrl);
}

export async function writeOffSalesReturnDamagedAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const role = await getRole();
  const txOptions = { expectedDatasetEpoch: parseDatasetEpoch(formData) };
  const returnId = String(formData.get('returnId') ?? '').trim();
  const note = String(formData.get('note') ?? '');

  let targetUrl: string | null = null;
  try {
    const result = await writeOffSalesReturnDamaged(db(), role, returnId, note, txOptions);
    revalidatePath('/', 'layout');
    revalidatePath('/');
    revalidatePath('/catalogue');
    revalidatePath('/bao-cao');
    revalidatePath(damageListUrl);
    revalidatePath(returnListUrl);
    revalidatePath(returnUrl(result.returnCode));
    for (const item of result.settledByProduct) {
      revalidatePath(skuUrl(item.sku));
    }
    targetUrl = `${returnUrl(result.returnCode)}?notice=${result.alreadyWrittenOff ? 'already-settled' : 'settled'}`;
  } catch (error) {
    return toActionError(error);
  }
  redirect(targetUrl);
}

export async function createDamageRecordAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const role = await getRole();
  const txOptions = { expectedDatasetEpoch: parseDatasetEpoch(formData) };
  const productId = String(formData.get('productId') ?? '').trim();
  const qtyBase = Number(formData.get('qtyBase'));
  const reason = String(formData.get('reason') ?? '');
  const idempotencyKey = String(formData.get('idempotencyKey') ?? '').trim();

  let targetUrl: string | null = null;
  try {
    const result = await createDamageRecord(db(), role, { productId, qtyBase, reason, idempotencyKey }, txOptions);
    revalidatePath('/', 'layout');
    revalidatePath('/');
    revalidatePath('/catalogue');
    revalidatePath('/bao-cao');
    revalidatePath('/don-ban');
    revalidatePath(damageListUrl);
    revalidatePath(damageUrl(result.damageCode));
    revalidatePath(skuUrl(result.sku));
    for (const rel of result.releasedLines) {
      revalidatePath(orderUrl(rel.orderCode));
    }
    targetUrl = `${damageUrl(result.damageCode)}?notice=${result.alreadyRecorded ? 'already-recorded' : 'created'}`;
  } catch (error) {
    return toActionError(error);
  }
  redirect(targetUrl);
}

export async function writeOffDamageRecordAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const role = await getRole();
  const txOptions = { expectedDatasetEpoch: parseDatasetEpoch(formData) };
  const damageId = String(formData.get('damageId') ?? '').trim();
  const resolutionNote = String(formData.get('resolutionNote') ?? '');

  let targetUrl: string | null = null;
  try {
    const result = await writeOffDamageRecord(db(), role, damageId, resolutionNote, txOptions);
    revalidatePath('/', 'layout');
    revalidatePath('/');
    revalidatePath('/catalogue');
    revalidatePath('/bao-cao');
    revalidatePath('/don-ban');
    revalidatePath(damageListUrl);
    revalidatePath(damageUrl(result.damageCode));
    revalidatePath(skuUrl(result.sku));
    targetUrl = `${damageUrl(result.damageCode)}?notice=${result.alreadyWrittenOff ? 'already-written-off' : 'written-off'}`;
  } catch (error) {
    return toActionError(error);
  }
  redirect(targetUrl);
}

export async function replenishOrderAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const role = await getRole();
  const txOptions = { expectedDatasetEpoch: parseDatasetEpoch(formData) };
  const orderId = String(formData.get('orderId') ?? '').trim();

  let targetUrl: string | null = null;
  try {
    const result = await replenishOrderReservations(db(), role, orderId, txOptions);
    revalidateOrderPaths(result.orderCode);
    for (const line of result.addedByLine) {
      revalidatePath(skuUrl(line.sku));
    }
    const notice = result.alreadySatisfied
      ? 'already-replenished'
      : result.remainingShortages.length > 0
        ? 'replenished-partial'
        : 'replenished';
    targetUrl = `${orderUrl(result.orderCode)}?notice=${notice}`;
  } catch (error) {
    return toActionError(error);
  }
  redirect(targetUrl);
}
