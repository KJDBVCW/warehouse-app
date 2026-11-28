import { Empty, Space, Tooltip, Typography } from 'antd';
import { fmtMoney } from '../api/inventory.js';
import { fmtQty } from './catalog.jsx';

/**
 * Biểu đồ cột đôi Nhập – Xuất gọn nhẹ bằng SVG thuần (không cần thư viện chart nặng).
 * Hỗ trợ chế độ hiển thị theo Giá trị (VND) hoặc Số lượng.
 */
export default function MovementSvgChart({ series = [], metric = 'value', height = 220 }) {
  if (!series.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chưa có dữ liệu phát sinh trong khoảng chọn" />;

  const inKey = metric === 'qty' ? 'inQty' : 'inValue';
  const outKey = metric === 'qty' ? 'outQty' : 'outValue';
  const maxVal = Math.max(1, ...series.map((s) => Math.max(s[inKey] || 0, s[outKey] || 0)));
  const fmt = (v) => (metric === 'qty' ? fmtQty(v) : fmtMoney(v));

  const barAreaH = height - 42;
  const colW = Math.max(28, Math.floor(640 / series.length));
  const svgW = Math.max(540, series.length * colW + 24);

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
        <Space size={14}>
          <Space size={6}>
            <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: '#2a8c9c' }} />
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>Nhập kho</Typography.Text>
          </Space>
          <Space size={6}>
            <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: '#fa8c16' }} />
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>Xuất kho</Typography.Text>
          </Space>
        </Space>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <svg width={svgW} height={height} style={{ display: 'block', minWidth: '100%' }}>
          {[0.25, 0.5, 0.75, 1].map((r) => {
            const y = 10 + barAreaH * (1 - r);
            return <line key={r} x1={8} x2={svgW - 8} y1={y} y2={y} stroke="#f0f4f5" strokeWidth={1} />;
          })}
          <line x1={8} x2={svgW - 8} y1={10 + barAreaH} y2={10 + barAreaH} stroke="#d9e4e6" strokeWidth={1} />

          {series.map((pt, idx) => {
            const cx = 16 + idx * colW + colW / 2;
            const bw = Math.min(14, Math.max(6, Math.floor(colW * 0.32)));
            const inH = Math.round(((pt[inKey] || 0) / maxVal) * barAreaH);
            const outH = Math.round(((pt[outKey] || 0) / maxVal) * barAreaH);
            const showLabel = series.length <= 16 || idx % Math.ceil(series.length / 12) === 0 || idx === series.length - 1;
            return (
              <Tooltip
                key={pt.date}
                title={
                  <div style={{ fontSize: 12 }}>
                    <div><b>Ngày {pt.label}</b></div>
                    <div>Nhập: {fmt(pt[inKey] || 0)}</div>
                    <div>Xuất: {fmt(pt[outKey] || 0)}</div>
                  </div>
                }
              >
                <g style={{ cursor: 'pointer' }}>
                  <rect
                    x={cx - bw - 1.5}
                    y={10 + barAreaH - inH}
                    width={bw}
                    height={Math.max(inH, pt[inKey] > 0 ? 2 : 0)}
                    rx={2}
                    fill="#2a8c9c"
                  />
                  <rect
                    x={cx + 1.5}
                    y={10 + barAreaH - outH}
                    width={bw}
                    height={Math.max(outH, pt[outKey] > 0 ? 2 : 0)}
                    rx={2}
                    fill="#fa8c16"
                  />
                  {showLabel && (
                    <text x={cx} y={height - 10} textAnchor="middle" fontSize={10.5} fill="#8c8c8c">
                      {pt.label}
                    </text>
                  )}
                </g>
              </Tooltip>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
