import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, DatePicker, Form, Input, InputNumber, Modal, Select, Space, Table, Typography } from 'antd';
import dayjs from 'dayjs';
import { qs } from '../../api/admin.js';
import { catalogApi, listFetch } from '../../api/catalog.js';
import { apiFetch } from '../../api/client.js';
import { fmtQty } from '../../components/catalog.jsx';
import { useCan } from '../../auth/usePermission.js';
import { useActions, useWarehouses } from './WarehouseOperations.jsx';

const required = [{ required: true, message: 'Vui lòng nhập hoặc chọn.' }];
const iso = (date) => date.format('YYYY-MM-DD');
const viDate = (date) => dayjs(date).format('DD/MM/YYYY');
const read = (route, params) => apiFetch(route + qs(params));
const post = (route, body) => apiFetch(route, { method: 'POST', body });

export function RecallTab() {
  const [params] = useSearchParams();
  const itemCode = params.get('itemCode') || undefined;
  const lotNo = params.get('lotNo') || undefined;
  const [filter, setFilter] = useState(() => itemCode && lotNo ? { itemCode, lotNo } : null);
  const { can } = useCan();
  const query = useQuery({ queryKey: ['recall-impact', filter], queryFn: () => read('/lot-recall-impact', filter), enabled: !!filter });
  const result = query.data;
  const lots = new Map(result?.lots.map((row) => [row.id, row]));
  const label = (lotId) => { const row = lots.get(lotId); return row ? `${row.itemCode} / ${row.lotNo}` : '—'; };
  const qty = (lotId, value) => `${fmtQty(value)} ${lots.get(lotId)?.unitCode ?? ''}`;
  return <Card title="Phạm vi ảnh hưởng khi thu hồi lô">
    <Form layout="inline" initialValues={{ itemCode, lotNo }} onFinish={setFilter} style={{ rowGap: 8, marginBottom: 12 }}>
      <Form.Item name="itemCode" label="Mã hàng" rules={required}><Input placeholder="Nhập mã hàng" maxLength={80} /></Form.Item>
      <Form.Item name="lotNo" label="Số lô" rules={required}><Input placeholder="Nhập số lô" maxLength={120} /></Form.Item>
      <Button type="primary" htmlType="submit" loading={query.isFetching}>Truy xuất</Button>
    </Form>
    {query.error && <Alert type="error" showIcon message={query.error.message} />}
    {result && <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Alert type="info" showIcon message={`Lô gốc ${result.root.itemCode} / ${result.root.lotNo}`}
        description={`Các lô thành phẩm cùng lệnh sản xuất là phạm vi cần xác minh. ${result.scoped ? 'Kết quả giới hạn trong kho được cấp quyền.' : 'Kết quả bao gồm các kho doanh nghiệp.'}`} />
      <Typography.Title level={5}>Các lô cần xem xét</Typography.Title>
      <Table size="small" rowKey="id" dataSource={result.lots} pagination={{ pageSize: 15 }} columns={[
        { title: 'Mã hàng / Lô', render: (_, row) => label(row.id) }, { title: 'Mặt hàng', dataIndex: 'itemName' },
      ]} />
      <Typography.Title level={5}>Tồn tại kho</Typography.Title>
      <Table size="small" rowKey={(row) => `${row.lotId}:${row.warehouseCode}:${row.binCode}`} dataSource={result.stock} pagination={{ pageSize: 15 }}
        columns={[{ title: 'Mã hàng / Lô', render: (_, row) => label(row.lotId) },
          { title: 'Kho', dataIndex: 'warehouseCode' }, { title: 'Ô', dataIndex: 'binCode' }, { title: 'Tồn', render: (_, row) => qty(row.lotId, row.qty) }]} />
      <Typography.Title level={5}>Khách hàng và phiếu đã giao</Typography.Title>
      <Table size="small" scroll={{ x: 700 }} rowKey={(row) => `${row.lotId}:${row.documentId}`} dataSource={result.shipments} pagination={{ pageSize: 15 }}
        columns={[
          { title: 'Mã hàng / Lô', render: (_, row) => label(row.lotId) },
          { title: 'Khách hàng', dataIndex: 'customer' }, { title: 'Phiếu xuất', render: (_, row) => can('INV_ISSUE', 'view')
            ? <Link to={`/warehouse/issues?open=${row.documentId}`}>{row.docNo}</Link> : row.docNo },
          { title: 'Đã xuất ghi sổ', render: (_, row) => qty(row.lotId, row.shipped) },
          { title: 'Đã trả', render: (_, row) => qty(row.lotId, row.returned) },
          { title: 'Còn ngoài kho', render: (_, row) => qty(row.lotId, row.remaining) },
        ]} />
    </Space>}
  </Card>;
}

