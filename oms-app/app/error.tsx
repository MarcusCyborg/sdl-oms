'use client';

export default function ErrorPage({ reset }: { reset: () => void }) {
  return <div className="page-head" role="alert"><h1>Chưa tải được dữ liệu</h1><p>Kiểm tra PostgreSQL demo đang chạy, rồi thử lại.</p><button className="retry" onClick={reset}>Thử lại</button></div>;
}
