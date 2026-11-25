import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, App, Button, Card, Col, Form, Input, InputNumber, Modal, Row, Space, Tag, Typography } from 'antd';
import {
  ApartmentOutlined,
  AuditOutlined,
  CameraOutlined,
  ExportOutlined,
  ImportOutlined,
  PrinterOutlined,
  QrcodeOutlined,
  ScanOutlined,
  SwapOutlined,
} from '@ant-design/icons';
import { qrOpsApi } from '../../api/layout.js';
import { useCan } from '../../auth/usePermission.js';
import QrCameraModal from '../../components/QrCameraModal.jsx';

const SCENARIOS = [
  {
    code: 'B1',
    title: 'Tra cứu nhanh & Tô sáng sơ đồ',
    scan: 'LOC / RCK / ITM / LOT / DOC',
    desc: 'Quét ô xem hàng đang chứa; quét kệ mở mặt đứng kệ; quét hàng/lô xem tồn & tô sáng ngay trên sơ đồ kho; quét phiếu mở đúng phiếu.',
    route: '/catalog/layout',
    color: '#1677ff',
    icon: <ScanOutlined />,
  },
  {
    code: 'B2',
    title: 'Nhập kho – Cất hàng (Putaway)',
    scan: 'ITM / LOT → LOC',
    desc: 'Quét mặt hàng/lô rồi quét ô cất hàng. Hệ thống cảnh báo nếu khác gợi ý Putaway/POG và chặn ngay nếu ô khóa, khác kho hoặc sai ĐK bảo quản.',
    route: '/warehouse/receipts',
    color: '#52c41a',
    icon: <ImportOutlined />,
  },
  {
    code: 'B3',
    title: 'Xuất kho – Soạn hàng theo FEFO',
    scan: 'LOC → LOT / ITM từng dòng',
    desc: 'Danh sách soạn xếp theo đường đi (khu → kệ → tầng → ngăn, FEFO). Quét xác nhận từng dòng, báo lỗi ngay nếu sai ô/lô hoặc lô hết hạn, lưu vết quét.',
    route: '/warehouse/issues',
    color: '#fa8c16',
    icon: <ExportOutlined />,
  },
  {
    code: 'B4',
    title: 'Nhận chuyển kho 2 bước',
    scan: 'DOC → LOC từng dòng',
    desc: 'Quét QR trên phiếu chuyển kho (DOC:) để mở nhanh, quét ô đích (LOC:) tại kho đến và nhập số lượng thực nhận.',
    route: '/warehouse/transfers',
    color: '#13c2c2',
    icon: <SwapOutlined />,
  },
  {
    code: 'B5',
    title: 'Kiểm kê kho bằng QR',
    scan: 'LOC → LOT / ITM → SL đếm',
    desc: 'Quét ô xem danh sách hàng trong ô; quét hàng/lô để nhập số đếm. Hàng không có trong danh sách chụp tồn tự thêm dòng "phát sinh khi đếm" (SL sổ = 0).',
    route: '/warehouse/stocktake',
    color: '#722ed1',
    icon: <AuditOutlined />,
  },
  {
    code: 'B6',
    title: 'Chuyển vị trí nhanh trong kho',
    scan: 'LOC đi → LOT / ITM → LOC đến',
    desc: 'Quét tuần tự ô đi, hàng/lô và ô đến để tạo nhanh phiếu NHÁP chuyển vị trí trong kho (không tự gửi duyệt, không tự ghi sổ).',
    action: 'quick-relocate',
    color: '#2f54eb',
    icon: <ApartmentOutlined />,
  },
  {
    code: 'B7',
    title: 'In nhãn QR & QR trên 01-VT / 02-VT',
    scan: 'LOC / RCK / ITM / LOT / DOC',
    desc: 'In nhãn QR hàng loạt cho ô, kệ (RCK:), mặt hàng, lô hàng; tự động in mã QR DOC: trên mẫu phiếu nhập 01-VT và phiếu xuất 02-VT.',
    route: '/catalog/warehouses',
    color: '#eb2f96',
    icon: <PrinterOutlined />,
  },
];

