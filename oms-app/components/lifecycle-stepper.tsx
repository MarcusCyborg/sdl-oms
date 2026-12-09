import { AlertTriangle, Check, X } from 'lucide-react';

type StepState = 'done' | 'current' | 'blocked' | 'cancelled' | 'upcoming';

type StepItem = {
  label: string;
  actor: string;
  state: StepState;
};

function StepperGrid({
  title,
  note,
  noteTone = 'default',
  steps,
}: {
  title: string;
  note: string;
  noteTone?: 'default' | 'warn' | 'danger';
  steps: StepItem[];
}) {
  return (
    <section className="panel stepper-panel" aria-label={title}>
      <div className="stepper-head">
        <span className="stepper-title">{title}</span>
        <span className={`stepper-note${noteTone !== 'default' ? ` ${noteTone}` : ''}`}>{note}</span>
      </div>
      <ol className="stepper-list">
        {steps.map((step, index) => {
          const itemClass =
            step.state === 'done'
              ? 'stepper-item is-done'
              : step.state === 'current'
                ? 'stepper-item is-current'
                : step.state === 'blocked'
                  ? 'stepper-item is-blocked'
                  : step.state === 'cancelled'
                    ? 'stepper-item is-cancelled'
                    : 'stepper-item';

          return (
            <li key={step.label} className={itemClass}>
              <span className="stepper-node" aria-hidden="true">
                {step.state === 'done' ? (
                  <Check size={13} strokeWidth={2.5} />
                ) : step.state === 'blocked' ? (
                  <AlertTriangle size={12} strokeWidth={2.4} />
                ) : step.state === 'cancelled' ? (
                  <X size={13} strokeWidth={2.5} />
                ) : (
                  index + 1
                )}
              </span>
              <span className="stepper-body">
                <span className="stepper-label">{step.label}</span>
                <span className="stepper-sub">{step.actor}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export function SalesOrderStepper({
  status,
  hasReservationShortage,
}: {
  status: string;
  hasReservationShortage: boolean;
}) {
  const stepDefs = [
    { label: 'Tạo nháp', actor: 'Sales' },
    { label: 'Xác nhận & giữ', actor: 'Sales' },
    { label: 'Soạn hàng', actor: 'Kho' },
    { label: 'Bàn giao xuất', actor: 'Kho' },
    { label: 'Giao thành công', actor: 'Kho' },
  ];

  let activeIdx = 0;
  let note = 'Bước tiếp theo: Sales kiểm tồn và xác nhận đơn.';
  let noteTone: 'default' | 'warn' | 'danger' = 'default';

  if (status === 'CONFIRMED') {
    activeIdx = 2;
    note = hasReservationShortage
      ? 'Đơn bị nhả giữ — Kho cần giữ bù trước khi soạn/bàn giao.'
      : 'Bước tiếp theo: Kho chuyển sang bước soạn hàng.';
    if (hasReservationShortage) noteTone = 'warn';
  } else if (status === 'PACKING') {
    activeIdx = 3;
    note = hasReservationShortage
      ? 'Chặn bàn giao — Kho cần giữ bù đủ lượng thiếu.'
      : 'Bước tiếp theo: Kho kiểm đủ giữ và bàn giao vận chuyển.';
    if (hasReservationShortage) noteTone = 'warn';
  } else if (status === 'SHIPPED') {
    activeIdx = 4;
    note = 'Bước tiếp theo: Kho xác nhận giao thành công hoặc ghi trả hàng.';
  } else if (status === 'COMPLETED' || status === 'RETURNED') {
    activeIdx = 5;
    if (status === 'RETURNED') {
      note = 'Đơn đã phát sinh phiếu trả hàng sau xuất.';
      noteTone = 'warn';
    } else {
      note = 'Chu trình giao hàng đã kết thúc trọn vẹn.';
    }
  } else if (status === 'CANCELLED') {
    activeIdx = -1;
    note = 'Đơn đã dừng trước khi bàn giao vận chuyển.';
    noteTone = 'danger';
  }

  const steps: StepItem[] = stepDefs.map((def, idx) => {
    if (status === 'CANCELLED') {
      if (idx === 0) return { ...def, state: 'done' };
      if (idx === 1) return { label: 'Dừng đơn hàng', actor: 'Sales hủy', state: 'cancelled' };
      return { ...def, state: 'upcoming' };
    }
    if (idx < activeIdx) return { ...def, state: 'done' };
    if (idx === activeIdx) {
      if (hasReservationShortage && (status === 'CONFIRMED' || status === 'PACKING')) {
        return { ...def, actor: 'Thiếu giữ — cần giữ bù', state: 'blocked' };
      }
      return { ...def, state: 'current' };
    }
    return { ...def, state: 'upcoming' };
  });

  return <StepperGrid title="Tiến trình đơn bán" note={note} noteTone={noteTone} steps={steps} />;
}

export function PurchaseOrderStepper({
  status,
  approvedBy,
  sentAt,
}: {
  status: string;
  approvedBy: string | null;
  sentAt: Date | string | null;
}) {
  const stepDefs = [
    { label: 'Lập đề nghị', actor: 'Kho' },
    { label: 'Quản lý duyệt', actor: 'Quản lý' },
    { label: 'Gửi NCC', actor: 'Kho' },
    { label: 'Nhập kho', actor: 'Kho' },
    { label: 'Kết thúc PO', actor: 'Hoàn thành' },
  ];

  let activeIdx = 0;
  let note = 'Bước tiếp theo: Kho hoàn thiện dòng hàng và trình duyệt.';
  let noteTone: 'default' | 'warn' | 'danger' = 'default';

  if (status === 'PENDING_APPROVAL' && !approvedBy) {
    activeIdx = 1;
    note = 'Bước tiếp theo: Quản lý duyệt hoặc trả sửa về bản nháp.';
  } else if (status === 'PENDING_APPROVAL' && approvedBy && !sentAt) {
    activeIdx = 2;
    note = 'Bước tiếp theo: Kho xác nhận đã gửi đơn cho nhà cung cấp.';
  } else if (status === 'OPEN') {
    activeIdx = 3;
    note = 'Đang tính hàng về · Kho ghi nhận phiếu nhập khi hàng tới.';
  } else if (status === 'PARTIALLY_RECEIVED') {
    activeIdx = 3;
    note = 'Đang nhận theo đợt · Có thể nhập tiếp hoặc đóng sớm PO.';
    noteTone = 'warn';
  } else if (status === 'CLOSED') {
    activeIdx = 5;
    note = 'Đơn mua đã hoàn tất nhập kho hoặc đóng sớm.';
  } else if (status === 'CANCELLED') {
    activeIdx = -1;
    note = 'Đề nghị mua đã dừng xử lý.';
    noteTone = 'danger';
  }

  const steps: StepItem[] = stepDefs.map((def, idx) => {
    if (status === 'CANCELLED') {
      if (idx === 0) return { ...def, state: 'done' };
      if (idx === 1) return { label: 'Dừng đơn mua', actor: 'Đã dừng', state: 'cancelled' };
      return { ...def, state: 'upcoming' };
    }
    if (idx < activeIdx) return { ...def, state: 'done' };
    if (idx === activeIdx) {
      if (status === 'PARTIALLY_RECEIVED' && idx === 3) {
        return { ...def, actor: 'Nhận hàng theo đợt', state: 'current' };
      }
      return { ...def, state: 'current' };
    }
    return { ...def, state: 'upcoming' };
  });

  return <StepperGrid title="Tiến trình đơn mua" note={note} noteTone={noteTone} steps={steps} />;
}
