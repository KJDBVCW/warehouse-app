import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, DatePicker, Drawer, Form, Input, InputNumber, Select, Space, Table, Tag } from 'antd';
import dayjs from 'dayjs';
import { useAuth } from '../../auth/AuthContext.jsx';
import { useCan } from '../../auth/usePermission.js';
import { apiFetch } from '../../api/client.js';
import { catalogApi, listFetch } from '../../api/catalog.js';
import { fmtMoney, invoiceApi, purchaseOrderApi, salesOrderApi } from '../../api/inventory.js';
import CatalogItemSelect from '../../components/CatalogItemSelect.jsx';

const labels = {
  purchase: { contract: 'Hợp đồng mua hàng', discount: 'Giảm giá hàng mua' },
  sales: { quotation: 'Báo giá', contract: 'Hợp đồng bán hàng', discount: 'Giảm giá hàng bán' },
};
export const commercialLabel = (direction, kind) => labels[direction][kind];
const permission = (direction) => direction === 'purchase' ? 'PURCHASE_ORDER' : 'SALES_ORDER';
const required = [{ required: true, message: 'Vui lòng nhập thông tin.' }];
const endpoint = (direction, kind) => `/commercial/${direction}/${kind}`;
const iso = (date) => date.format('YYYY-MM-DD');

function ReferenceSelect({ direction, invoice, ...control }) {
  const [q, setQ] = useState('');
  const result = useQuery({
    queryKey: ['commercial-reference', direction, invoice, q],
    queryFn: () => invoice
      ? invoiceApi.list({ q, direction, status: 'active', pageSize: 30 })
      : catalogApi.partners({ q, status: 'active', role: direction === 'purchase' ? 'supplier' : 'customer', pageSize: 30 }),
  });
  const options = (result.data?.data ?? []).map((row) => ({
    value: row.id,
    label: invoice ? `${row.serialNo} / ${row.invoiceNo} – ${row.partnerName}` : `${row.code} – ${row.name}`,
  }));
  return <Select {...control} showSearch filterOption={false} onSearch={setQ} options={options}
    placeholder={invoice ? 'Tìm hóa đơn gốc' : 'Tìm đối tác'} loading={result.isFetching}
    notFoundContent={result.isError ? result.error.message : undefined} />;
}

export function CommercialForm({ direction, kind, onClose }) {
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const { message } = App.useApp();
  const cache = useQueryClient();
  const save = async (values) => {
    setBusy(true);
    try {
      await apiFetch(endpoint(direction, kind), { method: 'POST', body: {
        ...values, docDate: iso(values.docDate), ...(values.validTo ? { validTo: iso(values.validTo) } : {}),
      } });
      await cache.invalidateQueries({ queryKey: ['commercial', direction, kind] });
      message.success('Đã lưu hồ sơ nháp.');
      onClose();
    } catch (error) {
      message.error(error.message);
    } finally {
      setBusy(false);
    }
  };

  return <Drawer title={commercialLabel(direction, kind)} open width="min(820px, 100vw)" onClose={busy ? undefined : onClose}
    footer={<Space><Button onClick={onClose} disabled={busy}>Đóng</Button><Button onClick={() => form.submit()} type="primary" loading={busy}>Lưu nháp</Button></Space>}>
    <Form form={form} layout="vertical" initialValues={{ docDate: dayjs(), lines: [{ qty: 1, unitPrice: 0, taxRate: 0 }] }} onFinish={save}>
      <Space wrap align="start">
        <Form.Item label="Ngày chứng từ" name="docDate" rules={required}><DatePicker format="DD/MM/YYYY" /></Form.Item>
        {kind !== 'discount' && <Form.Item label="Hiệu lực đến hết ngày" name="validTo" rules={required}><DatePicker format="DD/MM/YYYY" /></Form.Item>}
      </Space>
      {kind === 'discount'
        ? <Form.Item name="invoiceId" label="Hóa đơn gốc" rules={required}><ReferenceSelect direction={direction} invoice /></Form.Item>
        : <Form.Item name="partnerId" label={direction === 'purchase' ? 'Nhà cung cấp' : 'Khách hàng'} rules={required}><ReferenceSelect direction={direction} /></Form.Item>}
      {kind === 'contract' && <Form.Item name="reference" label="Số hợp đồng ký" rules={required}><Input maxLength={120} /></Form.Item>}
      {kind !== 'quotation' && <Form.Item name="amount" label={kind === 'discount' ? 'Giá trị đề nghị giảm' : 'Giá trị hợp đồng'} rules={required}>
        <InputNumber min={1} max={1e12} precision={0} addonAfter="₫" />
      </Form.Item>}
      {kind === 'quotation' && <Form.List name="lines">
        {(fields, { add, remove }) => <>
          {fields.map(({ key, name }) => <Card key={key} size="small" style={{ marginBottom: 12 }}
            title={`Mặt hàng ${name + 1}`} extra={fields.length > 1 && <Button type="link" danger onClick={() => remove(name)}>Bỏ dòng</Button>}>
            <Form.Item label="Vật tư hàng hóa" name={[name, 'itemId']} rules={required}>
              <CatalogItemSelect status="active" placeholder="Tìm mã hoặc tên hàng"
                onChange={(_, option) => form.setFieldValue(['lines', name, 'unitId'], option?.item?.baseUnitId)} />
            </Form.Item>
            <Form.Item name={[name, 'unitId']} hidden rules={required}><Input /></Form.Item>
            <Space wrap align="start">
              <Form.Item label="Số lượng (ĐVT chính)" name={[name, 'qty']} rules={required}><InputNumber min={0.001} precision={3} /></Form.Item>
              <Form.Item label="Đơn giá" name={[name, 'unitPrice']} rules={required}><InputNumber min={0} precision={0} /></Form.Item>
              <Form.Item label="Thuế suất (%)" name={[name, 'taxRate']} rules={required}><InputNumber min={0} max={100} precision={2} /></Form.Item>
            </Space>
          </Card>)}
          <Button onClick={() => add({ qty: 1, unitPrice: 0, taxRate: 0 })}>Thêm dòng</Button>
        </>}
      </Form.List>}
      <Form.Item name="note" label={kind === 'discount' ? 'Lý do giảm giá' : 'Diễn giải / điều khoản chính'} rules={required} style={{ marginTop: 16 }}>
        <Input.TextArea maxLength={500} rows={3} />
      </Form.Item>
    </Form>
  </Drawer>;
}