function ReservationForm({ warehouseId, busy, onSave }) {
  const [search, setSearch] = useState('');
  const stocks = useQuery({ queryKey: ['reservable-stock', warehouseId, search], queryFn: () =>
    read('/stock-reservation-stock', { warehouseId, q: search.trim() }), enabled: !!search.trim() });
  return <Form layout="vertical" initialValues={{ sourceType: 'DBH', expiresOn: dayjs() }} onFinish={({ expiresOn, ...values }) =>
    onSave({ ...values, warehouseId, expiresOn: iso(expiresOn) })}>
    {stocks.error && <Alert type="error" showIcon message={stocks.error.message} />}
    <Form.Item name="balanceId" label="Mặt hàng, ô và lô" rules={required}>
      <Select showSearch filterOption={false} onSearch={setSearch} loading={stocks.isFetching}
        placeholder="Gõ mã hàng, mã ô hoặc số lô" options={(stocks.data ?? []).map((row) => ({
          value: row.id, label: `${row.itemCode} · ${row.binCode}${row.lotNo ? ` · ${row.lotNo}` : ''} · Tồn ${fmtQty(row.qtyMilli / 1000)} ${row.unitCode}`,
        }))} />
    </Form.Item>
    <Form.Item name="sourceType" label="Nhu cầu" rules={required}><Select placeholder="Chọn nhu cầu" options={[{ value: 'DBH', label: 'Đơn bán hàng' }, { value: 'LSX', label: 'Lệnh sản xuất' }]} /></Form.Item>
    <Form.Item name="sourceNo" label="Số chứng từ đã duyệt" rules={required}><Input placeholder="Nhập số chứng từ đã duyệt" maxLength={80} /></Form.Item>
    <Form.Item name="qty" label="Số lượng giữ (đơn vị chính)" rules={required}><InputNumber placeholder="Nhập số lượng giữ (đơn vị chính)" min={0.001} precision={3} /></Form.Item>
    <Form.Item name="expiresOn" label="Giữ đến hết ngày" rules={required}><DatePicker placeholder="Chọn giữ đến hết ngày (dd/mm/yyyy)" format="DD/MM/YYYY" /></Form.Item>
    <Button type="primary" htmlType="submit" loading={busy}>Giữ hàng</Button>
  </Form>;
}

