import { useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, DatePicker, Descriptions, Drawer, Form, Input, InputNumber, Select, Space, Table, Tag } from 'antd';
import {
  CheckSquareOutlined, FileAddOutlined, LoginOutlined, LogoutOutlined, ProfileOutlined, SwapOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { apiFetch, apiRequest } from '../../api/client.js';
import { useCan } from '../../auth/usePermission.js';
import ScrollableModuleTabs from '../../components/ScrollableModuleTabs.jsx';
import ProcessDiagram from '../../components/ProcessDiagram.jsx';
import InventoryDocModal from '../warehouse/InventoryDocModal.jsx';
import { catalogApi } from '../../api/catalog.js';
import {
  AllocationPlans, openAllocationPlan, openToolAdjustment, openToolAllocation,
  PrepaidExpenses, ToolCostReport,
} from './ToolCostPanels.jsx';
import { AssetFinanceHistory, AssetOperationList, assetOperationLabels, openAssetOperation } from './AssetFinancePanels.jsx';
import { reportPath } from '../reports/reportLinks.js';
import './registers.css';

const money = (value) => typeof value === 'number' ? value.toLocaleString('vi-VN') + ' ₫' : '—';
const day = (value) => value ? dayjs(value).format('DD/MM/YYYY') : '—';
const col = (title, dataIndex, render) => ({ key: title, title, dataIndex, render });
const required = [{ required: true, message: 'Vui lòng nhập thông tin.' }];
const dateFormat = 'YYYY-MM-DD';
const statuses = { draft: 'Nháp', confirmed: 'Đã xác nhận', cancelled: 'Đã hủy', active: 'Đang sử dụng', retired: 'Đã ghi giảm', approved: 'Đã duyệt', closed: 'Đã đóng' };
const status = (value) => <Tag>{statuses[value] ?? value}</Tag>;

function useRegisterList(path, filters = {}) {
  const filterKey = JSON.stringify(filters);
  const [pagination, setPagination] = useState({ key: filterKey, page: 1 });
  const page = pagination.key === filterKey ? pagination.page : 1;
  const query = useQuery({
    queryKey: ['registers', path, filters, page],
    enabled: !!path,
    queryFn: async () => {
      const params = new URLSearchParams({ ...filters, page });
      const res = await apiRequest(`/registers/${path}?${params}`);
      const result = await res.json();
      if (!res.ok) throw new Error(result.error?.message ?? 'Không tải được dữ liệu.');
      return result;
    },
  });
  return { query, table: {
    rowKey: 'id', size: 'small', scroll: { x: 'max-content' }, loading: query.isFetching,
    dataSource: query.data?.data ?? [],
    pagination: { current: page, pageSize: 20, total: query.data?.total, showSizeChanger: false,
      onChange: (next) => setPagination({ key: filterKey, page: next }) },
  } };
}

function Failure({ query }) {
  return query.isError && <Alert showIcon type="error" message={query.error.message} />;
}

function EntryDrawer({ editor, close }) {
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState(null);
  const { message } = App.useApp();
  const cache = useQueryClient();
  const save = async (values) => {
    setBusy(true);
    try {
      const body = { ...values, ...editor.fixed, ...(values.date ? { date: values.date.format(dateFormat) } : {}) };
      const { path, payload } = editor.resolve?.(body) ?? { path: editor.path, payload: body };
      const saved = await apiFetch(`${editor.apiBase ?? '/registers'}/${path}`, { method: editor.method ?? 'POST', body: payload });
      message.success('Đã lưu hồ sơ.');
      await cache.invalidateQueries({ queryKey: ['registers'] });
      editor.onSaved?.(saved);
      close();
    } catch (error) {
      message.error(error.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer open width="min(560px, 100vw)" title={editor.title} onClose={busy ? undefined : close}
      footer={<Space><Button onClick={close} disabled={busy}>Đóng</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Lưu</Button></Space>}>
      <Form layout="vertical" form={form} onFinish={save} initialValues={{ date: dayjs(), ...editor.initial }}>
        {editor.fields}
        {editor.setup && <Button onClick={() => editor.setup.open(
          (next) => setSetup({ ...next, onSaved: (saved) => editor.setup.complete?.(saved, form) }), form,
        )}>{editor.setup.label}</Button>}
      </Form>
      {setup && <EntryDrawer editor={setup} close={() => setSetup(null)} />}
    </Drawer>
  );
}

const field = (name, label, input = <Input />, optional = false) =>
  <Form.Item name={name} label={label} rules={optional ? [] : required}>{input}</Form.Item>;
const dateField = () => field('date', 'Ngày chứng từ', <DatePicker format="DD/MM/YYYY" />);
const amountField = (name, label, min = 0) => field(name, label, <InputNumber min={min} max={1e12} precision={0} addonAfter="₫" />);
const noteField = (label = 'Diễn giải') => field('note', label, <Input.TextArea rows={3} maxLength={500} />);

function moneyAccountsQuery(kind) {
  return { queryKey: ['registers', kind, 'accounts'], queryFn: () => apiFetch(`/registers/${kind}/accounts`) };
}

function MoneyAccountField({ kind, accountLabel }) {
  const accounts = useQuery(moneyAccountsQuery(kind));
  const options = (accounts.data ?? []).map((row) => ({ value: row.id, label: [row.code, row.name, row.account_number].filter(Boolean).join(' – ') }));
  return <>
    <Failure query={accounts} />
    {field('accountId', accountLabel, <Select options={options} loading={accounts.isLoading} placeholder={`Chọn ${accountLabel.toLowerCase()}`} />)}
    {!options.length && accounts.isSuccess && <Alert showIcon type="info" style={{ marginBottom: 12 }}
      message={`Chưa có ${accountLabel.toLowerCase()}. Thêm ngay tại đây rồi tiếp tục nhập phiếu.`} />}
  </>;
}

function moneyAccountEditor(kind, label, row) {
  const cash = kind === 'cash';
  return {
    title: `${row ? 'Sửa' : 'Khai báo'} ${label.toLowerCase()}`,
    path: row ? `${kind}/accounts/${row.id}` : `${kind}/accounts`,
    method: row ? 'PUT' : 'POST',
    fixed: row && { version: row.version },
    initial: row && { code: row.code, name: row.name, bankName: row.bank_name ?? '', bankBranch: row.bank_branch ?? '',
      accountNumber: row.account_number ?? '', accountHolder: row.account_holder ?? '', custodian: row.custodian ?? '',
      ledgerAccount: row.ledger_account ?? '', note: row.note },
    fields: <>
      {field('code', cash ? 'Mã quỹ' : 'Mã tài khoản nội bộ', <Input maxLength={50} placeholder={cash ? 'VD QUY-HN' : 'VD NH-HN-01'} />)}
      {field('name', cash ? 'Tên quỹ' : 'Tên dùng để tra cứu', <Input maxLength={300} placeholder={cash ? 'VD Quỹ tiền mặt nhà máy' : 'VD Tài khoản thanh toán nhà máy'} />)}
      {cash ? field('custodian', 'Thủ quỹ / người phụ trách', <Input maxLength={300} />, true) : <>
        {field('bankName', 'Tên ngân hàng', <Input maxLength={200} placeholder="Nhập theo thông tin ngân hàng" />)}
        {field('bankBranch', 'Chi nhánh / phòng giao dịch', <Input maxLength={200} />, true)}
        {field('accountNumber', 'Số tài khoản ngân hàng', <Input maxLength={50} placeholder="Nhập số tài khoản, giữ các số 0 đầu" />)}
        {field('accountHolder', 'Tên chủ tài khoản', <Input maxLength={300} placeholder="Nhập đúng tên trên hồ sơ ngân hàng" />)}
      </>}
      <Form.Item label="Đồng tiền theo dõi"><Input value="VND" readOnly /></Form.Item>
      {field('ledgerAccount', 'Tài khoản kế toán tham chiếu', <Input maxLength={50} placeholder="Nhập mã theo hệ thống tài khoản của đơn vị" />, true)}
      {field('note', 'Ghi chú', <Input.TextArea maxLength={500} />, true)}
    </>,
  };
}

function MoneyEntryDetail({ kind, entry, close }) {
  const query = useQuery({ queryKey: ['registers', kind, 'entries', entry.id],
    queryFn: () => apiFetch(`/registers/${kind}/entries/${entry.id}`) });
  const data = query.data;
  return <Drawer open title={`${entry.label} · ${entry.doc_no}`} width="min(700px, 100vw)" onClose={close}>
    <Failure query={query} />
    {data && <Descriptions bordered size="small" column={1} items={[
      ['Đơn vị theo hồ sơ hiện tại', data.company?.name], ['Địa chỉ đơn vị', data.company?.address],
      ['Ngày chứng từ', day(data.entry_date)], ['Quỹ / tài khoản', data.account_name],
      ...(kind === 'bank' ? [['Ngân hàng', data.bank_name], ['Số tài khoản', data.account_number]] : []),
      ['Đối tượng giao dịch', data.counterparty_name], ['Địa chỉ đối tượng', data.counterparty_address],
      ['Số tiền', money(data.amount)], ['Bằng chữ', data.amount_in_words],
      ['Diễn giải', data.note], ['Tham chiếu', data.reference], ['Số chứng từ gốc kèm theo', data.original_document_count],
      ['Người lập', data.created_by_name], ['Người xác nhận trên hệ thống', data.confirmed_by_name],
    ].map(([label, value]) => ({ key: label, label, children: value === '' || value == null ? '—' : value }))} />}
  </Drawer>;
}

export function RegisterReportDirectory({ group, reports }) {
  return <Card title="Danh sách báo cáo">
    <Table rowKey="key" size="middle" pagination={false} dataSource={reports.map(([key, title]) => ({ key, title }))}
      columns={[
        { title: 'Tên báo cáo', dataIndex: 'title', render: (title, row) => <Link to={reportPath(group, row.key)}>{title}</Link> },
      ]} />
  </Card>;
}

export const moneyReports = (kind) => {
  const cash = kind === 'cash';
  return [
    ['daily', cash ? 'Bảng kê số dư tiền mặt theo ngày' : 'Bảng kê số dư ngân hàng theo ngày'],
    ['forecast', 'Dự báo dòng tiền'],
    ['receipts', cash ? 'Sổ nhật ký thu tiền' : 'Bảng kê báo có'],
    ['book', cash ? 'Sổ chi tiết quỹ tiền mặt' : 'Sổ chi tiết tiền gửi ngân hàng'],
    ['payments', cash ? 'Sổ nhật ký chi tiền' : 'Bảng kê báo nợ'],
    ...(!cash ? [['loans', 'Tổng hợp khế ước đi vay']] : []),
  ];
};

export function MoneyReport({ kind, report, title }) {
  const accounts = useQuery(moneyAccountsQuery(kind));
  const options = (accounts.data ?? []).map((row) => ({ value: row.id, label: `${row.code} – ${row.name}` }));
  if (report === 'loans') return <BankLoans />;
  return <>
    <Failure query={accounts} />
    {report === 'forecast' ? <CashForecast kind={kind} accounts={options} />
      : <TreasuryReports kind={kind} accounts={options} reportKey={report} title={title} />}
  </>;
}

export function MoneyPage({ kind, openingView = false }) {
  const { can } = useCan();
  const permission = kind === 'cash' ? 'CASH_REGISTER' : 'BANK_REGISTER';
  const cash = kind === 'cash';
  const accountLabel = cash ? 'Quỹ tiền mặt' : 'Tài khoản ngân hàng';
  const labels = { opening: 'Số dư đầu kỳ', receipt: cash ? 'Phiếu thu' : 'Báo có', payment: cash ? 'Phiếu chi' : 'Báo nợ', check: cash ? 'Kiểm kê quỹ' : 'Đối chiếu sao kê' };
  const [params, setParams] = useSearchParams();
  const validTabs = ['accounts', 'entries', 'check', 'forecast', 'reports', ...(cash ? [] : ['loans'])];
  const tab = validTabs.includes(params.get('tab')) ? params.get('tab') : 'process';
  const legacyOpening = tab === 'entries' && params.get('mode') === 'opening';
  const openingOnly = openingView || legacyOpening;
  const setTab = (next) => setParams({ tab: next }, { replace: true });
  const [accountId, setAccountId] = useState();
  const [editor, setEditor] = useState(null);
  const [detail, setDetail] = useState(null);
  const accounts = useQuery(moneyAccountsQuery(kind));
  const checkOnly = tab === 'check';
  const entryKind = openingOnly ? 'opening' : checkOnly ? 'check' : 'transactions';
  const entries = useRegisterList(openingOnly || ['entries', 'check'].includes(tab) ? kind : null, { ...(accountId ? { accountId } : {}), entryKind });
  const options = (accounts.data ?? []).map((a) => ({ value: a.id, label: `${a.code} – ${a.name}` }));
  const canCreate = can(permission, 'create');
  const createAccount = () => setEditor(moneyAccountEditor(kind, accountLabel));
  const createEntry = (entryKind) => setEditor({
    title: labels[entryKind], path: kind, fixed: { kind: entryKind }, initial: { accountId },
    setup: canCreate && { label: `Khai báo ${accountLabel.toLowerCase()}`,
      open: (show) => show(moneyAccountEditor(kind, accountLabel)),
      complete: (row, form) => form.setFieldValue('accountId', row.id) },
    fields: <><MoneyAccountField kind={kind} accountLabel={accountLabel} />{dateField()}
    {amountField('amount', entryKind === 'opening' ? 'Số dư đầu kỳ' : entryKind === 'check' ? 'Số dư thực tế' : 'Số tiền', ['receipt', 'payment'].includes(entryKind) ? 1 : 0)}
      {['receipt', 'payment'].includes(entryKind) && <>
        {field('counterpartyName', cash ? (entryKind === 'receipt' ? 'Người nộp tiền' : 'Người nhận tiền') : 'Tên đối tác giao dịch', <Input maxLength={300} />)}
        {field('counterpartyAddress', 'Địa chỉ người nộp, người nhận hoặc đối tác', <Input maxLength={500} />)}
        {field('originalDocumentCount', 'Số chứng từ gốc kèm theo', <InputNumber min={0} max={99999} precision={0} />, true)}
      </>}
      {field('reference', cash ? 'Chứng từ tham chiếu' : 'Mã giao dịch / sao kê', <Input />, cash || !['receipt', 'payment'].includes(entryKind))}
      {noteField()}</>,
  });
  const createLoan = () => setEditor({
    title: 'Lập khế ước đi vay', path: 'bank/loans',
    resolve: ({ maturityDate, ...payload }) => ({ path: 'bank/loans', payload: { ...payload, maturityDate: maturityDate.format(dateFormat) } }),
    fields: <>
      {field('agreementNo', 'Số khế ước')}{field('lender', 'Bên cho vay')}
      {field('accountId', 'Tài khoản nhận giải ngân', <Select options={options} placeholder="Chọn tài khoản" />)}
      {field('date', 'Ngày ký', <DatePicker format="DD/MM/YYYY" />)}
      {field('maturityDate', 'Ngày đáo hạn', <DatePicker format="DD/MM/YYYY" />)}
      {amountField('principalLimit', 'Số gốc theo khế ước', 1)}{noteField()}
    </>,
  });
  const accountsCard = <Card title={accountLabel} extra={can(permission, 'create') && <Button type="primary" onClick={createAccount}>Thêm</Button>}>
    <Failure query={accounts} />
    <Table rowKey="id" loading={accounts.isLoading} dataSource={accounts.data ?? []} scroll={{ x: 'max-content' }} columns={[
      col('Mã', 'code'), col('Tên', 'name'),
      ...(cash ? [col('Thủ quỹ / người phụ trách', 'custodian')] : [
        col('Ngân hàng', 'bank_name'), col('Chi nhánh', 'bank_branch'), col('Số tài khoản', 'account_number'),
        col('Chủ tài khoản', 'account_holder'), col('Hồ sơ', 'account_number', (number) => number ? 'Đã khai báo' : 'Cần bổ sung'),
      ]),
      col('Tài khoản kế toán tham chiếu', 'ledger_account'), col('Số dư đã xác nhận (VND)', 'balance', money),
      ...(can(permission, 'update') ? [col('Thao tác', 'id', (_, row) =>
        <Button size="small" onClick={() => setEditor(moneyAccountEditor(kind, accountLabel, row))}>Sửa</Button>)] : []),
    ]} />
  </Card>;
  const entriesCard = <Card title={openingOnly ? (cash ? 'Số dư quỹ tiền mặt đầu kỳ' : 'Số dư tài khoản ngân hàng đầu kỳ')
    : checkOnly ? labels.check : cash ? 'Thu, chi tiền mặt' : 'Thu, chi tiền gửi'}
    extra={cash && legacyOpening && <Link to="/opening-balance">Số dư ban đầu</Link>}>
    <Space wrap style={{ marginBottom: 16 }}>
      <Select allowClear style={{ minWidth: 220 }} options={options} value={accountId} onChange={setAccountId} placeholder={accountLabel} />
      {canCreate && !options.length && <Button onClick={createAccount}>Khai báo {accountLabel.toLowerCase()}</Button>}
      {canCreate && Object.entries(labels).filter(([key]) => openingOnly ? key === 'opening' : checkOnly ? key === 'check' : key !== 'check')
        .map(([key, label]) => <Button key={key} type="primary" onClick={() => createEntry(key)}>{label}</Button>)}
    </Space>
    <Failure query={entries.query} />
    <Table {...entries.table} columns={[
      col('Ngày', 'entry_date', day), col('Số chứng từ', 'doc_no', (value, row) =>
        <Button type="link" onClick={() => setDetail({ ...row, label: labels[row.kind] })}>{value}</Button>),
      ...(!openingOnly ? [col('Loại', 'kind', (value) => labels[value])] : []),
      col(accountLabel, 'account_name'), col(openingOnly ? 'Số dư đầu kỳ' : 'Số tiền / số dư thực tế', 'amount', money),
      ...(!openingOnly && !checkOnly ? [col('Đối tượng', 'counterparty_name'), col('Địa chỉ đối tượng', 'counterparty_address'),
        col('Chứng từ gốc kèm theo', 'original_document_count')] : []),
      ...(!openingOnly ? [
        col('Số dư theo sổ khi đối chiếu', 'book_amount', money),
        col('Chênh lệch', 'book_amount', (value, row) => money(value == null ? null : row.amount - value)),
        col('Số dư sau phát sinh', 'running_balance', money),
      ] : []),
      col('Tham chiếu', 'reference'), col('Diễn giải', 'note'), col('Trạng thái', 'status', status),
      col('Thao tác', 'id', (_, row) => row.status === 'draft' && <Space>
        {[['approve', 'Xác nhận'], ['cancel', 'Hủy nháp']].filter(([action]) => can(permission, action)).map(([action, label]) => (
          <Button key={action} size="small" onClick={() => setEditor({ title: `${label} ${row.doc_no}`,
            path: `${kind}/${row.id}/${action}`, fields: field('reason', 'Lý do / ý kiến', <Input.TextArea rows={3} />) })}>{label}</Button>
        ))}
      </Space>),
    ]} />
  </Card>;
  if (!cash && legacyOpening && !openingView) return <Navigate replace to="/opening-balance?section=bank" />;
  if (openingOnly) return <>
    {entriesCard}
    {detail && <MoneyEntryDetail kind={kind} entry={detail} close={() => setDetail(null)} />}
    {editor && <EntryDrawer editor={editor} close={() => setEditor(null)} />}
  </>;
  if (tab === 'reports' || tab === 'forecast') {
    return <Navigate replace to={reportPath(kind, tab === 'forecast' ? tab : params.get('report'))} />;
  }
  const diagramNodes = [
    ['receipt', 'Thu tiền', LoginOutlined, 135, 72, 'up'],
    ['payment', 'Chi tiền', LogoutOutlined, 135, 236, 'down'],
    ['check', cash ? labels.check : 'Đối chiếu ngân hàng', CheckSquareOutlined, 390, 72, 'up'],
  ].map(([key, label, Icon, x, y, tick]) => ({
    key, label, Icon, x, y, tick, allowed: canCreate,
    actionHint: `Mở biểu mẫu ${labels[key].toLowerCase()}`,
  }));
  const process = <div className="treasury-process">
    <ProcessDiagram title={cash ? 'Nghiệp vụ tiền mặt' : 'Nghiệp vụ tiền gửi'} nodes={diagramNodes}
      axisY={155} axisStartX={75} height={310} width={570} onSelectNode={(node) => createEntry(node.key)} />
  </div>;
  const loans = tab === 'loans';
  const activeTab = ['accounts', 'check', 'loans'].includes(tab) ? 'entries' : tab;
  const entriesView = tab === 'accounts' ? accountsCard
    : loans ? <BankLoans accounts={options} createLoan={createLoan} setEditor={setEditor} /> : entriesCard;
  return <>
    <ScrollableModuleTabs activeKey={activeTab} onChange={setTab} items={[
      { key: 'process', label: 'Quy trình', children: process },
      { key: 'entries', label: 'Thu, chi tiền', children: entriesView },
    ]} />
    {tab === 'entries' && <Space style={{ marginTop: 10 }}>
      <Button type="link" onClick={() => setTab('accounts')}>{accountLabel}</Button>
      <Button type="link" onClick={() => setTab('check')}>{cash ? 'Kiểm kê quỹ' : 'Đối chiếu ngân hàng'}</Button>
      {!cash && <Button type="link" onClick={() => setTab('loans')}>Khế ước đi vay</Button>}
      {!cash && canCreate && <Button type="link" onClick={createLoan} disabled={!options.length}>Lập khế ước đi vay</Button>}
    </Space>}
    {['accounts', 'check', 'loans'].includes(tab) && <Button type="link" onClick={() => setTab('entries')}>Về thu, chi tiền</Button>}
    {detail && <MoneyEntryDetail kind={kind} entry={detail} close={() => setDetail(null)} />}
    {editor && <EntryDrawer editor={editor} close={() => setEditor(null)} />}
  </>;
}

function CashForecast({ kind, accounts }) {
  const [accountId, setAccountId] = useState();
  const [range, setRange] = useState(() => [dayjs(), dayjs().add(30, 'day')]);
  const [from, to] = range.map((date) => date.format(dateFormat));
  const selectedId = accountId ?? accounts[0]?.value;
  const query = useQuery({
    queryKey: ['registers', kind, 'forecast', selectedId, from, to],
    enabled: !!selectedId,
    queryFn: () => apiFetch(`/registers/${kind}/forecast?${new URLSearchParams({ accountId: selectedId, from, to })}`),
  });
  return <Card title="Dự báo dòng tiền">
    <Space wrap style={{ marginBottom: 12 }}>
      <Select value={selectedId} onChange={setAccountId} options={accounts} placeholder="Chọn quỹ hoặc tài khoản" style={{ minWidth: 240 }} />
      <DatePicker.RangePicker allowClear={false} value={range} format="DD/MM/YYYY" onChange={(value) => value && setRange(value)} />
    </Space>
    <Alert showIcon type="info" style={{ marginBottom: 12 }} message="Dự báo giả định các phiếu thu chi nháp trong kỳ đều được xác nhận đúng ngày ghi trên phiếu." />
    <Failure query={query} />
    {query.data && <Space wrap style={{ marginBottom: 12 }}>
      <Tag>Số dư trước kỳ: {money(query.data.opening)}</Tag><Tag>Số dư dự kiến cuối kỳ: {money(query.data.closing)}</Tag>
    </Space>}
    <Table rowKey="entry_date" size="small" loading={query.isFetching} dataSource={query.data?.rows ?? []}
      columns={[
        col('Ngày', 'entry_date', day), col('Thu / số dư đã xác nhận', 'confirmed_in', money), col('Chi đã xác nhận', 'confirmed_out', money),
        col('Thu dự kiến', 'planned_in', money), col('Chi dự kiến', 'planned_out', money), col('Số dư dự kiến', 'balance', money),
      ]} />
  </Card>;
}

function TreasuryReports({ kind, accounts, title, reportKey: key }) {
  const [accountId, setAccountId] = useState();
  const [range, setRange] = useState(() => [dayjs().startOf('month'), dayjs().endOf('month')]);
  const daily = key === 'daily';
  const [from, to] = range.map((date) => date.format(dateFormat));
  const selectedId = accountId ?? accounts[0]?.value;
  const balances = useQuery({
    queryKey: ['registers', kind, 'daily-balances', selectedId, from, to],
    enabled: daily && !!selectedId,
    queryFn: () => apiFetch(`/registers/${kind}/daily-balances?${new URLSearchParams({ accountId: selectedId, from, to })}`),
  });
  const book = useRegisterList(!daily && selectedId ? kind : null, {
    accountId: selectedId, from, to, status: 'confirmed',
    entryKind: { book: 'transactions', receipts: 'receipt', payments: 'payment' }[key],
  });
  return <Card title={title}>
    <Space wrap style={{ marginBottom: 16 }}>
      <Select value={selectedId} style={{ minWidth: 220 }} options={accounts} placeholder="Chọn quỹ hoặc tài khoản" onChange={setAccountId} />
      <DatePicker.RangePicker value={range} format="DD/MM/YYYY" allowClear={false} onChange={(value) => value?.every(Boolean) && setRange(value)} />
    </Space>
    <Failure query={daily ? balances : book.query} />
    {daily ? <Table rowKey="date" size="small" loading={balances.isFetching} dataSource={balances.data ?? []}
      pagination={{ pageSize: 20, showSizeChanger: false }} scroll={{ x: 'max-content' }}
      columns={[
        col('Ngày', 'date', day), col('Số dư đầu ngày', 'opening', money), col('Thu trong ngày', 'receipts', money),
        col('Chi trong ngày', 'payments', money), col('Số dư cuối ngày', 'closing', money),
      ]} /> : <Table {...book.table} columns={[
        col('Ngày chứng từ', 'entry_date', day), col('Số chứng từ', 'doc_no'), col('Diễn giải', 'note'), col('Tham chiếu', 'reference'),
        col('Thu', 'amount', (value, row) => row.kind === 'receipt' ? money(value) : '—'),
        col('Chi', 'amount', (value, row) => row.kind === 'payment' ? money(value) : '—'),
        col('Số dư sau phát sinh', 'running_balance', money),
      ]} />}
  </Card>;
}

function ConfirmedBankEntrySelect({ accountId, ...props }) {
  const [q, setQ] = useState('');
  const entries = useRegisterList('bank', { accountId, q, entryKind: 'transactions', status: 'confirmed' });
  return <Select {...props} showSearch filterOption={false} placeholder="Tìm số chứng từ hoặc mã sao kê"
    onSearch={(value) => setQ(value.slice(0, 100))} loading={entries.query.isFetching}
    notFoundContent={entries.query.isError ? entries.query.error.message : undefined}
    options={entries.table.dataSource.filter((row) => row.kind !== 'opening').map((row) => ({
      value: row.id, label: `${row.doc_no} · ${row.kind === 'receipt' ? 'Báo có' : 'Báo nợ'} · ${money(row.amount)}`,
    }))} />;
}

function BankLoans({ accounts = [], createLoan, setEditor } = {}) {
  const { can } = useCan();
  const [selected, setSelected] = useState(null);
  const listing = useRegisterList('bank/loans');
  const movements = useQuery({
    queryKey: ['registers', 'bank', 'loan-movements', selected?.id],
    enabled: !!selected,
    queryFn: () => apiFetch(`/registers/bank/loans/${selected.id}/movements`),
  });
  const addMovement = (row) => setEditor({
    title: `Liên kết giải ngân, trả nợ · ${row.agreement_no}`, path: `bank/loans/${row.id}/movements`,
    fields: <>
      {field('entryId', 'Báo có hoặc báo nợ đã xác nhận', <ConfirmedBankEntrySelect accountId={row.account_id} />)}
      {amountField('principal', 'Phần tiền gốc')}
      <Alert showIcon type="info" message="Với báo nợ, phần chênh giữa số tiền chứng từ và tiền gốc được theo dõi là lãi/phí." />
    </>,
  });
  return <Card title={setEditor ? 'Khế ước đi vay' : 'Tổng hợp khế ước đi vay'}
    extra={createLoan && can('BANK_REGISTER', 'create') && <Button type="primary" disabled={!accounts.length} onClick={createLoan}>Lập khế ước</Button>}>
    <Failure query={listing.query} />
    <Table {...listing.table} columns={[
      col('Số khế ước', 'agreement_no', (value, row) => <Button type="link" onClick={() => setSelected(row)}>{value}</Button>),
      col('Bên cho vay', 'lender'), col('Tài khoản', 'account_name'), col('Ngày ký', 'signed_date', day), col('Đáo hạn', 'maturity_date', day),
      col('Gốc theo khế ước', 'principal_limit', money), col('Đã giải ngân', 'drawn', money), col('Đã trả gốc', 'repaid', money),
      col('Dư nợ gốc', 'outstanding', money), col('Lãi/phí đã chi', 'charges', money), col('Trạng thái', 'status', status),
      ...(setEditor ? [col('Thao tác', 'id', (_, row) => row.status === 'active' && <Space>
        {can('BANK_REGISTER', 'approve') && <Button size="small" onClick={() => addMovement(row)}>Liên kết chứng từ</Button>}
        {can('BANK_REGISTER', 'cancel') && row.drawn === 0 && row.repaid === 0 && row.charges === 0 && <Button size="small" onClick={() => setEditor({
          title: `Hủy khế ước ${row.agreement_no}`, path: `bank/loans/${row.id}/cancel`,
          fields: field('reason', 'Lý do hủy', <Input.TextArea rows={3} />),
        })}>Hủy</Button>}
      </Space>)] : []),
    ]} />
    {selected && <Drawer open title={`Phát sinh khế ước · ${selected.agreement_no}`} width="min(820px, 100vw)" onClose={() => setSelected(null)}>
      <p>{selected.note}</p>
      <Failure query={movements} />
      <Table rowKey="id" size="small" loading={movements.isFetching} dataSource={movements.data ?? []}
        columns={[
          col('Ngày', 'entry_date', day), col('Chứng từ', 'doc_no'), col('Loại', 'kind', (kind) => kind === 'receipt' ? 'Giải ngân' : 'Trả nợ'),
          col('Số tiền', 'amount', money), col('Tiền gốc', 'principal', money),
        ]} />
    </Drawer>}
  </Card>;
}

const eventNames = { register: 'Ghi tăng', move: 'Điều chuyển', check: 'Kiểm kê', retire: 'Ghi giảm' };
const conditions = { present: 'Có đủ', damaged: 'Hư hỏng', missing: 'Không tìm thấy' };

function ActiveEquipmentSelect({ kind, ownership, ...props }) {
  const [q, setQ] = useState('');
  const listing = useRegisterList(kind, { status: 'active', q, ...(ownership ? { ownership } : {}) });
  return <Select {...props} showSearch filterOption={false} loading={listing.query.isFetching}
    onSearch={(value) => setQ(value.slice(0, 100))} placeholder="Tìm theo mã hoặc tên"
    options={listing.table.dataSource.map((row) => ({ value: `${row.id}:${row.version}`, label: `${row.code} – ${row.name}` }))} />;
}

const assetTabs = ['register', 'depreciation', 'revaluation', 'move', 'retire', 'check'];
export const assetReports = [
  ['asset-register', 'Sổ tài sản cố định'],
  ['annual', 'Bảng khấu hao tài sản cố định theo năm'],
  ['cards', 'Thẻ tài sản cố định'],
  ['summary', 'Tổng hợp tài sản cố định theo bộ phận'],
  ['ownership', 'Lịch sử chuyển quyền sở hữu'],
];
const valuation = (row) => row.valuation_json ? JSON.parse(row.valuation_json) : null;

export function EquipmentPage({ kind, assetReport }) {
  const { can } = useCan();
  const tools = kind === 'tools';
  const title = tools ? 'Công cụ dụng cụ' : 'Tài sản cố định';
  const permission = tools ? 'TOOL_REGISTER' : 'ASSET_REGISTER';
  const [params, setParams] = useSearchParams();
  const equipmentTabs = ['register', 'reports', ...(tools ? ['manage', 'prepaid'] : ['register-events', ...assetTabs.slice(1)])];
  const tab = equipmentTabs.includes(params.get('tab')) ? params.get('tab') : 'process';
  const setTab = (next) => setParams({ tab: next }, { replace: true });
  const [editor, setEditor] = useState(null);
  const [historyRow, setHistoryRow] = useState(null);
  const listing = useRegisterList(['register', 'manage'].includes(tab) || assetReport ? kind : null);
  const history = useQuery({
    queryKey: ['registers', kind, historyRow?.id, 'events'], enabled: !!historyRow,
    queryFn: () => apiFetch(`/registers/${kind}/${historyRow.id}/events`),
  });
  const create = () => setEditor({ title: `Ghi tăng ${title.toLowerCase()}`, path: kind, initial: { ownership: 'owned' },
    fields: <>{field('code', 'Mã hồ sơ')}{field('name', 'Tên')}{dateField()}{field('department', 'Bộ phận sử dụng')}
      {field('responsibleName', 'Người phụ trách')}{amountField('initialValue', tools ? 'Giá trị ban đầu' : 'Nguyên giá', 1)}
      {field('reference', 'Số chứng từ gốc')}
      {!tools && <>
        {field('ownership', 'Hình thức sở hữu', <Select options={[
          { value: 'owned', label: 'Tài sản sở hữu' }, { value: 'finance_lease', label: 'Thuê tài chính' },
        ]} />)}
        <Form.Item noStyle shouldUpdate={(old, next) => old.ownership !== next.ownership}>
          {({ getFieldValue }) => getFieldValue('ownership') === 'finance_lease' && field('leaseReference', 'Số hợp đồng thuê tài chính')}
        </Form.Item>
      </>}
      {noteField()}</>,
  });
  const addEvent = (row, eventKind) => setEditor({
    title: row ? `${eventNames[eventKind]} – ${row.code}` : `${eventNames[eventKind]} ${title.toLowerCase()}`,
    fixed: { kind: eventKind },
    resolve: ({ equipment, ...payload }) => {
      const [id, version] = row ? [row.id, row.version] : equipment.split(':').map(Number);
      return { path: `${kind}/${id}/events`, payload: { ...payload, version } };
    },
    fields: <>{!row && field('equipment', title, <ActiveEquipmentSelect kind={kind} />)}
      {dateField()}{eventKind === 'move' && <>{field('department', 'Bộ phận nhận')}{field('responsibleName', 'Người tiếp nhận')}</>}
      {eventKind === 'check' && field('condition', 'Kết quả thực tế', <Select options={Object.entries(conditions).map(([value, label]) => ({ value, label }))} />)}
      {noteField(eventKind === 'retire' ? 'Lý do ghi giảm' : 'Diễn giải')}</>,
  });
  const manage = !assetReport && (tools ? tab === 'manage' : tab === 'register');
  const register = <Card title={tools && manage ? 'Quản lý công cụ dụng cụ' : tools ? 'Sổ theo dõi công cụ dụng cụ'
    : assetReport === 'cards' ? 'Thẻ tài sản cố định' : 'Sổ tài sản cố định'}
    extra={manage && can(permission, 'create') && <Button type="primary" onClick={create}>Ghi tăng</Button>}>
    <Failure query={listing.query} />
    <Table {...listing.table} columns={[
      col('Mã', 'code', (value, row) => <Button type="link" onClick={() => setHistoryRow(row)}>{value}</Button>),
      col('Tên', 'name'), col('Ngày ghi tăng', 'registered_date', day), col('Bộ phận', 'department'), col('Người phụ trách', 'responsible_name'),
      col(tools ? 'Giá trị ban đầu' : 'Nguyên giá', 'initial_value', money), col('Chứng từ gốc', 'reference'), col('Trạng thái', 'status', status),
      ...(tools ? [
        col('Giá trị sau điều chỉnh', 'adjusted_value', money), col('Đã phân bổ', 'allocated_value', money),
        col('Chưa phân bổ', 'adjusted_value', (value, row) => money(value - row.allocated_value)),
      ] : [
        col('Sở hữu', 'ownership', (value) => value === 'finance_lease' ? 'Thuê tài chính' : 'Sở hữu'),
        col('Nguyên giá đang theo dõi', 'valuation_json', (_, row) => money(valuation(row)?.gross ?? row.initial_value)),
        col('Khấu hao lũy kế', 'valuation_json', (_, row) => money(valuation(row)?.accumulated ?? 0)),
        col('Giá trị còn lại', 'valuation_json', (_, row) => {
          const value = valuation(row);
          return money(value ? value.gross - value.accumulated : row.initial_value);
        }),
      ]),
      ...(manage ? [col('Thao tác', 'id', (_, row) => row.status === 'active' && can(permission, 'update') && <Space>
        {['move', 'check', 'retire'].map((key) => <Button key={key} size="small" onClick={() => addEvent(row, key)}>{eventNames[key]}</Button>)}
        {tools && !row.allocation_plan_id && <Button size="small" onClick={() => openAllocationPlan(setEditor, 'tool', row)}>Lập kế hoạch phân bổ</Button>}
        {!tools && !row.valuation_json && <Button size="small" onClick={() => openAssetOperation(setEditor, 'plan', ActiveEquipmentSelect, row)}>Lập kế hoạch khấu hao</Button>}
        {!tools && valuation(row)?.nextMonth && <Button size="small" onClick={() => openAssetOperation(setEditor, 'depreciation', ActiveEquipmentSelect, row)}>Tính khấu hao</Button>}
      </Space>)] : []),
    ]} />
  </Card>;
  const toolNodes = [
    ['register', eventNames.register, FileAddOutlined, 80, 144, null, create, 'create'],
    ['move', eventNames.move, SwapOutlined, 220, 68, 'up', () => addEvent(null, 'move'), 'update'],
    ['adjustment', 'Điều chỉnh', ProfileOutlined, 220, 227, 'down', () => openToolAdjustment(setEditor, ActiveEquipmentSelect), 'update'],
    ['allocation', 'Phân bổ', ProfileOutlined, 367, 68, 'up', () => openToolAllocation(setEditor, ActiveEquipmentSelect), 'update'],
    ['retire', eventNames.retire, LogoutOutlined, 367, 227, 'down', () => addEvent(null, 'retire'), 'update'],
    ['check', eventNames.check, CheckSquareOutlined, 515, 227, 'down', () => addEvent(null, 'check'), 'update'],
  ].map(([key, label, Icon, x, y, tick, open, action]) => ({ key, label, Icon, x, y, tick, open, allowed: can(permission, action) }));
  const toolsProcess = <div className="treasury-process">
    <ProcessDiagram title="Nghiệp vụ công cụ dụng cụ và chi phí trả trước" nodes={toolNodes}
      axisY={144} axisStartX={146} height={294} width={600} onSelectNode={(node) => node.open()} />
  </div>;
  const assetAction = (key) => {
    if (key === 'register') return create;
    if (['move', 'retire', 'check'].includes(key)) return () => addEvent(null, key);
    return () => openAssetOperation(setEditor, key, ActiveEquipmentSelect);
  };
  const assetNodes = [
    ['register', FileAddOutlined, 80, 144, null], ['move', SwapOutlined, 223, 68, 'up'],
    ['revaluation', ProfileOutlined, 223, 233, 'down'], ['depreciation', ProfileOutlined, 375, 68, 'up'],
    ['retire', LogoutOutlined, 375, 233, 'down'], ['ownership', SwapOutlined, 527, 68, 'up'],
    ['check', CheckSquareOutlined, 527, 233, 'down'],
  ].map(([key, Icon, x, y, tick]) => ({
    key, Icon, x, y, tick, label: assetOperationLabels[key], allowed: can(permission, key === 'register' ? 'create' : 'update'),
  }));
  const assetsProcess = <div className="treasury-process">
    <ProcessDiagram title="Nghiệp vụ tài sản cố định" nodes={assetNodes} axisY={144} axisStartX={146} height={300} width={625}
      onSelectNode={(node) => assetAction(node.key)()} />
  </div>;
  if (!assetReport && tab === 'reports') return <Navigate replace to={reportPath(kind, params.get('report'))} />;
  return <>
    {assetReport ? register : <ScrollableModuleTabs activeKey={tab} onChange={setTab} items={[
      { key: 'process', label: 'Quy trình', children: tools ? toolsProcess : assetsProcess },
      { key: 'register', label: tools ? 'Sổ theo dõi công cụ dụng cụ' : 'Sổ tài sản', children: register },
      ...(tools ? [
        { key: 'manage', label: 'Quản lý công cụ dụng cụ', children: <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          {register}<AllocationPlans setEditor={setEditor} ToolSelect={ActiveEquipmentSelect} />
        </Space> },
        { key: 'prepaid', label: 'Chi phí trả trước', children: <PrepaidExpenses setEditor={setEditor} /> },
      ] : [['register-events', 'register'], ...assetTabs.slice(1).map((key) => [key, key])].map(([key, operation]) => ({
        key, label: assetOperationLabels[operation],
        children: <AssetOperationList key={key} kind={operation}
          onCreate={can(permission, operation === 'register' ? 'create' : 'update') ? assetAction(operation) : undefined} />,
      }))),
    ]} />}
    {editor && <EntryDrawer editor={editor} close={() => setEditor(null)} />}
    {historyRow && <Drawer open title={`Lịch sử – ${historyRow.code}`} width={840} onClose={() => setHistoryRow(null)}>
      <Failure query={history} />
      <Table rowKey="id" loading={history.isLoading} dataSource={history.data ?? []} scroll={{ x: 'max-content' }} columns={[
        col('Ngày', 'event_date', day), col('Nghiệp vụ', 'kind', (value) => eventNames[value]), col('Người ghi nhận', 'actor'),
        col('Bộ phận', 'snapshot', (value) => value.department), col('Người phụ trách', 'snapshot', (value) => value.responsible_name),
        col('Kết quả kiểm kê', 'snapshot', (value) => conditions[value.condition]), col('Diễn giải', 'note'),
      ]} />
      {!tools && <AssetFinanceHistory assetId={historyRow.id} />}
    </Drawer>}
  </>;
}

export function EquipmentReport({ kind, report, title }) {
  if (report === 'summary') return <EquipmentSummary kind={kind} title={title} />;
  if (kind === 'tools') return <ToolCostReport kind={report} />;
  if (['asset-register', 'cards'].includes(report)) return <EquipmentPage kind="assets" assetReport={report} />;
  return <AssetOperationList kind={report} />;
}

function EquipmentSummary({ kind, title }) {
  const summary = useQuery({ queryKey: ['registers', kind, 'summary'], queryFn: () => apiFetch(`/registers/${kind}/summary`) });
  return <Card title={title}>
    <Failure query={summary} />
    <Table rowKey={(row) => JSON.stringify([row.department, row.status])} size="small" loading={summary.isFetching}
      dataSource={summary.data ?? []} columns={[
        col('Bộ phận', 'department'), col('Trạng thái', 'status', status), col('Số mã hồ sơ', 'records'),
        col(kind === 'assets' ? 'Tổng nguyên giá' : 'Tổng giá trị ban đầu', 'initial_value', money),
      ]} />
  </Card>;
}

export function TaxReport() {
  const { can } = useCan();
  const [range, setRange] = useState(() => [dayjs().startOf('month'), dayjs().endOf('month')]);
  const [direction, setDirection] = useState();
  const [from, to] = range.map((date) => date.format(dateFormat));
  const result = useRegisterList(can('VAT_REGISTER') ? 'tax' : null, { from, to, ...(direction ? { direction } : {}) });
  return <Card title="Bảng kê thuế GTGT nội bộ">
    <Space wrap style={{ marginBottom: 16 }}>
      <DatePicker.RangePicker allowClear={false} value={range} format="DD/MM/YYYY" onChange={(value) => value && setRange(value)} />
      <Select allowClear placeholder="Chiều hóa đơn" style={{ width: 190 }} value={direction} onChange={setDirection}
        options={[{ value: 'purchase', label: 'Đầu vào' }, { value: 'sales', label: 'Đầu ra' }]} />
    </Space>
    <Failure query={result.query} />
    <Space wrap style={{ marginBottom: 12 }}>
      {(result.query.data?.summary ?? []).map((row) => <Tag key={row.direction}>
        Thuế {row.direction === 'purchase' ? 'đầu vào' : 'đầu ra'} theo bộ lọc: {money(row.tax_total)}
      </Tag>)}
    </Space>
    <Table {...result.table} columns={[
      col('Ngày hóa đơn', 'invoice_date', day), col('Chiều', 'direction', (value) => value === 'purchase' ? 'Đầu vào' : 'Đầu ra'),
      col('Ký hiệu', 'serial_no'), col('Số hóa đơn', 'invoice_no'), col('Đối tác', 'partner_name'),
      col('Trước thuế', 'subtotal', money), col('Tiền thuế', 'tax_total', money), col('Tổng cộng', 'grand_total', money),
    ]} />
  </Card>;
}

export function TradeDetailPage({ direction }) {
  const purchase = direction === 'purchase';
  const [range, setRange] = useState(() => [dayjs().startOf('month'), dayjs().endOf('month')]);
  const [partnerId, setPartnerId] = useState();
  const [document, setDocument] = useState(null);
  const [from, to] = range.map((date) => date.format(dateFormat));
  const result = useRegisterList(`trade/${direction}`, { from, to, ...(partnerId ? { partnerId } : {}) });
  const role = purchase ? 'supplier' : 'customer';
  const partners = useQuery({
    queryKey: ['registers', 'trade-partners', role],
    queryFn: () => catalogApi.partners({ role, pageSize: 200 }).then((response) => response.data),
  });
  const labels = { purchase: 'Nhập mua', supplier_return: 'Trả lại hàng mua', sales: 'Xuất bán', sales_return: 'Hàng bán trả lại' };
  return <Card title={purchase ? 'Sổ chi tiết mua hàng' : 'Sổ chi tiết bán hàng'}>
    <Alert type="info" showIcon style={{ marginBottom: 16 }} message="Nguồn số liệu là phiếu kho đã ghi sổ. Cột giá trị phản ánh giá trị trên sổ kho." />
    <Space wrap style={{ marginBottom: 16 }}>
      <DatePicker.RangePicker allowClear={false} value={range} format="DD/MM/YYYY" onChange={(value) => value && setRange(value)} />
      <Select allowClear showSearch optionFilterProp="label" style={{ minWidth: 230 }}
        value={partnerId} onChange={setPartnerId} placeholder={purchase ? 'Nhà cung cấp' : 'Khách hàng'}
        options={(partners.data ?? []).map((partner) => ({ label: `${partner.code} – ${partner.name}`, value: partner.id }))} />
    </Space>
    <Failure query={result.query} />
    <Table {...result.table} columns={[
      col('Ngày hạch toán', 'posting_date', day),
      col('Chứng từ', 'doc_no', (value, row) => <Button type="link" onClick={() => setDocument(row)}>{value}</Button>),
      col('Nghiệp vụ', 'reason', (value) => labels[value]), col('Kho', 'warehouse_code'),
      col(purchase ? 'Nhà cung cấp' : 'Khách hàng', 'partner_name'),
      col('Mã hàng', 'item_code'), col('Tên hàng', 'item_name'), col('ĐVT chính', 'unit_name'),
      col('Số lượng', 'quantity', (value) => value.toLocaleString('vi-VN')),
      col('Giá trị theo sổ kho', 'stock_value', money), col('Ghi chú', 'note'),
    ]} />
    {document && <InventoryDocModal docType={document.doc_type} docId={document.document_id} open viewMode={purchase ? 'purchasing' : 'sales'}
      onClose={() => setDocument(null)} onChanged={() => result.query.refetch()} />}
  </Card>;
}

export function ProductionMaterialsReport() {
  const result = useRegisterList('production-cost');
  return <Card title="Chi phí nguyên vật liệu theo lệnh sản xuất">
    <Alert type="info" showIcon style={{ marginBottom: 16 }} message="Số liệu lấy từ phiếu kho đã ghi sổ và có thể thay đổi khi tính lại giá xuất kho. Bảng chỉ phản ánh phần nguyên vật liệu." />
    <Failure query={result.query} />
    <Table {...result.table} columns={[
      col('Lệnh sản xuất', 'doc_no'), col('Ngày', 'doc_date', day), col('Thành phẩm', 'item_name'), col('Trạng thái', 'status', status),
      col('Giá trị xuất NVL', 'material_issued', money), col('Giá trị trả NVL', 'material_returned', money),
      col('Chi phí NVL thuần', 'material_issued', (value, row) => money(value - row.material_returned)),
      col('Giá trị nhập thành phẩm', 'finished_value', money),
    ]} />
  </Card>;
}

