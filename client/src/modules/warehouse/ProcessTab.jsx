import { useState } from 'react';
import { Card, Tag, Tooltip, Typography } from 'antd';
import {
  AppstoreAddOutlined,
  AuditOutlined,
  CalculatorOutlined,
  DatabaseOutlined,
  ExportOutlined,
  ImportOutlined,
  ScheduleOutlined,
  SwapOutlined,
} from '@ant-design/icons';
import { useCan } from '../../auth/usePermission.js';
import InventoryDocModal from './InventoryDocModal.jsx';
import ProductionOrderModal from './ProductionOrderModal.jsx';
import StocktakeModal from './StocktakeModal.jsx';

/**
 * MH14 – Trang Quy trình nghiệp vụ kho dạng SƠ ĐỒ (không đánh số bước):
 * các nghiệp vụ xoay quanh "Tồn kho", mũi tên thể hiện quan hệ, không phải thứ tự bắt buộc.
 * Toạ độ theo khung vẽ cố định 1000 × 560 (ưu tiên máy tính; màn hình hẹp thì cuộn ngang).
 */
const W = 1000;
const H = 560;
const NODE_W = 184;
const NODE_H = 96;

const NODES = [
  {
    key: 'KK',
    x: 110,
    y: 80,
    title: 'Kiểm kê',
    desc: 'Chụp tồn, đếm thực tế, tự sinh phiếu thừa / thiếu',
    fn: 'STOCKTAKE',
    color: '#eb2f96',
    Icon: AuditOutlined,
  },
  {
    key: 'CK',
    x: 390,
    y: 80,
    title: 'Chuyển kho',
    desc: 'Giữa hai kho (đang vận chuyển) hoặc giữa các ô',
    fn: 'INV_TRANSFER',
    color: '#13c2c2',
    Icon: SwapOutlined,
  },
  {
    key: 'LR',
    x: 610,
    y: 80,
    title: 'Lắp ráp, tháo dỡ',
    desc: 'Đóng bộ / tách bộ trong một phiếu',
    fn: 'INV_ASSEMBLY',
    color: '#722ed1',
    Icon: AppstoreAddOutlined,
  },
  {
    key: 'COSTING',
    x: 890,
    y: 80,
    title: 'Tính giá xuất kho',
    desc: 'Bình quân gia quyền cuối kỳ',
    fn: 'COSTING',
    phaseLocked: 'Sẽ có ở GĐ6',
    color: '#8c8c8c',
    Icon: CalculatorOutlined,
  },
  {
    key: 'NK',
    x: 110,
    y: 280,
    title: 'Nhập kho',
    desc: 'Mua hàng, thành phẩm, phế liệu, trả lại… gợi ý Putaway',
    fn: 'INV_RECEIPT',
    color: '#52c41a',
    Icon: ImportOutlined,
  },
  {
    key: 'XK',
    x: 890,
    y: 280,
    title: 'Xuất kho',
    desc: 'Bán hàng, NVL sản xuất, trả NCC, hủy… gợi ý FEFO',
    fn: 'INV_ISSUE',
    color: '#fa541c',
    Icon: ExportOutlined,
  },
  {
    key: 'LSX',
    x: 500,
    y: 480,
    title: 'Lệnh sản xuất',
    desc: 'Theo định mức; sinh phiếu xuất NVL, nhập thành phẩm',
    fn: 'PRODUCTION_ORDER',
    color: '#1677ff',
    Icon: ScheduleOutlined,
  },
];

/** Các mũi tên quan hệ: d = đường SVG, both = 2 chiều, dashed = định kỳ / điều chỉnh. */
const EDGES = [
  { d: 'M202,280 L422,280', label: 'tăng tồn', lx: 312, ly: 268 },
  { d: 'M578,280 L798,280', label: 'giảm tồn', lx: 688, ly: 268 },
  { d: 'M405,128 L468,244', both: true, label: 'giữa kho / ô', lx: 350, ly: 152 },
  { d: 'M595,128 L532,244', both: true, label: 'thành phần ↔ bộ', lx: 652, ly: 152 },
  { d: 'M202,112 L438,256', dashed: true, both: true, label: 'điều chỉnh thừa / thiếu', lx: 236, ly: 204 },
  { d: 'M562,256 L798,112', dashed: true, label: 'cuối kỳ', lx: 744, ly: 186 },
  { d: 'M408,480 C250,480 110,440 110,330', label: 'nhập thành phẩm, phế liệu, NVL thừa', lx: 196, ly: 498 },
  { d: 'M592,480 C750,480 890,440 890,330', label: 'xuất NVL', lx: 820, ly: 498 },
];

