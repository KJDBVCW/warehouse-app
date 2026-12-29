import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, DatePicker, Descriptions, Drawer, Form, Input, InputNumber, Select, Space, Table, Tag } from 'antd';
import dayjs from 'dayjs';
import { apiFetch } from '../../api/client.js';
import { catalogApi, listFetch } from '../../api/catalog.js';
import { useCan } from '../../auth/usePermission.js';

const fn = 'OPENING_ACCOUNTING';
const iso = (value) => value.format('YYYY-MM-DD');
const day = (value) => dayjs(value).format('DD/MM/YYYY');
const amount = (value) => value.toLocaleString('vi-VN');
const titles = {
  account: ['Mã tài khoản', 'Tên tài khoản'],
  customer: ['Mã dòng công nợ', 'Khách hàng'],
  supplier: ['Mã dòng công nợ', 'Nhà cung cấp'],
  employee: ['Mã dòng công nợ', 'Họ và tên'],
  tools: ['Mã công cụ dụng cụ', 'Tên công cụ dụng cụ'],
  assets: ['Mã tài sản', 'Tên tài sản'],
  prepaid: ['Mã khoản chi phí', 'Tên khoản chi phí'],
  wip: ['Mã đối tượng tập hợp chi phí', 'Lệnh sản xuất / đối tượng chi phí'],
};
const required = [{ required: true, message: 'Vui lòng nhập thông tin.' }];
const carriedLabels = {
  tools: ['Giá trị ban đầu', 'Đã phân bổ lũy kế'],
  assets: ['Nguyên giá', 'Hao mòn / khấu hao lũy kế'],
  prepaid: ['Giá trị ban đầu', 'Đã phân bổ lũy kế'],
};
const methodLabels = { debit: 'Dư Nợ', credit: 'Dư Có' };
const moneyInput = (min = 0) => <InputNumber min={min} max={1e12} precision={0} addonAfter="₫" style={{ width: '100%' }} />;

function PartnerSelect({ kind, ...props }) {
  const [search, setSearch] = useState('');
  const list = useQuery({
    queryKey: ['opening-partners', kind, search],
    queryFn: () => catalogApi.partners({ role: kind, q: search.trim(), pageSize: 30 }),
  });
  return <Select {...props} showSearch filterOption={false} onSearch={setSearch} loading={list.isFetching}
    placeholder="Tìm theo mã hoặc tên đối tác"
    notFoundContent={list.isError ? list.error.message : undefined}
    options={(list.data?.data ?? []).map((row) => ({ value: row.id, label: `${row.code} – ${row.name}` }))} />;
}

