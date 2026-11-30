import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Card, Form, Input, Modal, Select, Space, Table, Tag } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import { apiFetch } from '../../api/client.js';
import { useWarehouses } from '../../components/catalog.jsx';
import { useCan } from '../../auth/usePermission.js';

const kinds = {
  qc: 'Chờ QC', putaway: 'Chờ cất', picking: 'Chờ soạn', blocked: 'Chuyến bị chặn',
  variance: 'Lệch kiểm kê', damage: 'Hàng hỏng chờ xử lý', task: 'Việc giao theo ca',
};

export default function ShiftBoardTab() {
  const { can } = useCan();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [selected, setSelected] = useState(null);
  const [saving, setSaving] = useState(false);
  const warehouses = useWarehouses();
  const [warehouseId, setWarehouseId] = useState();
  const [shift, setShift] = useState('');
  const [kind, setKind] = useState();
  const board = useQuery({
    queryKey: ['warehouse-shift-board', warehouseId, shift],
    queryFn: () => {
      const filters = new URLSearchParams();
      if (warehouseId) filters.set('warehouseId', warehouseId);
      if (shift) filters.set('shift', shift);
      return apiFetch(`/ops/shift-board?${filters}`);
    },
  });
  async function assign(values) {
    setSaving(true);
    try {
      await apiFetch(`/ops/shift-board/${encodeURIComponent(selected.id)}`, {
        method: 'PUT', body: { ...values, version: selected.version },
      });
      setSelected(null);
      message.success('Đã lưu phân công theo ca.');
      void board.refetch();
    } catch (error) {
      message.error(error.message);
    } finally {
      setSaving(false);
    }
  }
  return <Card title="Việc cần xử lý theo ca" extra={<Button icon={<ReloadOutlined />} onClick={() => board.refetch()}>Làm mới</Button>}>
    <Space wrap style={{ marginBottom: 12 }}>
      <Select allowClear placeholder="Tất cả kho" aria-label="Lọc theo kho" style={{ minWidth: 200 }}
        value={warehouseId} onChange={setWarehouseId}
        options={(warehouses.data ?? []).map((w) => ({ value: w.id, label: `${w.code} · ${w.name}` }))} />
      <Input.Search allowClear placeholder="Tên ca, ví dụ Ca sáng" aria-label="Lọc theo ca" maxLength={80} onSearch={(value) => setShift(value.trim())} />
      <Select allowClear placeholder="Tất cả loại việc" aria-label="Lọc loại việc" style={{ minWidth: 190 }}
        value={kind} onChange={setKind} options={Object.entries(kinds).map(([value, label]) => ({ value, label }))} />
    </Space>
    {board.isError && <Alert type="error" showIcon message={board.error.message} />}
    <Table size="small" rowKey="id" loading={board.isFetching} scroll={{ x: 850 }}
      dataSource={(board.data ?? []).filter((row) => !kind || row.kind === kind)}
      columns={[
        { title: 'Cần xử lý', dataIndex: 'kind', render: (value) => <Tag color={value === 'blocked' ? 'red' : 'blue'}>{kinds[value]}</Tag> },
        { title: 'Kho', dataIndex: 'warehouse' },
        { title: 'Nguồn', render: (_, row) => row.path ? <Link to={row.path}>{row.source}</Link> : row.source },
        { title: 'Chi tiết', dataIndex: 'detail' },
        { title: 'Người phụ trách', dataIndex: 'owner', render: (value) => value || 'Chưa phân công' },
        { title: 'Hạn', dataIndex: 'due', render: (value) => value || 'Chưa đặt hạn' },
        { title: 'Ca', dataIndex: 'shift', render: (value) => value || 'Chưa gán ca' },
        ...(can('WH_TASK', 'create') ? [{ title: 'Thao tác', render: (_, row) => row.kind !== 'task' &&
          <Button size="small" onClick={() => {
            setSelected(row);
            form.setFieldsValue({ username: '', dueDate: row.due ?? '', shift: row.shift ?? shift });
          }}>Phân công</Button> }] : []),
      ]} />
    <Modal open={!!selected} title={`Phân công · ${selected?.source ?? ''}`}
      onCancel={() => setSelected(null)} onOk={() => form.submit()} okText="Lưu phân công" confirmLoading={saving} forceRender>
      <Form form={form} layout="vertical" onFinish={assign}>
        <Form.Item name="username" label="Tên đăng nhập người phụ trách" rules={[{ required: true, whitespace: true }]}>
          <Input maxLength={80} placeholder="Nhập tài khoản có quyền tại kho" />
        </Form.Item>
        <Form.Item name="dueDate" label="Hạn xử lý" rules={[{ required: true }]}><Input type="date" /></Form.Item>
        <Form.Item name="shift" label="Ca xử lý" rules={[{ required: true, whitespace: true }]}>
          <Input maxLength={80} placeholder="Ví dụ: Ca sáng" />
        </Form.Item>
      </Form>
    </Modal>
  </Card>;
}