function DiagramNode({ node, allowed, onOpen }) {
  const { Icon } = node;
  const tip = node.phaseLocked
    ? node.phaseLocked
    : allowed
      ? `Bấm để lập mới ${node.title.toLowerCase()}`
      : 'Bạn không có quyền lập mới chứng từ này';
  return (
    <Tooltip title={tip}>
      <div
        role="button"
        tabIndex={allowed ? 0 : -1}
        aria-disabled={!allowed}
        onClick={() => allowed && onOpen(node.key)}
        onKeyDown={(e) => allowed && (e.key === 'Enter' || e.key === ' ') && onOpen(node.key)}
        className="process-node"
        style={{
          position: 'absolute',
          left: node.x - NODE_W / 2,
          top: node.y - NODE_H / 2,
          width: NODE_W,
          height: NODE_H,
          boxSizing: 'border-box',
          padding: '8px 10px',
          background: '#fff',
          border: `1px solid ${allowed ? node.color : '#f0f0f0'}`,
          borderTop: `3px solid ${allowed ? node.color : '#d9d9d9'}`,
          borderRadius: 8,
          opacity: allowed ? 1 : 0.5,
          cursor: allowed ? 'pointer' : 'not-allowed',
          textAlign: 'center',
          boxShadow: allowed ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
          transition: 'box-shadow .2s',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
          <Icon style={{ fontSize: 20, color: node.color }} />
          <Typography.Text strong>{node.title}</Typography.Text>
        </div>
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, margin: '4px 0 0', lineHeight: 1.35 }}>
          {node.desc}
        </Typography.Paragraph>
        {node.phaseLocked && (
          <Tag style={{ position: 'absolute', top: -11, right: 6, margin: 0, fontSize: 11 }}>{node.phaseLocked}</Tag>
        )}
      </div>
    </Tooltip>
  );
}

export default function ProcessTab() {
  const { can } = useCan();
  const [openKey, setOpenKey] = useState(null);

  return (
    <Card title="Quy trình nghiệp vụ kho">
      <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
        Sơ đồ thể hiện quan hệ giữa các nghiệp vụ quanh tồn kho, không phải thứ tự bắt buộc. Bấm vào một nghiệp vụ để lập
        chứng từ mới; ô bị mờ khi tài khoản chưa có quyền lập mới hoặc chức năng thuộc giai đoạn sau. Nét đứt là nghiệp vụ
        định kỳ / điều chỉnh.
      </Typography.Paragraph>

      <div style={{ overflowX: 'auto' }}>
        <div style={{ position: 'relative', width: W, height: H, margin: '0 auto' }}>
          <svg width={W} height={H} style={{ position: 'absolute', inset: 0 }} aria-hidden="true">
            <defs>
              <marker id="process-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0,0 L10,5 L0,10 z" fill="#8c8c8c" />
              </marker>
            </defs>
            {EDGES.map((e) => (
              <g key={e.d}>
                <path
                  d={e.d}
                  fill="none"
                  stroke="#bfbfbf"
                  strokeWidth={1.6}
                  strokeDasharray={e.dashed ? '6 5' : undefined}
                  markerEnd="url(#process-arrow)"
                  markerStart={e.both ? 'url(#process-arrow)' : undefined}
                />
                <text x={e.lx} y={e.ly} fontSize={12} fill="#8c8c8c" textAnchor="middle">
                  {e.label}
                </text>
              </g>
            ))}
            {/* Trung tâm: Tồn kho */}
            <ellipse cx={500} cy={280} rx={78} ry={40} fill="#f5f5f5" stroke="#d9d9d9" />
          </svg>

          <div
            style={{
              position: 'absolute',
              left: 500 - 78,
              top: 280 - 40,
              width: 156,
              height: 80,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              pointerEvents: 'none',
            }}
          >
            <DatabaseOutlined style={{ fontSize: 18, color: '#595959' }} />
            <Typography.Text strong>Tồn kho</Typography.Text>
            <Typography.Text type="secondary" style={{ fontSize: 11 }}>
              theo kho, ô, lô
            </Typography.Text>
          </div>

          {NODES.map((n) => (
            <DiagramNode key={n.key} node={n} allowed={!n.phaseLocked && can(n.fn, 'create')} onOpen={setOpenKey} />
          ))}
        </div>
      </div>

      {['NK', 'XK', 'CK', 'LR'].includes(openKey) && (
        <InventoryDocModal docType={openKey} docId={null} open onClose={() => setOpenKey(null)} />
      )}
      {openKey === 'LSX' && <ProductionOrderModal orderId={null} open onClose={() => setOpenKey(null)} />}
      {openKey === 'KK' && <StocktakeModal stocktakeId={null} open onClose={() => setOpenKey(null)} />}
    </Card>
  );
}