function RecordForm({ kind, title, save, close, initialDate }) {
  const [form] = Form.useForm();
  const partner = ['customer', 'supplier'].includes(kind);
  const side = ['account', 'customer', 'supplier', 'employee'].includes(kind);
  const carried = carriedLabels[kind];
  return <Drawer open width="min(660px, 100vw)" title={title} onClose={save.isPending ? undefined : close}
    footer={<Space><Button disabled={save.isPending} onClick={close}>Đóng</Button>
      <Button type="primary" loading={save.isPending} onClick={() => form.submit()}>Lưu số dư</Button></Space>}>
    {save.isError && <Alert showIcon type="error" message={save.error.message} style={{ marginBottom: 12 }} />}
    <Form form={form} layout="vertical" onFinish={(values) => save.mutate({
      ...values, openingDate: iso(values.openingDate), ...(values.dueDate ? { dueDate: iso(values.dueDate) } : {}),
    })} initialValues={{ openingDate: initialDate ?? dayjs().startOf('month'), used: 0, quantity: 1,
      side: kind === 'supplier' ? 'credit' : kind === 'account' ? undefined : 'debit' }}>
      <Form.Item name="openingDate" label="Ngày đầu kỳ" rules={required}><DatePicker format="DD/MM/YYYY" /></Form.Item>
      <Form.Item name="recordCode" label={titles[kind][0]} rules={required}><Input maxLength={80} /></Form.Item>
      {partner
        ? <Form.Item name="partnerId" label={titles[kind][1]} rules={required}><PartnerSelect kind={kind} /></Form.Item>
        : <Form.Item name="subject" label={titles[kind][1]} rules={required}><Input maxLength={200} /></Form.Item>}
      {kind === 'employee' && <Form.Item name="employeeCode" label="Mã nhân viên" rules={required}><Input maxLength={200} /></Form.Item>}
      {side && <Form.Item name="side" label="Bên dư" rules={required}>
        <Select options={Object.entries(methodLabels).map(([value, label]) => ({ value, label }))} />
      </Form.Item>}
      {side && kind !== 'account' && <Form.Item name="dueDate" label="Hạn thanh toán"><DatePicker format="DD/MM/YYYY" /></Form.Item>}
      {(carried || kind === 'wip') && <Form.Item name="department" label="Bộ phận sử dụng / chịu chi phí" rules={required}><Input maxLength={200} /></Form.Item>}
      {kind === 'tools' && <Form.Item name="quantity" label="Số lượng đang sử dụng" rules={required}><InputNumber min={1} max={1e9} precision={0} /></Form.Item>}
      {carried ? <>
        <Form.Item name="original" label={carried[0]} rules={required}>{moneyInput(1)}</Form.Item>
        <Form.Item name="used" label={carried[1]} rules={required}>{moneyInput()}</Form.Item>
      </> : <Form.Item name="amount" label="Số tiền đầu kỳ" rules={required}>{moneyInput(1)}</Form.Item>}
      <Form.Item name="sourceReference" label="Chứng từ đối chiếu" rules={required}><Input maxLength={200} placeholder="Số hiệu chứng từ hoặc bảng đối chiếu đầu kỳ" /></Form.Item>
      <Form.Item name="note" label="Ghi chú"><Input.TextArea rows={2} maxLength={500} /></Form.Item>
    </Form>
  </Drawer>;
}

