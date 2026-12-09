export default function ReportsLoading() {
  return (
    <div className="detail-stack" aria-busy="true" aria-label="Đang tải báo cáo quản trị">
      <div className="page-head">
        <div className="page-head-main">
          <h1>Báo cáo quản trị</h1>
          <p>Đang tổng hợp số liệu từ PostgreSQL...</p>
        </div>
      </div>
      <section className="panel">
        <div className="panel-body">
          <p className="secondary">Đang tải dữ liệu báo cáo theo kỳ đã chọn.</p>
        </div>
      </section>
    </div>
  );
}
