import { useState } from 'react';
import { Card, Col, Row, Tag, Tooltip, Typography } from 'antd';
import {
  AppstoreAddOutlined,
  ArrowRightOutlined,
  AuditOutlined,
  CalculatorOutlined,
  ExportOutlined,
  ImportOutlined,
  ScheduleOutlined,
  SwapOutlined,
} from '@ant-design/icons';
import { useCan } from '../../auth/usePermission.js';
import InventoryDocModal from './InventoryDocModal.jsx';
import ProductionOrderModal from './ProductionOrderModal.jsx';
import StocktakeModal from './StocktakeModal.jsx';

const STEPS = [
  {
    no: 1,
    key: 'LSX',
    title: 'Lệnh sản xuất',
    desc: 'Lập lệnh theo định mức, xuất NVL, nhập TP tự sinh lô và đóng lệnh.',
    fn: 'PRODUCTION_ORDER',
    icon: <ScheduleOutlined style={{ fontSize: 32, color: '#1677ff' }} />,
  },
  {
    no: 2,
    key: 'LR',
    title: 'Lắp ráp, tháo dỡ',
    desc: 'Xuất thành phần và nhập thành phẩm bộ (hoặc ngược lại) trong 1 phiếu.',
    fn: 'INV_ASSEMBLY',
    icon: <AppstoreAddOutlined style={{ fontSize: 32, color: '#722ed1' }} />,
  },
  {
    no: 3,
    key: 'XK',
    title: 'Xuất kho',
    desc: 'Xuất bán, xuất NVL sản xuất, trả NCC, xuất hủy theo gợi ý FEFO.',
    fn: 'INV_ISSUE',
    icon: <ExportOutlined style={{ fontSize: 32, color: '#fa541c' }} />,
  },
  {
    no: 4,
    key: 'NK',
    title: 'Nhập kho',
    desc: 'Nhập mua hàng, thành phẩm, phế liệu, trả NVL thừa theo gợi ý Putaway.',
    fn: 'INV_RECEIPT',
    icon: <ImportOutlined style={{ fontSize: 32, color: '#52c41a' }} />,
  },
  {
    no: 5,
    key: 'CK',
    title: 'Chuyển kho',
    desc: 'Chuyển 2 bước giữa hai kho (đang vận chuyển) hoặc chuyển ô nội bộ.',
    fn: 'INV_TRANSFER',
    icon: <SwapOutlined style={{ fontSize: 32, color: '#13c2c2' }} />,
  },
  {
    no: 6,
    key: 'COSTING',
    title: 'Tính giá xuất kho',
    desc: 'Chạy tính giá bình quân gia quyền cuối kỳ.',
    fn: 'COSTING',
    phaseLocked: 'Sẽ có ở GĐ6',
    icon: <CalculatorOutlined style={{ fontSize: 32, color: '#8c8c8c' }} />,
  },
  {
    no: 7,
    key: 'KK',
    title: 'Kiểm kê',
    desc: 'Chụp tồn chốt, đếm thực tế / Excel, duyệt và tự sinh phiếu thừa/thiếu.',
    fn: 'STOCKTAKE',
    icon: <AuditOutlined style={{ fontSize: 32, color: '#eb2f96' }} />,
  },
];

/** MH14 – Trang Quy trình nghiệp vụ kho (sơ đồ 7 bước theo mẫu MISA). */
export default function ProcessTab() {
  const { can } = useCan();
  const [openKey, setOpenKey] = useState(null);

  const onStepClick = (step, enabled) => {
    if (!enabled) return;
    setOpenKey(step.key);
  };

  return (
    <Card title="Quy trình nghiệp vụ kho">
      <Typography.Paragraph type="secondary" style={{ marginBottom: 20 }}>
        Bấm vào từng bước để mở trực tiếp biểu mẫu lập mới chứng từ tương ứng. Các bước bị mờ khi tài khoản chưa được cấp quyền lập mới hoặc thuộc giai đoạn sau.
      </Typography.Paragraph>

      <Row gutter={[16, 16]} align="middle">
        {STEPS.map((step, idx) => {
          const allowed = !step.phaseLocked && can(step.fn, 'create');
          const tooltipText = step.phaseLocked
            ? step.phaseLocked
            : allowed
              ? `Bấm để lập mới ${step.title}`
              : 'Bạn không có quyền lập mới chứng từ này';

          return (
            <Col xs={24} sm={12} md={8} lg={6} key={step.key}>
              <Tooltip title={tooltipText}>
                <Card
                  hoverable={allowed}
                  onClick={() => onStepClick(step, allowed)}
                  style={{
                    height: '100%',
                    opacity: allowed ? 1 : 0.45,
                    cursor: allowed ? 'pointer' : 'not-allowed',
                    borderColor: allowed ? '#d9d9d9' : '#f0f0f0',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                    <Tag color={allowed ? 'blue' : 'default'}>Bước {step.no}</Tag>
                    {step.phaseLocked ? (
                      <Tag color="default">{step.phaseLocked}</Tag>
                    ) : idx < STEPS.length - 1 ? (
                      <ArrowRightOutlined style={{ color: '#bfbfbf' }} />
                    ) : null}
                  </div>
                  <div style={{ textAlign: 'center', padding: '6px 0 10px' }}>{step.icon}</div>
                  <Typography.Title level={5} style={{ textAlign: 'center', margin: '0 0 6px' }}>
                    {step.title}
                  </Typography.Title>
                  <Typography.Paragraph type="secondary" style={{ fontSize: 12, textAlign: 'center', marginBottom: 0 }}>
                    {step.desc}
                  </Typography.Paragraph>
                </Card>
              </Tooltip>
            </Col>
          );
        })}
      </Row>

      {['NK', 'XK', 'CK', 'LR'].includes(openKey) && (
        <InventoryDocModal docType={openKey} docId={null} open onClose={() => setOpenKey(null)} />
      )}
      {openKey === 'LSX' && <ProductionOrderModal orderId={null} open onClose={() => setOpenKey(null)} />}
      {openKey === 'KK' && <StocktakeModal stocktakeId={null} open onClose={() => setOpenKey(null)} />}
    </Card>
  );
}
