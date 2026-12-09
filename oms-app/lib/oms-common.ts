import type { Pool, PoolClient } from 'pg';
import type { Role } from './roles';

export class OmsBusinessError extends Error {
  code: string;
  details?: unknown;
  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'OmsBusinessError';
    this.code = code;
    this.details = details;
  }
}

export async function withTransaction<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

const documentSequences = {
  SO: 'sales_order_code_seq',
  INV: 'invoice_code_seq',
  SHP: 'shipment_code_seq',
  PO: 'purchase_order_code_seq',
  GR: 'goods_receipt_code_seq',
  DMG: 'damage_record_code_seq',
  RET: 'sales_return_code_seq',
} as const;

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function assertUuid(value: string | undefined | null, label: string): string {
  const trimmed = value?.trim() ?? '';
  if (!uuidPattern.test(trimmed)) {
    throw new OmsBusinessError('INVALID_INPUT', `${label} không hợp lệ.`);
  }
  return trimmed;
}

export async function nextDocumentCode(client: PoolClient, prefix: keyof typeof documentSequences) {
  const { rows: [{ suffix }] } = await client.query<{ suffix: string }>(
    'SELECT nextval($1::regclass)::text AS suffix',
    [documentSequences[prefix]],
  );
  return `${prefix}-${suffix.padStart(4, '0')}`;
}

export async function resolveActorUserId(client: PoolClient, role: Role): Promise<string> {
  const { rows: [user] } = await client.query<{ id: string }>(
    'SELECT id FROM users WHERE role = $1 ORDER BY email LIMIT 1',
    [role],
  );
  if (!user) throw new OmsBusinessError('INVALID_INPUT', `Không tìm thấy tài khoản đại diện cho vai trò ${role}.`);
  return user.id;
}