const statuses = { draft: 'Nháp', confirmed: 'Đã xác nhận', converted: 'Đã chuyển đơn', cancelled: 'Đã hủy' };
export function CommercialRegister({ direction, kind }) {
  const { can } = useCan();
  const { user } = useAuth();
  const { message } = App.useApp();
  const cache = useQueryClient();
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState(null);
  const [action, setAction] = useState(null);
  const [busy, setBusy] = useState(false);
  const base = endpoint(direction, kind);
  const fn = permission(direction);
  const queryKey = ['commercial', direction, kind];
  const result = useQuery({ queryKey: [...queryKey, page], queryFn: () => listFetch(`${base}?page=${page}`) });
  const submit = async (values) => {
    setBusy(true);
    try {
      const data = await apiFetch(`${base}/${action.row.id}/${action.type}`, {
        method: 'POST', body: action.type === 'convert' ? { docDate: iso(values.docDate) } : values,
      });
      setAction(null);
      await cache.invalidateQueries({ queryKey });
      if (data?.docNo) {
        message.success(`Đã tạo đơn bán nháp ${data.docNo}.`);
        await cache.invalidateQueries({ queryKey: ['sales-orders'] });
      } else message.success('Đã cập nhật hồ sơ.');
    } catch (error) {
      message.error(error.message);
    } finally {
      setBusy(false);
    }
  };
  return <Card title={commercialLabel(direction, kind)} extra={can(fn, 'create') && <Button type="primary" onClick={() => setCreating(true)}>Thêm</Button>}>
    {kind === 'discount' && <Alert showIcon type="info" style={{ marginBottom: 12 }} message="Hồ sơ ghi nhận đề nghị giảm giá và hóa đơn gốc. Điều chỉnh hóa đơn thực hiện theo quy trình hóa đơn của doanh nghiệp." />}
    {result.isError && <Alert showIcon type="error" message={result.error.message} />}
    <Table rowKey="id" size="small" scroll={{ x: 'max-content' }} loading={result.isFetching} dataSource={result.data?.data ?? []}
      pagination={{ current: page, pageSize: 20, total: result.data?.total, showSizeChanger: false, onChange: setPage }}
      columns={[
        { title: 'Số chứng từ', dataIndex: 'doc_no', render: (v, row) => <Button type="link" onClick={() => setSelected(row)}>{v}</Button> },
        { title: 'Ngày', dataIndex: 'doc_date' }, { title: 'Đối tác', dataIndex: 'partner_name' },
        { title: 'Giá trị (₫)', dataIndex: 'amount', align: 'right', render: fmtMoney },
        { title: 'Tham chiếu', key: 'ref', render: (_, row) => row.sales_order_id
          ? <Link to={`/sales?open=${row.sales_order_id}`}>{row.sales_order_no}</Link> : row.invoice_no || row.reference || '—' },
        { title: 'Trạng thái', dataIndex: 'status', render: (v) => <Tag>{statuses[v]}</Tag> },
        { title: 'Thao tác', key: 'action', render: (_, row) => <Space>
          {row.status === 'draft' && row.created_by !== user?.id && can(fn, 'approve') &&
            <Button onClick={() => setAction({ row, type: 'confirm' })}>Xác nhận</Button>}
          {row.status === 'draft' && can(fn, 'cancel') && <Button onClick={() => setAction({ row, type: 'cancel' })}>Hủy nháp</Button>}
          {kind === 'quotation' && row.status === 'confirmed' && can(fn, 'create') &&
            <Button onClick={() => setAction({ row, type: 'convert' })}>Tạo đơn bán</Button>}
        </Space> },
      ]} />
    {creating && <CommercialForm kind={kind} direction={direction} onClose={() => setCreating(false)} />}
    {selected && <Drawer open width={kind === 'contract' ? 720 : 520} title={selected.doc_no} onClose={() => setSelected(null)}>
      <p>{selected.partner_name}</p>{selected.valid_to && <p>Hiệu lực đến {selected.valid_to}</p>}
      <p>{selected.note}</p>
      {selected.lines.length > 0 && <QuotationLines lines={selected.lines} />}
      {kind === 'contract' && <ContractOrders direction={direction} contract={selected} />}
    </Drawer>}
    {action && <Drawer open title={`${{ convert: 'Tạo đơn bán', confirm: 'Xác nhận', cancel: 'Hủy nháp' }[action.type]} – ${action.row.doc_no}`}
      onClose={busy ? undefined : () => setAction(null)}>
      <Form layout="vertical" initialValues={{ docDate: dayjs() }} onFinish={submit}>
        {action.type === 'convert'
          ? <Form.Item name="docDate" label="Ngày đơn bán" rules={required}><DatePicker format="DD/MM/YYYY" /></Form.Item>
          : <Form.Item name="reason" label="Ý kiến / lý do" rules={required}><Input.TextArea maxLength={500} /></Form.Item>}
        <Button type="primary" htmlType="submit" loading={busy}>Xác nhận</Button>
      </Form>
    </Drawer>}
  </Card>;
}

