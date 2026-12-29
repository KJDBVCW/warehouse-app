import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, DatePicker, Drawer, Form, Input, InputNumber, Select, Space, Table } from 'antd';
import dayjs from 'dayjs';
import { listFetch } from '../../api/catalog.js';
import { useCan } from '../../auth/usePermission.js';

const root = '/tool-costs';
const required = [{ required: true, message: 'Vui lòng nhập thông tin.' }];
const field = (name, label, input = <Input maxLength={300} />) => <Form.Item name={name} label={label} rules={required}>{input}</Form.Item>;
const number = (min = 0, max = 1e12) => <InputNumber min={min} max={max} precision={0} style={{ width: '100%' }} />;
const currency = (value) => value == null ? '—' : value.toLocaleString('vi-VN') + ' ₫';
const day = (value) => dayjs(value).format('DD/MM/YYYY');
const col = (title, dataIndex, render) => ({ key: title, title, dataIndex, render });
const months = (value) => value.format('YYYY-MM');

function useCosts(path, filters = {}, enabled = true) {
  const filterKey = JSON.stringify(filters);
  const [pager, setPager] = useState({ filters: filterKey, page: 1 });
  const page = pager.filters === filterKey ? pager.page : 1;
  const query = useQuery({
    queryKey: ['registers', 'tool-costs', path, filters, page], enabled,
    queryFn: () => listFetch(`${root}/${path}?${new URLSearchParams({ page, ...filters })}`),
  });
  return { query, props: {
    rowKey: 'id', size: 'small', scroll: { x: 'max-content' }, loading: query.isFetching,
    dataSource: query.data?.data ?? [],
    pagination: { current: page, pageSize: 20, total: query.data?.total, showSizeChanger: false,
      onChange: (next) => setPager({ filters: filterKey, page: next }) },
  } };
}

const ErrorMessage = ({ query }) => query.isError && <Alert type="error" showIcon message={query.error.message} />;

function CostSelect({ path, ...control }) {
  const [q, setQ] = useState('');
  const query = useCosts(path, { q: q.trim() });
  const items = query.props.dataSource.filter((row) => path !== 'plans' || row.status === 'active' && row.periods < row.months);
  return <Select {...control} showSearch filterOption={false} onSearch={(value) => setQ(value.slice(0, 100))}
    placeholder="Tìm theo mã hoặc tên" loading={query.query.isFetching}
    notFoundContent={query.query.isError ? query.query.error.message : undefined}
    options={items.map((row) => ({ value: row.id, label: `${row.code} – ${row.name}` }))} />;
}

export function openToolAllocation(setEditor, ToolSelect) {
  setEditor({
    title: 'Phân bổ CCDC hoặc chi phí trả trước', apiBase: root, path: 'allocations',
    initial: { period: dayjs() },
    setup: {
      label: 'Lập kế hoạch phân bổ',
      open: (open) => openAllocationPlan(open, undefined, undefined, ToolSelect),
      complete: (plan, form) => form.setFieldsValue({ planId: plan.id, period: dayjs(plan.start_month + '-01') }),
    },
    resolve: ({ period, ...payload }) => ({ path: 'allocations', payload: { ...payload, period: months(period) } }),
    fields: <>
      {field('planId', 'Kế hoạch phân bổ', <CostSelect path="plans" />)}
      {field('period', 'Kỳ phân bổ', <DatePicker picker="month" format="MM/YYYY" />)}
      <Alert showIcon type="info" message="Chọn kế hoạch và kỳ tiếp theo. Nếu chưa có kế hoạch, lập ngay trong biểu mẫu này." />
    </>,
  });
}

export function openToolAdjustment(setEditor, ToolSelect) {
  setEditor({
    title: 'Điều chỉnh giá trị công cụ dụng cụ', apiBase: root, path: 'adjustments',
    resolve: ({ tool, ...payload }) => ({ path: 'adjustments', payload: { ...payload, toolId: Number(tool.split(':')[0]) } }),
    fields: <>
      {field('tool', 'Công cụ dụng cụ', <ToolSelect kind="tools" />)}
      {field('date', 'Ngày điều chỉnh', <DatePicker format="DD/MM/YYYY" />)}
      {field('delta', 'Chênh lệch giá trị (₫)', number(-1e12))}
      {field('reason', 'Lý do điều chỉnh', <Input.TextArea maxLength={300} rows={3} />)}
    </>,
  });
}

function AllocationSubjectField({ ToolSelect }) {
  const form = Form.useFormInstance();
  const subjectType = Form.useWatch('subjectType', form) ?? 'tool';
  return <>
    {field('subjectType', 'Loại đối tượng', <Select options={[
      { value: 'tool', label: 'Công cụ dụng cụ' }, { value: 'prepaid', label: 'Chi phí trả trước' },
    ]} onChange={() => form.setFieldValue('subjectKey', undefined)} />)}
    {field('subjectKey', subjectType === 'tool' ? 'Công cụ dụng cụ' : 'Khoản chi phí trả trước',
      subjectType === 'tool' ? <ToolSelect kind="tools" /> : <CostSelect path="prepaid" />)}
  </>;
}

