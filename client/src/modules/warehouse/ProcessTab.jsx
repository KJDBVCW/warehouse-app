import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, Drawer, Tooltip, Typography } from 'antd';
import {
  AppstoreAddOutlined,
  AuditOutlined,
  CalculatorOutlined,
  ColumnWidthOutlined,
  ExportOutlined,
  HomeOutlined,
  ImportOutlined,
  InboxOutlined,
  ScheduleOutlined,
  SettingOutlined,
  SwapOutlined,
  ToolOutlined,
} from '@ant-design/icons';
import { useCan } from '../../auth/usePermission.js';
import InventoryDocModal from './InventoryDocModal.jsx';
import ProductionOrderModal from './ProductionOrderModal.jsx';
import StocktakeModal from './StocktakeModal.jsx';
import CostingTab from './CostingTab.jsx';

/**
 * MH14 – Trang Quy trình: sơ đồ nghiệp vụ kho dạng trục (không đánh số bước).
 * Lệnh sản xuất và Lắp ráp/tháo dỡ là nguồn phát sinh (ngoặc bên trái) đổ vào trục nghiệp vụ kho;
 * các nghiệp vụ nằm hai bên trục, không theo thứ tự bắt buộc.
 * Khung vẽ cố định 860 × 400 (ưu tiên máy tính; màn hình hẹp thì cuộn ngang).
 */
const W = 860;
const H = 400;
const AXIS_Y = 215;
const TILE = 56;
const GREEN = '#3b6d11';

const NODES = [
  { key: 'LSX', x: 110, y: 70, title: 'Lệnh sản xuất', fn: 'PRODUCTION_ORDER', Icon: ScheduleOutlined },
  { key: 'LR', x: 110, y: 290, title: 'Lắp ráp, tháo dỡ', fn: 'INV_ASSEMBLY', Icon: AppstoreAddOutlined },
  { key: 'XK', x: 360, y: 70, title: 'Xuất kho', fn: 'INV_ISSUE', Icon: ExportOutlined, tick: 'up' },
  { key: 'CK', x: 530, y: 70, title: 'Chuyển kho', fn: 'INV_TRANSFER', Icon: SwapOutlined, tick: 'up' },
  { key: 'NK', x: 400, y: 290, title: 'Nhập kho', fn: 'INV_RECEIPT', Icon: ImportOutlined, tick: 'down' },
  {
    key: 'COSTING',
    x: 570,
    y: 290,
    title: 'Tính giá xuất kho',
    fn: 'COSTING',
    action: 'run',
    Icon: CalculatorOutlined,
    tick: 'down',
  },
  { key: 'KK', x: 740, y: 290, title: 'Kiểm kê', fn: 'STOCKTAKE', Icon: AuditOutlined, tick: 'down' },
];

const SHORTCUTS = [
  { key: 'wh', label: 'Kho', Icon: HomeOutlined, to: '/catalog/warehouses', fn: 'CAT_WAREHOUSE' },
  { key: 'items', label: 'Vật tư hàng hóa', Icon: InboxOutlined, to: '/catalog/items', fn: 'CAT_ITEM' },
  { key: 'units', label: 'Đơn vị tính', Icon: ColumnWidthOutlined, to: '/catalog/units', fn: 'CAT_UNIT' },
  { key: 'tools', label: 'Tiện ích', Icon: ToolOutlined, empty: true },
  { key: 'options', label: 'Tùy chọn', Icon: SettingOutlined, empty: true },
];

function ProcessNode({ node, allowed, onOpen }) {
  const { Icon } = node;
  const tip = node.phaseLocked
    ? node.phaseLocked
    : allowed
      ? node.key === 'COSTING'
        ? 'Mở màn hình tính giá xuất kho'
        : `Lập mới: ${node.title.toLowerCase()}`
      : 'Bạn không có quyền thực hiện nghiệp vụ này';
  return (
    <Tooltip title={tip}>
      <div
        role="button"
        tabIndex={allowed ? 0 : -1}
        aria-disabled={!allowed}
        className="process-node"
        onClick={() => allowed && onOpen(node.key)}
        onKeyDown={(e) => allowed && (e.key === 'Enter' || e.key === ' ') && onOpen(node.key)}
        style={{
          position: 'absolute',
          left: node.x - 60,
          top: node.y - TILE / 2,
          width: 120,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          cursor: allowed ? 'pointer' : 'not-allowed',
          opacity: allowed ? 1 : 0.5,
        }}
      >
        <div
          className="process-tile"
          style={{
            width: TILE,
            height: TILE,
            borderRadius: 12,
            border: `1.5px solid ${allowed ? GREEN : '#bfbfbf'}`,
            background: '#fff',
            display: 'grid',
            placeItems: 'center',
            transition: 'background .15s',
          }}
        >
          <Icon style={{ fontSize: 26, color: allowed ? GREEN : '#bfbfbf' }} />
        </div>
        <Typography.Text style={{ marginTop: 6, textAlign: 'center', lineHeight: 1.3 }}>{node.title}</Typography.Text>
        {node.phaseLocked && (
          <Typography.Text type="secondary" style={{ fontSize: 11 }}>
            {node.phaseLocked}
          </Typography.Text>
        )}
      </div>
    </Tooltip>
  );
}

