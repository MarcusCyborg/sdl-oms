'use client';

export default function ReportsError({ reset }: { reset: () => void }) {
  return (
    <div className="panel" role="alert">
      <div className="panel-body">
        <h1>Không tải được báo cáo quản trị</h1>
        <p className="secondary">
          Truy vấn báo cáo từ PostgreSQL gặp sự cố. Số liệu không được thay thế bằng 0 để tránh hiểu nhầm.
        </p>
        <button type="button" className="retry" onClick={reset}>
          Thử lại
        </button>
      </div>
    </div>
  );
}