export default function OpeningAccountingRegister({ kind, title }) {
  const { can } = useCan();
  const cache = useQueryClient();
  const { message, modal } = App.useApp();
  const [date, setDate] = useState(null);
  const [page, setPage] = useState(1);
  const [create, setCreate] = useState(false);
  const [selected, setSelected] = useState(null);
  const base = `/opening-accounting/${kind}`;
  const queryKey = ['opening-accounting', kind];
  const query = useQuery({
    queryKey: [...queryKey, date ? iso(date) : '', page],
    queryFn: () => listFetch(`${base}?${new URLSearchParams({ page, ...(date ? { date: iso(date) } : {}) })}`),
  });
  const save = useMutation({
    mutationFn: (body) => apiFetch(base, { method: 'POST', body }),
    onSuccess: (data) => {
      cache.invalidateQueries({ queryKey });
      message.success('Đã lưu hồ sơ số dư đầu kỳ.');
      setDate(dayjs(data.opening_date));
      setPage(1);
      setCreate(false);
    },
  });
  const cancel = (row) => {
    let reason = '';
    modal.confirm({
      title: `Hủy hồ sơ ${row.record_code}`,
      content: <Input.TextArea placeholder="Nhập lý do hủy" rows={3} maxLength={500} onChange={(e) => { reason = e.target.value; }} />,
      okText: 'Hủy hồ sơ', cancelText: 'Đóng', okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await apiFetch(`${base}/${row.id}/cancel`, { method: 'POST', body: { reason } });
          await cache.invalidateQueries({ queryKey });
          message.success('Đã hủy hồ sơ.');
        } catch (error) {
          message.error(error.message);
          throw error;
        }
      },
    });
  };
  const details = selected?.details;
  const carried = carriedLabels[kind];
  return <Card title={title} extra={can(fn, 'create') && <Button type="primary" onClick={() => { save.reset(); setCreate(true); }}>Nhập số dư</Button>}>
    <Alert showIcon type="info" style={{ marginBottom: 12 }} message="Hồ sơ đối chiếu đầu kỳ phục vụ theo dõi nội bộ. Dữ liệu này chưa được hạch toán vào sổ cái." />
    <DatePicker placeholder="Lọc ngày đầu kỳ" format="DD/MM/YYYY" value={date} style={{ marginBottom: 12 }} onChange={(value) => { setDate(value); setPage(1); }} />
    {query.isError && <Alert showIcon type="error" message={query.error.message} />}
    <Table rowKey="id" size="small" scroll={{ x: 'max-content' }} loading={query.isFetching} dataSource={query.data?.data ?? []}
      pagination={{ current: page, pageSize: 20, total: query.data?.total, showSizeChanger: false, onChange: setPage }}
      columns={[
        { title: 'Ngày đầu kỳ', dataIndex: 'opening_date', render: day },
        { title: titles[kind][0], dataIndex: 'record_code', render: (value, row) => <Button type="link" onClick={() => setSelected(row)}>{value}</Button> },
        { title: titles[kind][1], dataIndex: 'subject' },
        { title: 'Số dư (₫)', dataIndex: 'amount', align: 'right', render: amount },
        { title: 'Bên dư', dataIndex: 'details', render: (value) => methodLabels[value.side] ?? '—' },
        { title: 'Chứng từ đối chiếu', dataIndex: 'source_reference' },
        { title: 'Trạng thái', dataIndex: 'status', render: (value) => <Tag color={value === 'recorded' ? 'success' : 'default'}>{value === 'recorded' ? 'Đã lưu' : 'Đã hủy'}</Tag> },
        { title: 'Thao tác', key: 'actions', render: (_, row) => row.status === 'recorded' && can(fn, 'cancel') &&
          <Button size="small" danger onClick={() => cancel(row)}>Hủy</Button> },
      ]} />
    {create && <RecordForm kind={kind} title={title} save={save} initialDate={date} close={() => setCreate(false)} />}
    {selected && <Drawer open title={`${title} · ${selected.record_code}`} onClose={() => setSelected(null)}>
      <Descriptions column={1} size="small" bordered>
        <Descriptions.Item label={titles[kind][1]}>{selected.subject}</Descriptions.Item>
        <Descriptions.Item label="Ngày đầu kỳ">{day(selected.opening_date)}</Descriptions.Item>
        <Descriptions.Item label="Số dư">{amount(selected.amount)} ₫ {methodLabels[details.side]}</Descriptions.Item>
        {details.employeeCode && <Descriptions.Item label="Mã nhân viên">{details.employeeCode}</Descriptions.Item>}
        {details.dueDate && <Descriptions.Item label="Hạn thanh toán">{day(details.dueDate)}</Descriptions.Item>}
        {details.department && <Descriptions.Item label="Bộ phận">{details.department}</Descriptions.Item>}
        {details.quantity != null && <Descriptions.Item label="Số lượng">{details.quantity}</Descriptions.Item>}
        {carried && <>
          <Descriptions.Item label={carried[0]}>{amount(details.original)} ₫</Descriptions.Item>
          <Descriptions.Item label={carried[1]}>{amount(details.used)} ₫</Descriptions.Item>
        </>}
        <Descriptions.Item label="Chứng từ đối chiếu">{selected.source_reference}</Descriptions.Item>
        <Descriptions.Item label="Người lập">{selected.actor}</Descriptions.Item>
        {details.note && <Descriptions.Item label="Ghi chú">{details.note}</Descriptions.Item>}
        {selected.cancel_reason && <Descriptions.Item label="Lý do hủy">{selected.cancel_reason}</Descriptions.Item>}
      </Descriptions>
    </Drawer>}
  </Card>;
}
