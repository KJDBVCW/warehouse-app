import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, DatePicker, Form, Input, InputNumber, Modal, Select, Space, Table, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { catalogApi, listFetch } from '../../api/catalog.js';
import { apiFetch } from '../../api/client.js';
import { qs } from '../../api/admin.js';
import { DOC_CONFIG } from '../../api/inventory.js';
import { useAuth } from '../../auth/AuthContext.jsx';
import { useCan } from '../../auth/usePermission.js';

const required = [{ required: true, message: 'Vui lòng nhập hoặc chọn.' }];
const statusLabels = {
  assigned: ['Đã giao', 'blue'], in_progress: ['Đang làm', 'processing'],
  done: ['Đã xong', 'green'], exception: ['Có ngoại lệ', 'volcano'], cancelled: ['Đã hủy', 'default'],
};
const activeTask = (row) => ['assigned', 'in_progress'].includes(row.status);
const displayDate = (value) => dayjs(value).format('DD/MM/YYYY');
const post = (route, body) => apiFetch(route, { method: 'POST', body });

export function useWarehouses(enabled) {
  const query = useQuery({ queryKey: ['warehouses-mine'], queryFn: () => catalogApi.warehouses({ mine: true }), enabled });
  return (query.data ?? []).filter((warehouse) => warehouse.status === 'active')
    .map((warehouse) => ({ label: `${warehouse.code} – ${warehouse.name}`, value: warehouse.id }));
}

export function useActions(key) {
  const client = useQueryClient();
  const { message } = App.useApp();
  const [busy, setBusy] = useState(false);
  async function run(action, onSuccess) {
    setBusy(true);
    try {
      const result = await action();
      void client.invalidateQueries({ queryKey: [key] });
      onSuccess?.(result);
      message.success('Đã lưu.');
    } catch (error) {
      message.error(error.message);
    } finally {
      setBusy(false);
    }
  }
  return { busy, run };
}

function NoteModal({ title, requiredNote = true, busy, onClose, onSave }) {
  return <Modal open title={title} footer={null} onCancel={onClose}>
    <Form layout="vertical" onFinish={({ note }) => onSave(note)}>
      <Form.Item name="note" label={requiredNote ? 'Lý do hoặc nội dung ngoại lệ' : 'Kết quả thực hiện'}
        rules={requiredNote ? [{ required: true, whitespace: true }] : []}><Input.TextArea placeholder="Nhập diễn giải" maxLength={1000} /></Form.Item>
      <Button type="primary" htmlType="submit" loading={busy}>Lưu</Button>
    </Form>
  </Modal>;
}