function ContractOrders({ direction, contract }) {
  const { can } = useCan();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const cache = useQueryClient();
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const purchase = direction === 'purchase';
  const editable = contract.status === 'confirmed' && can(permission(direction), 'update');
  const path = `${endpoint(direction, 'contract')}/${contract.id}/orders`;
  const ordersKey = ['commercial-contract-orders', direction, contract.id];
  const linked = useQuery({ queryKey: ordersKey, queryFn: () => apiFetch(path) });
  const candidates = useQuery({
    queryKey: ['commercial-contract-candidates', direction, contract.id, q],
    enabled: editable,
    queryFn: () => (purchase ? purchaseOrderApi : salesOrderApi).list({
      q, pageSize: 30, status: 'approved', from: contract.doc_date, to: contract.valid_to,
      ...(purchase ? { supplierId: contract.partner_id } : { customerId: contract.partner_id }),
    }),
  });
  const save = async (body) => {
    setBusy(true);
    try {
      await apiFetch(path, { method: 'POST', body });
      form.resetFields();
      await cache.invalidateQueries({ queryKey: ordersKey });
      message.success('Đã liên kết đơn hàng.');
    } catch (error) {
      message.error(error.message);
    } finally {
      setBusy(false);
    }
  };
  const linkedIds = new Set((linked.data ?? []).map(({ id }) => id));
  return <Card size="small" title="Đơn hàng thuộc hợp đồng">
    {linked.isError && <Alert type="error" showIcon message={linked.error.message} />}
    <Table size="small" rowKey="id" loading={linked.isFetching} dataSource={linked.data ?? []} columns={[
      { title: 'Số đơn', dataIndex: 'doc_no', render: (value, row) => <Link to={`/${purchase ? 'purchasing' : 'sales'}?open=${row.id}`}>{value}</Link> },
      { title: 'Ngày đơn', dataIndex: 'doc_date' },
      { title: 'Giá trị (₫)', dataIndex: 'grand_total', render: fmtMoney },
    ]} />
    {editable && <Form layout="vertical" form={form} onFinish={save}>
      <Form.Item name="orderId" label="Đơn đã duyệt cùng đối tác" rules={required}>
        <Select showSearch filterOption={false} onSearch={setQ} loading={candidates.isFetching} placeholder="Tìm số đơn"
          notFoundContent={candidates.isError ? candidates.error.message : undefined}
          options={(candidates.data?.data ?? []).filter((row) => !linkedIds.has(row.id)).map((row) => ({ value: row.id, label: row.docNo }))} />
      </Form.Item>
      <Form.Item name="note" label="Lý do liên kết" rules={required}><Input maxLength={500} /></Form.Item>
      <Button type="primary" htmlType="submit" loading={busy}>Liên kết đơn</Button>
    </Form>}
  </Card>;
}

function QuotationLines({ lines }) {
  return <Table size="small" pagination={false} dataSource={lines.map((line, index) => ({ ...line, index }))} rowKey="index"
    columns={[
      { title: 'Mặt hàng', dataIndex: 'itemId', render: (id) => <CatalogItemSelect value={id} disabled style={{ minWidth: 160 }} /> },
      { title: 'SL', dataIndex: 'qty' }, { title: 'Đơn giá', dataIndex: 'unitPrice', render: fmtMoney },
      { title: 'Thuế %', dataIndex: 'taxRate' },
    ]} />;
}