/** Phần B: Trang Hướng dẫn QR (sơ đồ 7 tình huống B1–B7) + công cụ B6 Chuyển vị trí nhanh bằng QR. */
export default function QrGuideTab() {
  const navigate = useNavigate();
  const { message } = App.useApp();
  const { can } = useCan();
  const [relocOpen, setRelocOpen] = useState(false);
  const [camField, setCamField] = useState(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();

  const onCreateRelocate = async () => {
    let vals;
    try {
      vals = await form.validateFields();
    } catch {
      return;
    }
    setSaving(true);
    try {
      const doc = await qrOpsApi.quickRelocate(vals);
      message.success(`Đã tạo nháp phiếu chuyển vị trí ${doc.docNo}.`);
      setRelocOpen(false);
      form.resetFields();
      navigate(`/warehouse/transfers?open=${doc.id}`);
    } catch (err) {
      message.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Alert
        type="info"
        showIcon
        icon={<QrcodeOutlined />}
        message="Quy tắc vận hành QR trong kho (USB & Camera máy tính bảng)"
        description="Định dạng mã: LOC:<kho>/<ô>, RCK:<kho>/<kệ>, ITM:<mã hàng>, LOT:<mã hàng>/<số lô>, DOC:<số phiếu>. Quét QR chỉ hỗ trợ điền dữ liệu và xác nhận (lưu vết người quét, thời điểm), KHÔNG tự gửi duyệt và KHÔNG tự ghi sổ."
      />

      <Row gutter={[16, 16]}>
        {SCENARIOS.map((sc) => (
          <Col xs={24} md={12} xl={8} key={sc.code}>
            <Card
              hoverable
              style={{
                height: '100%',
                borderTop: `4px solid ${sc.color}`,
                borderRadius: 10,
                boxShadow: '0 4px 12px rgba(0,0,0,0.06)',
              }}
              onClick={() => {
                if (sc.action === 'quick-relocate') {
                  if (!can('INV_TRANSFER', 'create')) {
                    message.warning('Bạn chưa có quyền lập phiếu chuyển kho (INV_TRANSFER create).');
                    return;
                  }
                  setRelocOpen(true);
                } else {
                  navigate(sc.route);
                }
              }}
            >
              <Space direction="vertical" size={8} style={{ width: '100%' }}>
                <Space>
                  <Tag color={sc.color} style={{ fontWeight: 700 }}>{sc.code}</Tag>
                  <Typography.Text strong style={{ fontSize: 15 }}>
                    {sc.icon} {sc.title}
                  </Typography.Text>
                </Space>
                <Tag color="geekblue">Quét: {sc.scan}</Tag>
                <Typography.Paragraph type="secondary" style={{ marginBottom: 4, fontSize: 13 }}>
                  {sc.desc}
                </Typography.Paragraph>
                <Button type="link" style={{ padding: 0 }}>
                  {sc.action === 'quick-relocate' ? 'Mở công cụ chuyển vị trí QR →' : 'Mở màn hình nghiệp vụ →'}
                </Button>
              </Space>
            </Card>
          </Col>
        ))}
      </Row>

      <Modal
        open={relocOpen}
        title="B6 – Tạo nháp phiếu chuyển vị trí bằng QR (LOC đi → Hàng/Lô → LOC đến)"
        okText="Tạo phiếu nháp"
        cancelText="Hủy"
        confirmLoading={saving}
        onCancel={() => setRelocOpen(false)}
        onOk={onCreateRelocate}
      >
        <Form form={form} layout="vertical">
          <Form.Item name="fromBinScan" label="1. Quét ô đi (LOC:...)" rules={[{ required: true, message: 'Quét ô đi.' }]}>
            <Input
              placeholder="VD: LOC:K-NVL/A-01-01-01"
              suffix={<Button size="small" type="text" icon={<CameraOutlined />} onClick={() => setCamField('fromBinScan')} />}
            />
          </Form.Item>
          <Form.Item name="itemOrLotScan" label="2. Quét mặt hàng (ITM:) hoặc lô (LOT:)" rules={[{ required: true, message: 'Quét mặt hàng hoặc lô.' }]}>
            <Input
              placeholder="VD: LOT:HN-PP/LO-01 hoặc ITM:HN-PP"
              suffix={<Button size="small" type="text" icon={<CameraOutlined />} onClick={() => setCamField('itemOrLotScan')} />}
            />
          </Form.Item>
          <Form.Item name="toBinScan" label="3. Quét ô đến (LOC:...)" rules={[{ required: true, message: 'Quét ô đến.' }]}>
            <Input
              placeholder="VD: LOC:K-NVL/A-01-02-01"
              suffix={<Button size="small" type="text" icon={<CameraOutlined />} onClick={() => setCamField('toBinScan')} />}
            />
          </Form.Item>
          <Form.Item name="qty" label="4. Số lượng chuyển (theo ĐVT chính)" rules={[{ required: true, message: 'Nhập số lượng > 0.' }]}>
            <InputNumber min={0.001} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="note" label="Ghi chú">
            <Input />
          </Form.Item>
        </Form>
      </Modal>

      <QrCameraModal
        open={!!camField}
        title="Quét mã QR"
        onClose={() => setCamField(null)}
        onScanned={(code) => {
          if (camField) form.setFieldValue(camField, code);
        }}
      />
    </Space>
  );
}