export function ReservationsTab() {
  const { can } = useCan();
  const [params] = useSearchParams();
  const [warehouseId, setWarehouse] = useState(() => Number(params.get('warehouseId')) || undefined);
  const [paging, setPaging] = useState({ page: 1, pageSize: 20 });
  const [create, setCreate] = useState(false);
  const [release, setRelease] = useState(null);
  const warehouses = useWarehouses(true);
  const { busy, run } = useActions('stock-reservations');
  const query = useQuery({ queryKey: ['stock-reservations', warehouseId, paging], enabled: !!warehouseId,
    queryFn: () => listFetch('/stock-reservations' + qs({ warehouseId, ...paging })) });
  return <Card title="Giữ hàng theo đơn bán hoặc lệnh sản xuất"
    extra={can('STOCK_RESERVATION', 'create') && <Button type="primary" disabled={!warehouseId} onClick={() => setCreate(true)}>Lập lượt giữ</Button>}>
    <Select placeholder="Chọn kho" aria-label="Kho giữ hàng" options={warehouses} value={warehouseId} style={{ width: 240, marginBottom: 12 }}
      onChange={(id) => { setWarehouse(id); setPaging({ page: 1, pageSize: 20 }); }} />
    {query.error && <Alert type="error" showIcon message={query.error.message} />}
    <Table size="small" rowKey="id" scroll={{ x: 780 }} loading={query.isFetching} dataSource={query.data?.data ?? []}
      pagination={{ current: paging.page, pageSize: paging.pageSize, total: query.data?.total ?? 0, onChange: (page, pageSize) => setPaging({ page, pageSize }) }}
      columns={[
        { title: 'Ô / Hàng / Lô', render: (_, row) => [row.binCode, row.itemCode, row.lotNo].filter(Boolean).join(' / ') },
        { title: 'Nhu cầu', dataIndex: 'sourceNo' }, { title: 'Giữ ban đầu', dataIndex: 'qty', render: fmtQty },
        { title: 'Đang giữ', render: (_, row) => fmtQty(row.status === 'active' ? row.remainingQty : 0) },
        { title: 'Hạn', dataIndex: 'expiresOn', render: viDate },
        { title: 'Trạng thái', render: (_, row) => ({ active: 'Đang giữ', released: 'Đã giải phóng', used: 'Đã xuất đủ', inactive: 'Hết hạn hoặc nhu cầu đã kết thúc' })[row.status] },
        { title: 'Xử lý', render: (_, row) => row.status === 'active' && can('STOCK_RESERVATION', 'cancel')
          ? <Button size="small" onClick={() => setRelease(row)}>Giải phóng</Button> : row.releaseNote || '—' },
      ]} />
    {create && <Modal open title="Lập lượt giữ" footer={null} onCancel={() => setCreate(false)}>
      <ReservationForm warehouseId={warehouseId} busy={busy} onSave={(body) => run(() => post('/stock-reservations', body), () => setCreate(false))} />
    </Modal>}
    {release && <Modal open title="Giải phóng phần giữ" footer={null} onCancel={() => setRelease(null)}>
      <Form layout="vertical" onFinish={(body) => run(() => post(`/stock-reservations/${release.id}/release`, body), () => setRelease(null))}>
        <Form.Item name="note" label="Lý do" rules={required}><Input.TextArea placeholder="Nhập lý do" maxLength={1000} /></Form.Item>
        <Button type="primary" htmlType="submit" loading={busy}>Xác nhận</Button>
      </Form>
    </Modal>}
  </Card>;
}

function MaterialDraftForm({ row, busy, onSave }) {
  const [search, setSearch] = useState('');
  const suppliers = useQuery({ queryKey: ['material-plan-suppliers', search], queryFn: () =>
    catalogApi.partners({ role: 'supplier', status: 'active', q: search.trim(), pageSize: 20 }) });
  return <Form layout="vertical" initialValues={{ taxRate: 0 }} onFinish={({ expectedDate, ...values }) =>
    onSave({ ...values, expectedDate: iso(expectedDate) })}>
    <Typography.Paragraph>{row.itemCode} · Đề nghị {fmtQty(row.shortageQty)} {row.unitCode}</Typography.Paragraph>
    {suppliers.error && <Alert type="error" showIcon message={suppliers.error.message} />}
    <Form.Item name="supplierId" label="Nhà cung cấp" rules={required}>
      <Select placeholder="Chọn nhà cung cấp" showSearch onSearch={setSearch} filterOption={false} loading={suppliers.isFetching}
        options={(suppliers.data?.data ?? []).map((supplier) => ({ value: supplier.id, label: `${supplier.code} – ${supplier.name}` }))} />
    </Form.Item>
    <Form.Item name="expectedDate" label="Ngày dự kiến nhận" rules={required}><DatePicker placeholder="Chọn ngày dự kiến nhận (dd/mm/yyyy)" format="DD/MM/YYYY" /></Form.Item>
    <Form.Item name="unitPrice" label={`Đơn giá dự kiến / ${row.unitCode}`} rules={required}><InputNumber placeholder="Nhập đơn giá" min={0.01} /></Form.Item>
    <Form.Item name="taxRate" label="Thuế suất (%)" rules={required}><InputNumber placeholder="Nhập thuế suất (%)" min={0} max={100} /></Form.Item>
    <Button type="primary" htmlType="submit" loading={busy}>Tạo đơn mua nháp</Button>
  </Form>;
}

