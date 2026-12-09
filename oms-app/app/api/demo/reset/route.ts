import { revalidatePath } from 'next/cache';
import { NextResponse, type NextRequest } from 'next/server';
import { assertSameOriginCsrf, requireManagerResetActor } from '@/lib/demo-reset/auth';
import { executeDemoReset, getResetAuditByRequestId } from '@/lib/demo-reset/service';
import { OmsBusinessError } from '@/lib/oms-common';

export const dynamic = 'force-dynamic';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function noStoreJson(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: {
      'Cache-Control': 'no-store, private',
      Vary: 'Cookie',
    },
  });
}

export async function GET(request: NextRequest) {
  const auth = await requireManagerResetActor();
  if (!auth.ok) {
    return noStoreJson({ ok: false, errorCode: 'FORBIDDEN_ROLE', message: auth.message }, 403);
  }

  const requestId = request.nextUrl.searchParams.get('requestId')?.trim() ?? '';
  if (!requestId) {
    return noStoreJson(
      {
        ok: false,
        errorCode: 'METHOD_NOT_ALLOWED',
        message: 'Không hỗ trợ khôi phục dữ liệu qua GET hoặc tham số URL. Chỉ chấp nhận POST cùng nguồn.',
      },
      405,
    );
  }
  if (!UUID_PATTERN.test(requestId)) {
    return noStoreJson({ ok: false, errorCode: 'INVALID_REQUEST_ID', message: 'Mã requestId không hợp lệ.' }, 400);
  }

  try {
    const audit = await getResetAuditByRequestId(requestId);
    if (!audit) {
      return noStoreJson(
        { ok: false, errorCode: 'NOT_FOUND', message: 'Chưa tìm thấy bản ghi khôi phục cho mã yêu cầu này.' },
        404,
      );
    }
    return noStoreJson({ ok: true, audit }, 200);
  } catch (error) {
    const message = error instanceof OmsBusinessError ? error.message : 'Không tra cứu được trạng thái khôi phục.';
    return noStoreJson({ ok: false, errorCode: 'LOOKUP_FAILED', message }, 500);
  }
}

export async function POST(request: NextRequest) {
  const csrf = assertSameOriginCsrf(request);
  if (!csrf.ok) {
    return noStoreJson({ ok: false, errorCode: 'CSRF_REJECTED', message: csrf.message }, 403);
  }

  const auth = await requireManagerResetActor();
  if (!auth.ok) {
    return noStoreJson({ ok: false, errorCode: 'FORBIDDEN_ROLE', message: auth.message }, 403);
  }

  let body: { requestId?: unknown };
  try {
    body = (await request.json()) as { requestId?: unknown };
  } catch {
    return noStoreJson({ ok: false, errorCode: 'INVALID_JSON', message: 'Nội dung yêu cầu không hợp lệ.' }, 400);
  }

  const requestId = typeof body.requestId === 'string' ? body.requestId.trim() : '';
  if (!UUID_PATTERN.test(requestId)) {
    return noStoreJson(
      { ok: false, errorCode: 'INVALID_REQUEST_ID', message: 'Thiếu hoặc sai mã requestId (UUID).' },
      400,
    );
  }

  const result = await executeDemoReset({ requestId, actor: auth.actor });

  if (result.ok) {
    revalidatePath('/', 'layout');
    revalidatePath('/');
    revalidatePath('/bao-cao');
    revalidatePath('/don-mua');
    revalidatePath('/don-ban');
    revalidatePath('/phieu-nhap');
    revalidatePath('/hang-hong');
    revalidatePath('/cong-cu-demo');
    return noStoreJson(result, 200);
  }

  const status =
    result.status === 'IN_PROGRESS'
      ? 202
      : result.status === 'REJECTED'
        ? 403
        : 500;
  return noStoreJson(result, status);
}