export default function ProcessTab() {
  const { can } = useCan();
  const navigate = useNavigate();
  const [openKey, setOpenKey] = useState(null);
  const line = { stroke: '#b4b2a9', strokeWidth: 1.5, fill: 'none' };

  return (
    <div style={{ maxWidth: 900, margin: '0 auto' }}>
      <Card
        title={<div style={{ textAlign: 'center', fontWeight: 700 }}>NGHIỆP VỤ KHO</div>}
        styles={{ body: { padding: 12 } }}
      >
        <div style={{ overflowX: 'auto' }}>
          <div style={{ position: 'relative', width: W, height: H, margin: '0 auto' }}>
            <svg width={W} height={H} style={{ position: 'absolute', inset: 0 }} aria-hidden="true">
              <defs>
                <marker id="process-axis-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="8" markerHeight="8" orient="auto">
                  <path d="M0,0 L10,5 L0,10" fill="none" stroke="#b4b2a9" strokeWidth="1.5" />
                </marker>
              </defs>
              {/* Ngoặc nối Lệnh sản xuất và Lắp ráp, tháo dỡ vào trục */}
              <path d="M190,85 H230 V330 H190" {...line} />
              {/* Trục nghiệp vụ kho */}
              <path d={`M230,${AXIS_Y} H${W - 20}`} {...line} markerEnd="url(#process-axis-arrow)" />
              {/* Nhánh nối các nghiệp vụ với trục */}
              {NODES.filter((n) => n.tick).map((n) => (
                <path
                  key={n.key}
                  d={n.tick === 'up' ? `M${n.x},${AXIS_Y - 40} V${AXIS_Y}` : `M${n.x},${AXIS_Y} V${AXIS_Y + 40}`}
                  {...line}
                />
              ))}
            </svg>

            {NODES.map((n) => (
              <ProcessNode
                key={n.key}
                node={n}
                allowed={!n.phaseLocked && can(n.fn, n.action ?? 'create')}
                onOpen={setOpenKey}
              />
            ))}
          </div>
        </div>
      </Card>

      <Card styles={{ body: { padding: 0 } }} style={{ marginTop: 12 }}>
        <div style={{ display: 'flex' }}>
          {SHORTCUTS.map((s, i) => {
            const allowed = !s.empty && can(s.fn, 'view');
            const { Icon } = s;
            return (
              <Tooltip
                key={s.key}
                title={s.empty ? 'Để trống – bổ sung khi có yêu cầu' : allowed ? `Mở danh mục ${s.label.toLowerCase()}` : 'Bạn không có quyền xem'}
              >
                <div
                  role="button"
                  tabIndex={allowed ? 0 : -1}
                  aria-disabled={!allowed}
                  className="process-shortcut"
                  onClick={() => allowed && navigate(s.to)}
                  onKeyDown={(e) => allowed && e.key === 'Enter' && navigate(s.to)}
                  style={{
                    flex: 1,
                    padding: '14px 8px',
                    textAlign: 'center',
                    borderLeft: i ? '1px solid #f0f0f0' : 'none',
                    cursor: allowed ? 'pointer' : 'not-allowed',
                    opacity: allowed ? 1 : 0.4,
                  }}
                >
                  <Icon style={{ fontSize: 22, color: allowed ? GREEN : '#bfbfbf' }} />
                  <div style={{ marginTop: 4 }}>{s.label}</div>
                </div>
              </Tooltip>
            );
          })}
        </div>
      </Card>

      {['NK', 'XK', 'CK', 'LR'].includes(openKey) && (
        <InventoryDocModal docType={openKey} docId={null} open onClose={() => setOpenKey(null)} />
      )}
      {openKey === 'LSX' && <ProductionOrderModal orderId={null} open onClose={() => setOpenKey(null)} />}
      {openKey === 'KK' && <StocktakeModal stocktakeId={null} open onClose={() => setOpenKey(null)} />}
      {openKey === 'COSTING' && <Drawer title="Tính giá xuất kho" open width="min(1100px, 100vw)" onClose={() => setOpenKey(null)}>
        <CostingTab />
      </Drawer>}
    </div>
  );
}