export function WarehouseTasksTab() {
  const { user } = useAuth();
  const { can } = useCan();
  const [params, setParams] = useSearchParams();
  const fromPog = can('WH_TASK', 'create') && Number(params.get('replenishmentId')) > 0;
  const [assign, setAssign] = useState(false);
  const [result, setResult] = useState(null);
  const [filters, setFilters] = useState({ page: 1, pageSize: 20 });
  const query = useQuery({ queryKey: ['warehouse-tasks', filters], queryFn: () => listFetch(`/warehouse-tasks${qs(filters)}`) });
  const warehouses = useWarehouses(assign || fromPog);
  const { busy, run } = useActions('warehouse-tasks');
  const closeAssign = () => { setAssign(false); if (fromPog) setParams({}, { replace: true }); };
  const update = (row, status, note, onSuccess) => {
    const action = status === 'cancelled' ? 'cancel' : 'progress';
    return run(() => post(`/warehouse-tasks/${row.id}/${action}`, { version: row.version, status, note }), onSuccess);
  };
  return <Card title="Giao việc kho theo ca" extra={can('WH_TASK', 'create') && <Button type="primary" onClick={() => setAssign(true)}>Giao việc</Button>}>
    <Select allowClear placeholder="Lọc trạng thái" aria-label="Lọc trạng thái việc" style={{ width: 170, marginBottom: 12 }}
      options={Object.entries(statusLabels).map(([value, [label]]) => ({ value, label }))}
      onChange={(status) => setFilters((previous) => ({ ...previous, status, page: 1 }))} />
    {query.error && <Alert type="error" showIcon message={query.error.message} />}
    <Table rowKey="id" size="small" loading={query.isFetching} dataSource={query.data?.data ?? []} scroll={{ x: 820 }}
      pagination={{ current: filters.page, pageSize: filters.pageSize, total: query.data?.total ?? 0,
        onChange: (page, pageSize) => setFilters((previous) => ({ ...previous, page, pageSize })) }}
      columns={[
        { title: 'Công việc', render: (_, row) => <><strong>{row.title}</strong><br />{row.instructions}
          {row.resultNote && <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>{row.resultNote}</Typography.Paragraph>}</> },
        { title: 'Kho / Ca', render: (_, row) => `${row.warehouseCode} · ${row.shiftName}` },
        { title: 'Người nhận', dataIndex: 'assigneeName' },
        { title: 'Hạn', dataIndex: 'dueDate', render: displayDate },
        { title: 'Nguồn', render: (_, row) => {
          const cfg = DOC_CONFIG[row.documentType];
          if (row.documentId) return cfg && can(cfg.fn, 'view')
            ? <Link to={`${cfg.route}?open=${row.documentId}`}>{row.documentNo}</Link> : row.documentNo;
          if (row.replenishmentId) return can('CAT_WAREHOUSE', 'view')
            ? <Link to={`/catalog/pog-ops?warehouseId=${row.warehouseId}&tab=replenishment`}>POG · {row.replenishmentBin}</Link>
            : `POG · ${row.replenishmentBin}`;
          return '—';
        } },
        { title: 'Trạng thái', render: (_, row) => <Tag color={statusLabels[row.status][1]}>{statusLabels[row.status][0]}</Tag> },
        { title: 'Xử lý', render: (_, row) => <Space wrap>
          {row.assigneeId === user?.id && can('WH_TASK', 'update') && row.status === 'assigned' &&
            <Button size="small" loading={busy} onClick={() => update(row, 'in_progress')}>Bắt đầu</Button>}
          {row.assigneeId === user?.id && can('WH_TASK', 'update') && row.status === 'in_progress' && <>
            <Button size="small" onClick={() => setResult({ row, status: 'done' })}>Hoàn tất</Button>
            <Button size="small" onClick={() => setResult({ row, status: 'exception' })}>Báo ngoại lệ</Button>
          </>}
          {activeTask(row) && can('WH_TASK', 'cancel') &&
            <Button size="small" danger onClick={() => setResult({ row, status: 'cancelled' })}>Hủy việc</Button>}
        </Space> },
      ]} />
    {(assign || fromPog) && <Modal open title="Giao việc kho" footer={null} onCancel={closeAssign}>
      <Form layout="vertical" initialValues={{
        dueDate: dayjs(),
        ...(fromPog && { warehouseId: Number(params.get('warehouseId')), title: `Bổ sung POG · ${params.get('bin') || ''}` }),
      }} onFinish={({ dueDate, documentNo, ...values }) => run(() => post('/warehouse-tasks', {
        ...values, dueDate: dueDate.format('YYYY-MM-DD'), documentNo: documentNo?.trim() || undefined,
        replenishmentId: fromPog ? Number(params.get('replenishmentId')) : undefined,
      }), closeAssign)}>
        <Form.Item name="warehouseId" label="Kho" rules={required}><Select placeholder="Chọn kho" options={warehouses} disabled={fromPog} /></Form.Item>
        <Form.Item name="title" label="Công việc" rules={required}><Input placeholder="Nhập công việc" maxLength={160} /></Form.Item>
        <Form.Item name="username" label="Tên đăng nhập người nhận" rules={required}><Input placeholder="Nhập tên đăng nhập người nhận" maxLength={80} /></Form.Item>
        <Form.Item name="shiftName" label="Ca làm việc" rules={required}><Input placeholder="Nhập ca làm việc" maxLength={80} /></Form.Item>
        <Form.Item name="dueDate" label="Hạn hoàn thành" rules={required}><DatePicker placeholder="Chọn hạn hoàn thành (dd/mm/yyyy)" format="DD/MM/YYYY" /></Form.Item>
        {!fromPog && <Form.Item name="documentNo" label="Số chứng từ liên quan"><Input placeholder="Nhập số chứng từ liên quan" maxLength={80} /></Form.Item>}
        <Form.Item name="instructions" label="Hướng dẫn thực hiện" rules={required}><Input.TextArea placeholder="Nhập hướng dẫn thực hiện" maxLength={1000} /></Form.Item>
        <Button type="primary" htmlType="submit" loading={busy}>Lưu phân công</Button>
      </Form>
    </Modal>}
    {result && <NoteModal title={statusLabels[result.status][0]} requiredNote={result.status !== 'done'}
      busy={busy} onClose={() => setResult(null)} onSave={(note) => update(result.row, result.status, note, () => setResult(null))} />}
  </Card>;
}

