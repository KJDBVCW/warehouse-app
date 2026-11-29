import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Form, Input, InputNumber, Modal, Space, Table, Tag, Typography } from 'antd';
import { QrcodeOutlined } from '@ant-design/icons';
import { fulfillmentApi } from '../../api/fulfillment.js';
import QrScannerModal from '../../components/QrScannerModal.jsx';

const scanFields = [
  { name: 'locationCode', label: 'Ô lấy thực tế', hint: 'Quét LOC: hoặc nhập mã ô', type: 'bin' },
  { name: 'itemCode', label: 'Mã hàng thực lấy', hint: 'Quét ITM: hoặc nhập mã hàng', type: 'item' },
  { name: 'lotCode', label: 'Lô trên nhãn hàng', hint: 'Quét LOT: hoặc nhập số lô', type: 'lot' },
];

export default function PickingPanel({ id, version }) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const queryKey = ['picking', id, version];
  const detail = useQuery({ queryKey, queryFn: () => fulfillmentApi.picking(id) });
  const [action, setAction] = useState(null);
  const [scanner, setScanner] = useState(null);
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm();
  const data = detail.data;
  if (detail.isError) return <Alert type="error" showIcon message={detail.error.message} />;
  if (!data) return null;

  const openAction = (next) => {
    form.resetFields();
    setAction(next);
  };

  const save = async (values) => {
    setBusy(true);
    try {
      const payload = { ...values, revision: data.revision };
      if (action.kind === 'scan') {
        const result = await fulfillmentApi.scanPicking(id, { ...payload, lineId: action.line.id });
        qc.setQueryData(queryKey, result.picking);
        if (!result.accepted) {
          message.error(result.rejection);
          return;
        }
      } else {
        const next = action.kind === 'assign'
          ? await fulfillmentApi.assignPicking(id, values.username)
          : await fulfillmentApi.confirmPicking(id, payload);
        qc.setQueryData(queryKey, next);
      }
      setAction(null);
      message.success('Đã lưu kết quả soạn hàng.');
    } catch (error) {
      message.error(error.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card size="small" title={`Soạn và kiểm bàn giao · ${data.sourceNo ?? ''}`} style={{ marginBlock: 12 }}
      extra={<Space wrap>
        {data.canAssign && !data.checkedAt && <Button size="small" onClick={() => openAction({ kind: 'assign' })}>Giao soạn</Button>}
        {data.canConfirm && <Button size="small" type="primary" onClick={() => openAction({ kind: 'confirm' })}>Xác nhận bàn giao</Button>}
      </Space>}>
      <Space wrap>
        <Tag color={data.checkedAt ? 'green' : data.required ? 'orange' : 'default'}>
          {data.checkedAt ? 'Đã xác nhận' : data.stale ? 'Phiếu đã đổi, cần giao lại' : data.required ? 'Chờ kiểm soạn' : 'Chưa giao soạn'}
        </Tag>
        {data.workerName && <Typography.Text>Người soạn: {data.workerName}</Typography.Text>}
        {data.checkerName && <Typography.Text>Người kiểm: {data.checkerName} · Bàn giao: {data.handedTo}</Typography.Text>}
      </Space>
      <Table size="small" rowKey="id" pagination={false} dataSource={data.lines} scroll={{ x: 'max-content' }} columns={[
        { title: 'Mặt hàng', render: (_, line) => `${line.itemCode} – ${line.itemName}` },
        { title: 'Ô cần lấy', dataIndex: 'binCode' },
        { title: 'Lô cần lấy', dataIndex: 'lotNo' },
        { title: 'SL cần lấy', render: (_, line) => `${line.qtyMilli / 1000} ${line.unitCode}` },
        { title: 'Kết quả', render: (_, line) => line.accepted ? <Tag color="green">Đã khớp</Tag> :
          data.canScan && <Button size="small" onClick={() => openAction({ kind: 'scan', line })}>Kiểm dòng</Button> },
      ]} />
      {data.scans.length > 0 && <details>
        <summary>Nhật ký kiểm soạn ({data.scans.length})</summary>
        <Table size="small" rowKey="id" dataSource={data.scans} pagination={{ pageSize: 5 }} scroll={{ x: 'max-content' }} columns={[
          { title: 'Thời điểm', dataIndex: 'scannedAt' },
          { title: 'Người kiểm', dataIndex: 'actorName' },
          { title: 'Ô / hàng / lô thực quét', render: (_, row) => [row.locationCode, row.itemCode, row.lotCode].filter(Boolean).join(' · ') },
          { title: 'Kết quả', render: (_, row) => row.rejection || 'Khớp' },
        ]} />
      </details>}
      <Modal open={!!action} title={action?.kind === 'assign' ? 'Giao việc soạn' : action?.kind === 'confirm' ? 'Xác nhận bàn giao' : 'Kiểm dòng theo nhãn thực tế'}
        onOk={() => form.submit()} onCancel={() => setAction(null)} confirmLoading={busy} forceRender>
        <Form form={form} layout="vertical" onFinish={save}>
          {action?.kind === 'assign' && <Form.Item label="Tài khoản người soạn" name="username" rules={[{ required: true }]}>
            <Input placeholder="Nhập tên đăng nhập của nhân viên tại kho" />
          </Form.Item>}
          {action?.kind === 'confirm' && <Form.Item label="Người nhận tại điểm bàn giao" name="handedTo" rules={[{ required: true }]}>
            <Input placeholder="Nhập họ tên hoặc mã người nhận" />
          </Form.Item>}
          {action?.kind === 'scan' && <>
            {scanFields.filter((field) => field.name !== 'lotCode' || action.line.lotTracked).map((field) => (
              <Form.Item key={field.name} label={field.label} name={field.name} rules={[{ required: true }]}>
                <Input placeholder={field.hint} suffix={<Button size="small" type="text" aria-label={field.hint}
                  icon={<QrcodeOutlined />} onClick={() => setScanner(field)} />} />
              </Form.Item>
            ))}
            <Form.Item label={`Số lượng thực lấy (${action.line.unitCode})`} name="qty" rules={[{ required: true }]}>
              <InputNumber placeholder="Nhập số lượng đã lấy" min={0.001} precision={3} style={{ width: '100%' }} />
            </Form.Item>
          </>}
        </Form>
      </Modal>
      {scanner && <QrScannerModal open mode="pick" contextType="picking" contextId={id} onClose={() => setScanner(null)}
        onResolved={(result) => {
          if (result.type !== scanner.type) message.error('Loại mã QR không khớp với ô cần nhập.');
          else form.setFieldValue(scanner.name, result.normalizedCode);
          setScanner(null);
        }} />}
    </Card>
  );
}
