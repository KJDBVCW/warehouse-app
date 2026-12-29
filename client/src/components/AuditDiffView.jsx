import { useState } from 'react';
import { Button, Space, Table, Tag, Typography } from 'antd';
import { CodeOutlined } from '@ant-design/icons';

const FIELD_LABELS = {
  docNo: 'Số chứng từ',
  doc_no: 'Số chứng từ',
  docType: 'Loại chứng từ',
  doc_type: 'Loại chứng từ',
  docDate: 'Ngày chứng từ',
  doc_date: 'Ngày chứng từ',
  postingDate: 'Ngày hạch toán',
  posting_date: 'Ngày hạch toán',
  expectedDate: 'Ngày dự kiến',
  status: 'Trạng thái',
  receiptStatus: 'Trạng thái nhận hàng',
  deliveryStatus: 'Trạng thái giao hàng',
  transferStatus: 'Trạng thái chuyển kho',
  reason: 'Lý do',
  note: 'Diễn giải',
  comment: 'Ý kiến / Lý do',
  version: 'Phiên bản',
  warehouseId: 'Mã kho (ID)',
  warehouseCode: 'Kho',
  destWarehouseId: 'Kho đến (ID)',
  destWarehouseCode: 'Kho đến',
  partnerId: 'Đối tác (ID)',
  partnerName: 'Đối tác',
  supplierId: 'Nhà cung cấp (ID)',
  customerId: 'Khách hàng (ID)',
  sourceType: 'Loại chứng từ nguồn',
  sourceId: 'Mã chứng từ nguồn',
  totalAmount: 'Tổng tiền',
  subtotal: 'Tiền hàng',
  taxTotal: 'Tiền thuế VAT',
  grandTotal: 'Tổng thanh toán',
  qty: 'Số lượng',
  qtyMilli: 'Số lượng',
  qty_milli: 'Số lượng',
  unitCost: 'Đơn giá',
  unitPrice: 'Đơn giá',
  amount: 'Thành tiền',
  lines: 'Chi tiết dòng hàng',
  rows: 'Các dòng bị ảnh hưởng',
  postingCount: 'Số lần ghi sổ',
  postingSeq: 'Lần ghi sổ',
  fullName: 'Họ tên',
  full_name: 'Họ tên',
  username: 'Tên đăng nhập',
  eventType: 'Loại sự kiện sổ kho',
  headSeq: 'Mốc chuỗi sổ kho',
  headHash: 'Mã băm đầu chuỗi',
  checkpointId: 'Mã Checkpoint',
  checkpointType: 'Loại Checkpoint',
  merkleRoot: 'Merkle Root',
  valid: 'Kết quả kiểm tra',
  totalEvents: 'Tổng số sự kiện',
  appendedCount: 'Số dòng nối thêm',
  newEventsSinceCheckpoint: 'Phát sinh mới sau mốc',
  issueTypes: 'Lỗi phát hiện',
  fileName: 'Tên tệp',
  name: 'Tên',
  code: 'Mã',
  year: 'Năm',
  month: 'Tháng',
  lockStatus: 'Trạng thái khóa kỳ',
  costingStatus: 'Trạng thái tính giá',
};

const VALUE_LABELS = {
  draft: 'Nháp',
  pending_l1: 'Chờ duyệt cấp 1',
  pending_l2: 'Chờ duyệt cấp 2',
  posted: 'Đã ghi sổ',
  approved: 'Đã duyệt',
  rejected: 'Từ chối',
  cancelled: 'Đã hủy',
  closed: 'Đã đóng',
  counting: 'Đang kiểm kê',
  active: 'Đang hoạt động',
  inactive: 'Ngừng theo dõi',
  locked: 'Đã khóa',
  open: 'Đang mở',
  costed: 'Đã tính giá',
  needs_recost: 'Cần tính giá lại',
  not_received: 'Chưa nhận',
  partial: 'Một phần',
  received: 'Đã nhận đủ',
  not_delivered: 'Chưa giao',
  delivered: 'Đã giao đủ',
  in_transit: 'Đang vận chuyển',
  discrepancy: 'Có chênh lệch',
  purchase: 'Mua hàng',
  sales: 'Bán hàng',
  other: 'Khác',
  relocate: 'Chuyển vị trí trong kho',
  transfer: 'Chuyển giữa hai kho',
  production_material: 'Cấp NVL sản xuất',
  production_finished: 'Nhập thành phẩm',
  stocktake_shortage: 'Xuất thiếu kiểm kê',
  stocktake_surplus: 'Nhập thừa kiểm kê',
  UNPOST_REVERSAL: 'Ghi dòng đảo (Bỏ ghi sổ)',
  COST_ADJUST: 'Điều chỉnh giá bình quân cuối kỳ',
  POST: 'Ghi sổ chứng từ',
  shift_end: 'Cuối ca',
  day_end: 'Cuối ngày',
  period_lock: 'Khóa kỳ',
  manual: 'Thủ công',
};