function PlanForm({ busy, onSave }) {
  const [form] = Form.useForm();
  const warehouseId = Form.useWatch('warehouseId', form);
  const warehouses = useWarehouses(true);
  const zones = useQuery({
    queryKey: ['wh-tree-cycle-count', warehouseId], queryFn: () => catalogApi.warehouseTree(warehouseId), enabled: !!warehouseId,
  });
  return <Form form={form} layout="vertical" initialValues={{ firstDate: dayjs() }} onFinish={({ firstDate, ...values }) =>
    onSave({ ...values, firstDate: firstDate.format('YYYY-MM-DD') })}>
    <Form.Item name="warehouseId" label="Kho" rules={required}>
      <Select placeholder="Chọn kho" options={warehouses} onChange={() => form.setFieldValue('zoneId', null)} />
    </Form.Item>
    {zones.error && <Alert type="error" showIcon message={zones.error.message} />}
    <Form.Item name="zoneId" label="Khu kiểm kê" rules={required}>
      <Select placeholder="Chọn khu kiểm kê" disabled={!warehouseId} loading={zones.isFetching} options={(zones.data?.zones ?? []).filter((zone) => zone.status === 'active')
        .map((zone) => ({ value: zone.id, label: `${zone.code} – ${zone.name}` }))} />
    </Form.Item>
    <Form.Item name="firstDate" label="Ngày kiểm đầu tiên" rules={required}><DatePicker placeholder="Chọn ngày kiểm đầu tiên (dd/mm/yyyy)" format="DD/MM/YYYY" /></Form.Item>
    <Form.Item name="intervalDays" label="Số ngày giữa hai đợt" rules={required}><InputNumber placeholder="Nhập số ngày giữa hai đợt" min={1} max={365} precision={0} /></Form.Item>
    <Button htmlType="submit" type="primary" loading={busy}>Lưu lịch</Button>
  </Form>;
}

export function CycleCountTab() {
  const { can } = useCan();
  const navigate = useNavigate();
  const [create, setCreate] = useState(false);
  const [stop, setStop] = useState(null);
  const [paging, setPaging] = useState({ page: 1, pageSize: 20 });
  const query = useQuery({ queryKey: ['cycle-count-plans', paging], queryFn: () => listFetch(`/cycle-count-plans${qs(paging)}`) });
  const { busy, run } = useActions('cycle-count-plans');
  const canOpen = can('CYCLE_COUNT', 'run') && can('STOCKTAKE', 'create') && can('STOCKTAKE', 'view');
  return <Card title="Lịch kiểm kê luân phiên" extra={can('CYCLE_COUNT', 'create') &&
    <Button type="primary" onClick={() => setCreate(true)}>Tạo lịch</Button>}>
    {query.error && <Alert type="error" showIcon message={query.error.message} />}
    <Table rowKey="id" size="small" loading={query.isFetching} dataSource={query.data?.data ?? []} scroll={{ x: 650 }}
      pagination={{ current: paging.page, pageSize: paging.pageSize, total: query.data?.total ?? 0,
        onChange: (page, pageSize) => setPaging({ page, pageSize }) }}
      columns={[
        { title: 'Kho / Khu', render: (_, row) => `${row.warehouseCode} / ${row.zoneCode} – ${row.zoneName}` },
        { title: 'Chu kỳ', render: (_, row) => `${row.intervalDays} ngày` },
        { title: 'Ngày đến hạn', dataIndex: 'dueDate', render: displayDate },
        { title: 'Phiếu gần nhất', render: (_, row) => row.stocktakeId && can('STOCKTAKE', 'view')
          ? <Link to={`/warehouse/stocktake?open=${row.stocktakeId}`}>{row.stocktakeNo}</Link> : row.stocktakeNo || '—' },
        { title: 'Xử lý', render: (_, row) => {
          if (!row.active) return <Tag>Đã dừng</Tag>;
          const inProgress = row.stocktakeId && !['posted', 'cancelled'].includes(row.stocktakeStatus);
          return <Space wrap>
            {inProgress && <Tag color="blue">Đang xử lý phiếu</Tag>}
            {!inProgress && canOpen && row.dueDate <= dayjs().format('YYYY-MM-DD') &&
              <Button size="small" type="primary" loading={busy} onClick={() => run(() => post(`/cycle-count-plans/${row.id}/open`),
                (data) => navigate(`/warehouse/stocktake?open=${data.stocktakeId}`))}>Lập phiếu</Button>}
            {can('CYCLE_COUNT', 'cancel') && <Button size="small" onClick={() => setStop(row)}>Dừng lịch</Button>}
          </Space>;
        } },
      ]} />
    {create && <Modal open title="Tạo lịch kiểm kê theo khu" footer={null} onCancel={() => setCreate(false)}>
      <PlanForm busy={busy} onSave={(values) => run(() => post('/cycle-count-plans', values), () => setCreate(false))} />
    </Modal>}
    {stop && <NoteModal title="Dừng lịch kiểm kê" busy={busy} onClose={() => setStop(null)}
      onSave={(note) => run(() => post(`/cycle-count-plans/${stop.id}/stop`, { note }), () => setStop(null))} />}
  </Card>;
}