export function MaterialNeedsTab() {
  const { can } = useCan();
  const navigate = useNavigate();
  const warehouses = useWarehouses(true);
  const [params] = useSearchParams();
  const warehouseId = Number(params.get('warehouseId')) || undefined;
  const dateParam = params.get('needBy');
  const needBy = dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) && dayjs(dateParam).isValid()
    ? dayjs(dateParam) : dayjs().add(14, 'day');
  const [filter, setFilter] = useState(() => warehouseId ? { warehouseId, needBy: iso(needBy) } : null);
  const [draft, setDraft] = useState(null);
  const { run, busy } = useActions('material-needs');
  const query = useQuery({ queryKey: ['material-needs', filter], queryFn: () => read('/material-purchase-needs', filter), enabled: !!filter });
  const quantity = (title, dataIndex) => ({ title, dataIndex, render: (value, row) => `${fmtQty(value)} ${row.unitCode}` });
  return <Card title="Đề nghị mua nguyên vật liệu">
    <Form layout="inline" initialValues={{ warehouseId, needBy }} style={{ rowGap: 8, marginBottom: 12 }}
      onFinish={({ needBy, warehouseId }) => setFilter({ warehouseId, needBy: iso(needBy) })}>
      <Form.Item label="Kho NVL" name="warehouseId" rules={required}><Select placeholder="Chọn kho NVL" options={warehouses} style={{ width: 210 }} /></Form.Item>
      <Form.Item label="Nhu cầu đến" name="needBy" rules={required}><DatePicker placeholder="Chọn nhu cầu đến (dd/mm/yyyy)" format="DD/MM/YYYY" /></Form.Item>
      <Button type="primary" htmlType="submit" loading={query.isFetching}>Tính nhu cầu</Button>
    </Form>
    <Typography.Paragraph type="secondary">Nguồn mua dự kiến gồm đơn đã duyệt và được phân về kho trong kế hoạch NVL.</Typography.Paragraph>
    {query.error && <Alert type="error" showIcon message={query.error.message} />}
    <Table size="small" rowKey="itemId" scroll={{ x: 780 }} dataSource={query.data ?? []} loading={query.isFetching} pagination={{ pageSize: 20 }}
      columns={[
        { title: 'Nguyên vật liệu', render: (_, row) => `${row.itemCode} – ${row.itemName}` },
        { title: 'Nhu cầu sớm nhất', dataIndex: 'firstNeed', render: viDate },
        quantity('Nhu cầu', 'requiredQty'), quantity('Tồn dùng được', 'availableQty'),
        quantity('Mua chờ về', 'incomingQty'), quantity('Còn thiếu', 'shortageQty'),
        { title: 'Đơn mua', render: (_, row) => row.draft
          ? <Link to={`/purchasing?open=${row.draft.id}`}>{row.draft.docNo}</Link>
          : row.shortageQty > 0 && can('MATERIAL_PLAN', 'create') && can('PURCHASE_ORDER', 'view') && can('PURCHASE_ORDER', 'create')
            && <Button size="small" onClick={() => setDraft({ row, filter })}>Lập nháp</Button> },
      ]} />
    {draft && <Modal open title="Đơn mua theo đề nghị" footer={null} onCancel={() => setDraft(null)}>
      <MaterialDraftForm row={draft.row} busy={busy} onSave={(values) => run(() => post('/material-purchase-needs/draft',
        { ...draft.filter, itemId: draft.row.itemId, ...values }), (order) => {
        setDraft(null);
        navigate(`/purchasing?open=${order.id}`);
      })} />
    </Modal>}
  </Card>;
}