export function openAllocationPlan(setEditor, subjectType, row, ToolSelect) {
  setEditor({
    title: row ? `Lập kế hoạch phân bổ · ${row.code}` : 'Lập kế hoạch phân bổ', apiBase: root, path: 'plans',
    initial: { startMonth: dayjs(), subjectType: subjectType ?? 'tool' },
    resolve: ({ startMonth, subjectKey, ...payload }) => ({
      path: 'plans',
      payload: { ...payload, subjectType: subjectType ?? payload.subjectType,
        subjectId: row?.id ?? Number(String(subjectKey).split(':')[0]), startMonth: months(startMonth) },
    }),
    fields: <>
      {!row && <AllocationSubjectField ToolSelect={ToolSelect} />}
      {field('startMonth', 'Kỳ bắt đầu', <DatePicker picker="month" format="MM/YYYY" />)}
      {field('months', 'Số tháng phân bổ', number(1, 120))}
    </>,
  });
}

export function AllocationPlans({ setEditor, ToolSelect }) {
  const { can } = useCan();
  const list = useCosts('plans');
  return <Card title="Kế hoạch phân bổ" extra={can('TOOL_REGISTER', 'update') && <Button onClick={() => openToolAllocation(setEditor, ToolSelect)}>Phân bổ kỳ</Button>}>
    <ErrorMessage query={list.query} />
    <Table {...list.props} columns={[
      col('Mã', 'code'), col('Đối tượng', 'name'), col('Kỳ bắt đầu', 'start_month', (value) => dayjs(value + '-01').format('MM/YYYY')),
      col('Số kỳ đã phân bổ', 'periods', (value, row) => `${value}/${row.months}`), col('Giá trị phân bổ', 'basis', currency),
      col('Đã phân bổ', 'allocated', currency), col('Còn lại', 'basis', (value, row) => currency(value - row.allocated)),
    ]} />
  </Card>;
}

export function PrepaidExpenses({ setEditor }) {
  const { can } = useCan();
  const list = useCosts('prepaid');
  const [selected, setSelected] = useState(null);
  const create = () => setEditor({
    title: 'Ghi nhận chi phí trả trước', apiBase: root, path: 'prepaid',
    fields: <>
      {field('code', 'Mã khoản chi phí')}{field('name', 'Tên khoản chi phí')}{field('department', 'Bộ phận chịu chi phí')}
      {field('date', 'Ngày ghi nhận', <DatePicker format="DD/MM/YYYY" />)}{field('amount', 'Giá trị ban đầu (₫)', number(1))}
      {field('reference', 'Chứng từ nguồn')}{field('note', 'Diễn giải', <Input.TextArea maxLength={300} rows={3} />)}
    </>,
  });
  return <Card title="Chi phí trả trước" extra={can('TOOL_REGISTER', 'create') && <Button type="primary" onClick={create}>Ghi nhận chi phí</Button>}>
    <ErrorMessage query={list.query} />
    <Table {...list.props} columns={[
      col('Mã', 'code', (value, row) => <Button type="link" onClick={() => setSelected(row)}>{value}</Button>),
      col('Khoản chi phí', 'name'), col('Ngày ghi nhận', 'doc_date', day),
      col('Bộ phận', 'department'), col('Giá trị ban đầu', 'original_value', currency), col('Đã phân bổ', 'allocated', currency),
      col('Chưa phân bổ', 'original_value', (value, row) => currency(value - row.allocated)),
      col('Thao tác', 'id', (_, row) => !row.allocation_plan_id && can('TOOL_REGISTER', 'update') &&
        <Button onClick={() => openAllocationPlan(setEditor, 'prepaid', row)}>Lập kế hoạch phân bổ</Button>),
    ]} />
    {selected && <Drawer open title={`${selected.code} · ${selected.name}`} onClose={() => setSelected(null)}>
      <p>Chứng từ nguồn: {selected.reference}</p><p>{selected.note}</p>
    </Drawer>}
  </Card>;
}

export const toolReports = [
  ['prepaid', 'Bảng phân bổ chi phí trả trước'],
  ['tool', 'Bảng phân bổ công cụ dụng cụ'],
  ['annual', 'Tổng hợp phân bổ CCDC theo năm'],
  ['retired', 'Chi tiết ghi giảm công cụ dụng cụ'],
  ['adjustments', 'Lịch sử điều chỉnh giá trị CCDC'],
  ['summary', 'Tổng hợp công cụ dụng cụ theo bộ phận'],
];

export function ToolCostReport({ kind }) {
  const [period, setPeriod] = useState(dayjs());
  const yearly = kind === 'annual';
  const history = kind === 'retired' || kind === 'adjustments';
  const list = useCosts('reports', { kind, ...(!history && (yearly ? { year: period.year() } : { period: months(period) })) });
  return <Card title={toolReports.find(([key]) => key === kind)?.[1]}>
    {!history && <Space style={{ marginBottom: 12 }}>
      <DatePicker picker={yearly ? 'year' : 'month'} format={yearly ? 'YYYY' : 'MM/YYYY'} value={period} allowClear={false}
        onChange={(value) => value && setPeriod(value)} />
    </Space>}
    <ErrorMessage query={list.query} />
    <Table {...list.props} columns={[
      col('Mã', 'code'), col('Tên', 'name'),
      ...(history ? [
        col('Ngày', 'date', day), ...(kind === 'adjustments' ? [col('Chênh lệch giá trị', 'delta', currency)] : []), col('Diễn giải', 'note'),
      ] : [
        ...(!yearly ? [col('Bộ phận chịu chi phí', 'department'), col('Kỳ', 'period_month', (value) => dayjs(value + '-01').format('MM/YYYY'))] : []),
        col('Đã phân bổ', 'amount', currency),
      ]),
    ]} />
  </Card>;
}
