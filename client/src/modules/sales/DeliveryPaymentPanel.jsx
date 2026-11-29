import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Checkbox, Form, Input, InputNumber, Modal, Space, Table, Tag } from 'antd';
import { fulfillmentApi } from '../../api/fulfillment.js';

export const CLEARANCE_LABELS = {
  not_configured: ['default', 'Chưa cấu hình'],
  ready: ['green', 'Đủ điều kiện giao'],
  waiting: ['orange', 'Chờ xác nhận thanh toán'],
  exception: ['gold', 'Đã duyệt ngoại lệ'],
};
const digit = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });
const show = (value, currency) => `${digit.format(value)} ${currency}`;

export default function DeliveryPaymentPanel({ orderId }) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const queryKey = ['sale-delivery-payment', orderId];
  const query = useQuery({ queryKey, queryFn: () => fulfillmentApi.paymentPlan(orderId) });
  const [action, setAction] = useState(null);
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm();
  const data = query.data;
  if (query.isError) return <Alert type="warning" showIcon message={query.error.message} />;
  if (!data) return null;

  const openAction = (state) => {
    form.resetFields();
    if (state.kind === 'configure') form.setFieldsValue({
      currency: data.currency || 'VND', total: data.total,
      stages: data.stages.length ? data.stages.map((stage) => ({
        description: stage.description, dueDate: stage.dueDate, amount: stage.planned, beforeDelivery: stage.beforeDelivery,
      })) : [{ beforeDelivery: false }],
    });
    setAction(state);
  };

  const save = async (values) => {
    setBusy(true);
    try {
      const result = action.kind === 'configure'
        ? await fulfillmentApi.configurePayment(orderId, { ...values, stages: values.stages.map((stage) => ({ ...stage, dueDate: stage.dueDate || null, beforeDelivery: !!stage.beforeDelivery })) })
        : action.kind === 'receive'
          ? await fulfillmentApi.recordPayment(orderId, action.stage.id, values)
          : await fulfillmentApi.approveException(orderId, values.reason);
      qc.setQueryData(queryKey, result);
      void qc.invalidateQueries({ queryKey: ['ops-delivery-trips'] });
      setAction(null);
      message.success('Đã lưu điều kiện thanh toán.');
    } catch (error) {
      message.error(error.message);
    } finally {
      setBusy(false);
    }
  };
  const canConfigure = data.canConfigure && !data.exception && data.stages.every((stage) => !stage.receipts.length);
  const [color, label] = CLEARANCE_LABELS[data.status];

  return (
    <Card size="small" title="Điều kiện bàn giao · Thanh toán" style={{ marginBlock: 12 }}
      extra={<Space wrap>
        {canConfigure && <Button size="small" onClick={() => openAction({ kind: 'configure' })}>Lập lịch thanh toán</Button>}
        {data.canExcept && data.status === 'waiting' && <Button size="small" onClick={() => openAction({ kind: 'exception' })}>Duyệt ngoại lệ</Button>}
      </Space>}>
      <Tag color={color}>{label}</Tag>
      {data.exception && <Alert type="warning" showIcon message={`${data.exception.by} duyệt ngoại lệ · ${data.exception.reason}`} />}
      {!!data.stages.length && <Table size="small" rowKey="id" pagination={false} dataSource={data.stages} scroll={{ x: 'max-content' }}
        expandable={{ rowExpandable: (stage) => !!stage.receipts.length, expandedRowRender: (stage) => (
          <ul>{stage.receipts.map((receipt) => <li key={receipt.id}>{receipt.receivedOn} · {receipt.reference} · {show(receipt.amount, data.currency)} · {receipt.by}</li>)}</ul>
        ) }}
        columns={[
          { title: 'Đợt', dataIndex: 'number' }, { title: 'Mốc', dataIndex: 'description' }, { title: 'Hạn', dataIndex: 'dueDate' },
          { title: 'Phải thu', render: (_, row) => show(row.planned, data.currency) },
          { title: 'Đã xác nhận', render: (_, row) => show(row.received, data.currency) },
          { title: 'Còn thiếu', render: (_, row) => show(row.remaining, data.currency) },
          { title: 'Trước giao', render: (_, row) => row.beforeDelivery ? <Tag color="blue">Bắt buộc</Tag> : '—' },
          { title: 'Thao tác', render: (_, row) => data.canReceive && row.remaining > 0 &&
            <Button size="small" onClick={() => openAction({ kind: 'receive', stage: row })}>Xác nhận tiền</Button> },
        ]} />}
      <Modal width={720} open={!!action} forceRender confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setAction(null)}
        title={action?.kind === 'configure' ? 'Lịch thanh toán theo hợp đồng' : action?.kind === 'receive' ? 'Xác nhận tiền đã thu' : 'Duyệt giao khi còn thiếu tiền'}>
        <Form form={form} layout="vertical" onFinish={save}>
          {action?.kind === 'configure' && <>
            <Space wrap>
              <Form.Item label="Loại tiền" name="currency" rules={[{ required: true, pattern: /^[A-Za-z]{3}$/ }]}>
                <Input maxLength={3} placeholder="Ví dụ: VND hoặc USD" />
              </Form.Item>
              <Form.Item label="Giá trị hợp đồng" name="total" rules={[{ required: true }]}>
                <InputNumber placeholder="Nhập tổng tiền theo hợp đồng" min={0.01} style={{ width: 210 }} />
              </Form.Item>
            </Space>
            <Form.List name="stages">
              {(fields, { add, remove }) => <>
                {fields.map(({ key, name }, i) => <Card key={key} type="inner" size="small" title={`Đợt ${i + 1}`} style={{ marginBottom: 8 }}
                  extra={fields.length > 1 && <Button type="text" danger onClick={() => remove(name)}>Xóa đợt</Button>}>
                  <Form.Item label="Mốc thanh toán" name={[name, 'description']} rules={[{ required: true }]}>
                    <Input placeholder="Ví dụ: Sau khi gửi bộ chứng từ giao hàng" />
                  </Form.Item>
                  <Space wrap>
                    <Form.Item label="Hạn theo lịch" name={[name, 'dueDate']}>
                      <Input type="date" title="Chọn ngày đến hạn, nếu đã biết" />
                    </Form.Item>
                    <Form.Item label="Số tiền phải thu" name={[name, 'amount']} rules={[{ required: true }]}>
                      <InputNumber min={0.01} placeholder="Nhập số tiền của đợt" style={{ width: 170 }} />
                    </Form.Item>
                    <Form.Item name={[name, 'beforeDelivery']} valuePropName="checked"><Checkbox>Phải thu trước giao</Checkbox></Form.Item>
                  </Space>
                </Card>)}
                <Button onClick={() => add({ beforeDelivery: false })}>Thêm đợt</Button>
              </>}
            </Form.List>
          </>}
          {action?.kind === 'receive' && <>
            <Form.Item label={`Thực thu (${data.currency})`} name="amount" rules={[{ required: true }]}>
              <InputNumber min={0.01} max={action.stage.remaining} placeholder="Nhập tiền nhận lần này" style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item label="Mã xác nhận" name="reference" rules={[{ required: true }]}>
              <Input placeholder="Mã chứng từ hoặc tham chiếu xác nhận của kế toán" />
            </Form.Item>
            <Form.Item label="Ngày thực nhận" name="receivedOn" rules={[{ required: true }]}>
              <Input type="date" title="Chọn ngày đã nhận tiền" />
            </Form.Item>
          </>}
          {action?.kind === 'exception' && <Form.Item name="reason" label="Lý do và điều kiện ngoại lệ" rules={[{ required: true }]}>
            <Input.TextArea rows={3} maxLength={500} placeholder="Nêu điều khoản hoặc căn cứ duyệt giao" />
          </Form.Item>}
        </Form>
      </Modal>
    </Card>
  );
}