function parseJsonSafe(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function formatValue(key, val) {
  if (val === null || val === undefined || val === '') {
    return <Typography.Text type="secondary">—</Typography.Text>;
  }
  if (typeof val === 'boolean') {
    if (key === 'valid') {
      return <Tag color={val ? 'green' : 'red'}>{val ? 'Hợp lệ / Khớp' : 'Phát hiện lệch'}</Tag>;
    }
    return val ? 'Có' : 'Không';
  }
  if (typeof val === 'number') {
    if (key === 'qtyMilli' || key === 'qty_milli') {
      return (val / 1000).toLocaleString('vi-VN');
    }
    if (['totalAmount', 'subtotal', 'taxTotal', 'grandTotal', 'amount', 'unitCost', 'unitPrice'].includes(key)) {
      return `${val.toLocaleString('vi-VN')} ₫`;
    }
    if (key === 'version') return `v${val}`;
    return val.toLocaleString('vi-VN');
  }
  if (typeof val === 'string') {
    if (VALUE_LABELS[val]) return <Tag>{VALUE_LABELS[val]}</Tag>;
    if ((key === 'headHash' || key === 'merkleRoot' || key === 'fileHash') && val.length > 20) {
      return <code>{val.slice(0, 16)}…</code>;
    }
    return val;
  }
  if (Array.isArray(val)) {
    if (!val.length) return <Typography.Text type="secondary">Không có</Typography.Text>;
    if (typeof val[0] === 'string') return val.join(', ');
    if (key === 'lines') {
      return (
        <Space direction="vertical" size={2}>
          {val.slice(0, 5).map((l, i) => (
            <span key={i} style={{ fontSize: 12 }}>
              Dòng {l.lineNo ?? i + 1}: {l.itemCode || `Mã #${l.itemId ?? ''}`}
              {l.qty != null ? ` · SL ${l.qty}` : l.qtyMilli != null ? ` · SL ${l.qtyMilli / 1000}` : ''}
              {l.unitCost != null ? ` · Giá ${Number(l.unitCost).toLocaleString('vi-VN')} ₫` : ''}
            </span>
          ))}
          {val.length > 5 && <Typography.Text type="secondary">… và {val.length - 5} dòng khác</Typography.Text>}
        </Space>
      );
    }
    return `${val.length} mục`;
  }
  return Object.entries(val)
    .slice(0, 4)
    .map(([k, v]) => `${FIELD_LABELS[k] ?? k}: ${typeof v === 'object' ? '...' : v}`)
    .join(' · ');
}

function buildDiffRows(beforeObj, afterObj) {
  const b = beforeObj && typeof beforeObj === 'object' && !Array.isArray(beforeObj) ? beforeObj : {};
  const a = afterObj && typeof afterObj === 'object' && !Array.isArray(afterObj) ? afterObj : {};
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter(
    (k) => !['id', 'createdAt', 'created_at', 'updatedAt', 'updated_at', 'password_hash', 'passwordHash'].includes(k),
  );
  const rows = [];
  for (const key of keys) {
    const bv = b[key];
    const av = a[key];
    const changed = JSON.stringify(bv ?? null) !== JSON.stringify(av ?? null);
    if (!beforeObj || !afterObj || changed) {
      rows.push({
        key,
        label: FIELD_LABELS[key] ?? key,
        before: bv,
        after: av,
        changed: Boolean(beforeObj && afterObj && changed),
      });
    }
  }
  return rows;
}

/**
 * Hiển thị so sánh Trước → Sau bằng tiếng Việt dễ hiểu (kèm nút ẩn/hiện JSON kỹ thuật khi kiểm toán IT cần).
 */
export default function AuditDiffView({ beforeJson, afterJson }) {
  const [showRaw, setShowRaw] = useState(false);
  const beforeObj = parseJsonSafe(beforeJson);
  const afterObj = parseJsonSafe(afterJson);
  const diffRows = buildDiffRows(beforeObj, afterObj);

  const pretty = (raw) => {
    if (!raw) return null;
    try {
      return JSON.stringify(typeof raw === 'string' ? JSON.parse(raw) : raw, null, 2);
    } catch {
      return String(raw);
    }
  };

  return (
    <div>
      {diffRows.length > 0 ? (
        <Table
          size="small"
          pagination={false}
          rowKey="key"
          dataSource={diffRows}
          columns={[
            { title: 'Thông tin', dataIndex: 'label', width: 190, render: (v) => <strong>{v}</strong> },
            ...(beforeObj
              ? [{ title: 'Trước', dataIndex: 'before', render: (v, r) => formatValue(r.key, v) }]
              : []),
            ...(afterObj
              ? [{ title: 'Sau', dataIndex: 'after', render: (v, r) => formatValue(r.key, v) }]
              : []),
          ]}
        />
      ) : (
        <Typography.Text type="secondary">Không có thay đổi trường dữ liệu hiển thị.</Typography.Text>
      )}

      <div style={{ marginTop: 8 }}>
        <Button size="small" type="link" icon={<CodeOutlined />} style={{ padding: 0 }} onClick={() => setShowRaw((s) => !s)}>
          {showRaw ? 'Ẩn dữ liệu kỹ thuật (JSON)' : 'Xem dữ liệu kỹ thuật (JSON)'}
        </Button>
      </div>

      {showRaw && (
        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginTop: 6 }}>
          {beforeJson && (
            <div style={{ flex: 1, minWidth: 260 }}>
              <Typography.Text strong>Trước (JSON)</Typography.Text>
              <pre style={{ background: '#f6f8f9', padding: 8, borderRadius: 6, maxHeight: 240, overflow: 'auto', fontSize: 12 }}>
                {pretty(beforeJson)}
              </pre>
            </div>
          )}
          {afterJson && (
            <div style={{ flex: 1, minWidth: 260 }}>
              <Typography.Text strong>Sau (JSON)</Typography.Text>
              <pre style={{ background: '#f6f8f9', padding: 8, borderRadius: 6, maxHeight: 240, overflow: 'auto', fontSize: 12 }}>
                {pretty(afterJson)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
