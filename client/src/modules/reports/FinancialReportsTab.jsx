import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Collapse, DatePicker, Drawer, Form, Input, InputNumber, Segmented, Space, Table, Typography } from 'antd';
import { FileExcelOutlined, PrinterOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { useCan } from '../../auth/usePermission.js';
import { apiFetch } from '../../api/client.js';
import { fetchFile, listFetch } from '../../api/catalog.js';

const route = '/financial-reports';
const permission = 'FINANCIAL_REPORT';
const dateFormat = 'DD/MM/YYYY';
const money = (value) => value.toLocaleString('vi-VN');
const formatDate = (value) => dayjs(value).format(dateFormat);
const labels = {
  position: 'Tình hình tài chính',
  income: 'Kết quả hoạt động kinh doanh',
  cashflow: 'Lưu chuyển tiền tệ (trực tiếp)',
};
const required = [{ required: true, message: 'Vui lòng nhập thông tin.' }];
const signed = new Set(['equity', 'incomeTax', 'exchange']);

function StatementForm({ close, created }) {
  const [form] = Form.useForm();
  const cache = useQueryClient();
  const { message } = App.useApp();
  const template = useQuery({ queryKey: ['financial-template'], queryFn: () => apiFetch(`${route}/template`) });
  const save = useMutation({
    mutationFn: ({ range, ...values }) => apiFetch(route, { method: 'POST', body: {
      ...values, from: range[0].format('YYYY-MM-DD'), to: range[1].format('YYYY-MM-DD'),
    } }),
    onSuccess: (result) => {
      cache.setQueryData(['financial-report', result.id], result);
      cache.invalidateQueries({ queryKey: ['financial-reports'] });
      message.success('Đã lưu bộ báo cáo.');
      created(result.id);
    },
  });
  const groups = template.data ? [
    ['opening', 'Số dư đầu kỳ', template.data.position.fields],
    ['closing', 'Số dư cuối kỳ', template.data.position.fields],
    ['income', labels.income, template.data.income.fields],
    ['cashflow', labels.cashflow, template.data.cashflow.fields],
  ] : [];
  const initial = Object.fromEntries(groups.map(([key, , fields]) => [key, Object.fromEntries(fields.map(({ key }) => [key, 0]))]));

  return <Drawer open title="Lập báo cáo tài chính nội bộ" width="min(780px, 100vw)" onClose={save.isPending ? undefined : close}
    footer={<Space><Button disabled={save.isPending} onClick={close}>Đóng</Button>
      <Button type="primary" disabled={!template.data} loading={save.isPending} onClick={() => form.submit()}>Lưu bộ báo cáo</Button></Space>}>
    <Alert showIcon type="info" style={{ marginBottom: 16 }}
      message="Nhập số liệu đã đối chiếu từ sổ kế toán, đơn vị VND. Các mục khởi tạo bằng 0, hãy thay bằng số thực tế của kỳ." />
    {template.isError && <Alert showIcon type="error" message={template.error.message} />}
    {save.isError && <Alert showIcon type="error" style={{ marginBottom: 16 }} message={save.error.message} />}
    {template.data && <Form form={form} layout="vertical" onFinish={save.mutate}
      initialValues={{ range: [dayjs().startOf('month'), dayjs().endOf('month')], data: initial }}>
      <Form.Item name="range" label="Kỳ báo cáo" rules={required}><DatePicker.RangePicker allowClear={false} format={dateFormat} /></Form.Item>
      <Form.Item name="sourceReference" label="Nguồn số liệu kế toán" rules={[...required, { min: 3 }]}>
        <Input.TextArea rows={2} maxLength={500} placeholder="Nhập số hiệu bảng cân đối tài khoản hoặc bộ sổ đã đối chiếu" />
      </Form.Item>
      <Collapse defaultActiveKey={groups.map(([key]) => key)} items={groups.map(([key, title, fields]) => ({
        key, label: title, forceRender: true,
        children: <div style={{ display: 'grid', gap: '0 16px', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))' }}>
          {fields.map((field) => <Form.Item key={field.key} name={['data', key, field.key]} label={field.label} rules={required}>
            <InputNumber min={signed.has(field.key) ? -1e12 : 0} max={1e12} precision={0} style={{ width: '100%' }} />
          </Form.Item>)}
        </div>,
      }))} />
    </Form>}
  </Drawer>;
}

function printReport(report) {
  const tab = window.open('', '_blank', 'width=1000,height=780');
  if (!tab) throw new Error('Cho phép cửa sổ bật lên để in báo cáo.');
  tab.opener = null;
  const doc = tab.document;
  doc.title = 'Báo cáo tài chính nội bộ';
  doc.documentElement.lang = 'vi';
  const add = (parent, tag, value) => {
    const node = doc.createElement(tag);
    if (value !== undefined) node.textContent = value;
    parent.appendChild(node);
    return node;
  };
  add(doc.head, 'style', `
    @page { size: A4; margin: 15mm; }
    body { font: 12px Arial, sans-serif; color: #152328; margin: 0; }
    section + section { break-before: page; }
    h1 { font-size: 20px; text-align: center; }
    p { white-space: pre-wrap; overflow-wrap: anywhere; }
    table { width: 100%; border-collapse: collapse; }
    thead { display: table-header-group; }
    tr { break-inside: avoid; }
    th, td { padding: 6px 9px; border: 1px solid #c5cfd2; }
    td:not(:first-child) { text-align: right; white-space: nowrap; }
    tr.total { font-weight: bold; }
  `);
  for (const [type, rows] of Object.entries(report.statements)) {
    const section = add(doc.body, 'section');
    add(section, 'h1', labels[type]);
    add(section, 'p', `Báo cáo nội bộ · Kỳ ${formatDate(report.from)} – ${formatDate(report.to)} · Lần lập ${report.revision} · ĐVT: VND`);
    add(section, 'p', `Nguồn số liệu: ${report.sourceReference}`);
    const table = add(section, 'table');
    const header = add(add(table, 'thead'), 'tr');
    add(header, 'th', 'Chỉ tiêu');
    if (type === 'position') add(header, 'th', 'Đầu kỳ');
    add(header, 'th', type === 'position' ? 'Cuối kỳ' : 'Số tiền trong kỳ');
    const body = add(table, 'tbody');
    for (const item of rows) {
      const row = add(body, 'tr');
      if (item.total) row.className = 'total';
      add(row, 'td', item.label);
      if (type === 'position') add(row, 'td', money(item.opening));
      add(row, 'td', money(item.value));
    }
  }
  tab.focus();
  tab.requestAnimationFrame(() => tab.print());
}

export default function FinancialReportsTab() {
  const { can } = useCan();
  const { message } = App.useApp();
  const [create, setCreate] = useState(false);
  const [selected, setSelected] = useState(null);
  const [page, setPage] = useState(1);
  const [type, setType] = useState('position');
  const history = useQuery({ queryKey: ['financial-reports', page], queryFn: () => listFetch(`${route}?page=${page}`) });
  const detail = useQuery({ queryKey: ['financial-report', selected], enabled: selected != null, queryFn: () => apiFetch(`${route}/${selected}`) });
  const report = detail.data;
  const exportExcel = useMutation({
    mutationFn: (snapshot) => fetchFile(`${route}/${snapshot.id}/excel`, { filename: `bao-cao-tai-chinh-${snapshot.to}-lan-${snapshot.revision}.xlsx` }),
    onError: (error) => message.error(error.message),
  });
  return <Card title="Báo cáo tài chính nội bộ" extra={can(permission, 'create') && <Button type="primary" onClick={() => setCreate(true)}>Lập báo cáo</Button>}>
    <Alert type="info" showIcon style={{ marginBottom: 16 }} message="Số liệu do kế toán cung cấp theo kỳ. Bộ báo cáo gồm tình hình tài chính, kết quả kinh doanh và lưu chuyển tiền tệ trực tiếp." />
    {history.isError && <Alert type="error" showIcon message={history.error.message} />}
    <Table rowKey="id" size="small" loading={history.isFetching} dataSource={history.data?.data ?? []} scroll={{ x: 'max-content' }}
      pagination={{ current: page, pageSize: 20, total: history.data?.total, showSizeChanger: false, onChange: setPage }}
      columns={[
        { title: 'Kỳ báo cáo', key: 'period', render: (_, value) => <Button type="link" onClick={() => { setType('position'); setSelected(value.id); }}>
          {formatDate(value.from)} – {formatDate(value.to)}</Button> },
        { title: 'Lần lập', dataIndex: 'revision' }, { title: 'Nguồn số liệu', dataIndex: 'sourceReference', width: 400 },
        { title: 'Người lập', dataIndex: 'createdBy' }, { title: 'Ngày lập', dataIndex: 'createdAt', render: formatDate },
      ]} />
    {create && <StatementForm close={() => setCreate(false)} created={(id) => { setCreate(false); setType('position'); setSelected(id); setPage(1); }} />}
    {selected != null && <Drawer open width="min(1040px, 100vw)" title="Chi tiết bộ báo cáo tài chính" onClose={() => setSelected(null)}
      loading={detail.isLoading}
      extra={report && can(permission, 'export') && <Space>
        <Button icon={<FileExcelOutlined />} loading={exportExcel.isPending} onClick={() => exportExcel.mutate(report)}>Excel</Button>
        <Button icon={<PrinterOutlined />} onClick={() => {
          try { printReport(report); } catch (error) { message.error(error.message); }
        }}>In / Lưu PDF</Button>
      </Space>}>
      {detail.isError && <Alert showIcon type="error" message={detail.error.message} />}
      {report && <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <Typography.Text>Kỳ {formatDate(report.from)} – {formatDate(report.to)} · Lần lập {report.revision} · ĐVT: VND</Typography.Text>
        <Typography.Text>Nguồn số liệu: {report.sourceReference}</Typography.Text>
        <Segmented value={type} onChange={setType} options={Object.entries(labels).map(([value, label]) => ({ value, label }))} />
        <Table rowKey="label" size="small" pagination={false} dataSource={report.statements[type]}
          columns={[
            { title: 'Chỉ tiêu', dataIndex: 'label', render: (value, row) => row.total ? <strong>{value}</strong> : value },
            ...(type === 'position' ? [{ title: 'Đầu kỳ', dataIndex: 'opening', align: 'right', render: money }] : []),
            { title: type === 'position' ? 'Cuối kỳ' : 'Số tiền trong kỳ', dataIndex: 'value', align: 'right', render: money },
          ]} />
      </Space>}
    </Drawer>}
  </Card>;
}
