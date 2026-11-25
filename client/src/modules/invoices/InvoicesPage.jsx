import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Card, DatePicker, Divider, Input, Select, Space, Table, Tabs, Tag } from 'antd';
import { EyeOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import {
  DOC_CONFIG,
  INVOICE_STATUS,
  RECONCILIATION_STATUS,
  fmtMoney,
  invoiceApi,
} from '../../api/inventory.js';
import { catalogApi } from '../../api/catalog.js';
import { useCan } from '../../auth/usePermission.js';
import InventoryDocModal from '../warehouse/InventoryDocModal.jsx';
import InvoiceModal, { InvoiceStatusTag, PaymentStatusTag, ReconciliationTag } from './InvoiceModal.jsx';

/** MH13 – Hóa đơn & đối chiếu chứng từ kho. */
export default function InvoicesPage() {
  const { can } = useCan();

  const [tab, setTab] = useState('list');
  const [q, setQ] = useState('');
  const [direction, setDirection] = useState();
  const [status, setStatus] = useState();
  const [reconciliationStatus, setReconciliationStatus] = useState();
  const [partnerId, setPartnerId] = useState();
  const [range, setRange] = useState(null);
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [openId, setOpenId] = useState(null);
  const [initialInvoice, setInitialInvoice] = useState(null);
  const [whDocModal, setWhDocModal] = useState({ open: false, docType: 'NK', docId: null });

  const partnersQ = useQuery({
    queryKey: ['partners-select'],
    queryFn: () => catalogApi.partners({ pageSize: 200 }).then((r) => r.data),
  });

  const params = {
    q: q || undefined,
    direction,
    status,
    reconciliationStatus,
    partnerId,
    dateFrom: range?.[0]?.format('YYYY-MM-DD'),
    dateTo: range?.[1]?.format('YYYY-MM-DD'),
    page,
    pageSize: 20,
  };

  const listQ = useQuery({
    queryKey: ['invoices', params],
    queryFn: () => invoiceApi.list(params),
  });

  const unmatchedQ = useQuery({
    queryKey: ['invoices-unmatched'],
    queryFn: invoiceApi.unmatched,
    enabled: tab === 'unmatched',
  });

  const openInvoice = (id) => {
    setOpenId(id);
    setInitialInvoice(null);
    setModalOpen(true);
  };

  const refreshAll = () => {
    listQ.refetch();
    unmatchedQ.refetch();
  };

  return (
    <Card
      title="Hóa đơn & đối chiếu"
      extra={
        can('INVOICE', 'create') && (
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              setOpenId(null);
              setInitialInvoice(null);
              setModalOpen(true);
            }}
          >
            Nhập hóa đơn
          </Button>
        )
      }
    >
      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          {
            key: 'list',
            label: 'Danh sách hóa đơn',
            children: (
              <>
                <Space wrap style={{ marginBottom: 14 }}>
                  <Input.Search allowClear placeholder="Tìm ký hiệu, số HĐ, đối tác" style={{ width: 230 }} onSearch={(v) => { setQ(v); setPage(1); }} />
                  <Select
                    allowClear
                    placeholder="Chiều"
                    style={{ width: 135 }}
                    value={direction}
                    onChange={(v) => { setDirection(v); setPage(1); }}
                    options={[
                      { value: 'purchase', label: 'Mua vào' },
                      { value: 'sales', label: 'Bán ra' },
                    ]}
                  />
                  <Select
                    allowClear
                    showSearch
                    optionFilterProp="label"
                    placeholder="Đối tác"
                    style={{ width: 205 }}
                    value={partnerId}
                    onChange={(v) => { setPartnerId(v); setPage(1); }}
                    options={(partnersQ.data ?? []).map((p) => ({ value: p.id, label: `${p.code} – ${p.name}` }))}
                  />
                  <Select
                    allowClear
                    placeholder="Đối chiếu"
                    style={{ width: 145 }}
                    value={reconciliationStatus}
                    onChange={(v) => { setReconciliationStatus(v); setPage(1); }}
                    options={Object.entries(RECONCILIATION_STATUS).map(([value, m]) => ({ value, label: m.label }))}
                  />
                  <Select
                    allowClear
                    placeholder="Trạng thái"
                    style={{ width: 130 }}
                    value={status}
                    onChange={(v) => { setStatus(v); setPage(1); }}
                    options={Object.entries(INVOICE_STATUS).map(([value, m]) => ({ value, label: m.label }))}
                  />
                  <DatePicker.RangePicker format="DD/MM/YYYY" value={range} onChange={(r) => { setRange(r); setPage(1); }} />
                </Space>

                <Table
                  rowKey="id"
                  size="small"
                  loading={listQ.isLoading}
                  dataSource={listQ.data?.data ?? []}
                  pagination={{ current: page, pageSize: 20, total: listQ.data?.total ?? 0, onChange: setPage }}
                  columns={[
                    {
                      title: 'Chiều',
                      dataIndex: 'direction',
                      width: 90,
                      render: (v) => <Tag color={v === 'purchase' ? 'blue' : 'purple'}>{v === 'purchase' ? 'Mua vào' : 'Bán ra'}</Tag>,
                    },
                    {
                      title: 'Ký hiệu / Số HĐ',
                      width: 155,
                      render: (_, r) => (
                        <Button type="link" style={{ padding: 0 }} onClick={() => openInvoice(r.id)}>
                          {r.serialNo}/{r.invoiceNo}
                        </Button>
                      ),
                    },
                    { title: 'Ngày HĐ', dataIndex: 'invoiceDate', width: 100, render: (v) => dayjs(v).format('DD/MM/YYYY') },
                    { title: 'Đối tác', render: (_, r) => `${r.partnerCode} – ${r.partnerName}` },
                    { title: 'Tiền hàng', dataIndex: 'subtotal', width: 115, align: 'right', render: fmtMoney },
                    { title: 'Thuế', dataIndex: 'taxTotal', width: 100, align: 'right', render: fmtMoney },
                    { title: 'Tổng tiền', dataIndex: 'grandTotal', width: 120, align: 'right', render: fmtMoney },
                    { title: 'Đối chiếu', dataIndex: 'reconciliationStatus', width: 120, render: (s) => <ReconciliationTag status={s} /> },
                    { title: 'Thanh toán', dataIndex: 'paymentStatus', width: 135, render: (s) => <PaymentStatusTag status={s} /> },
                    { title: 'Trạng thái', dataIndex: 'status', width: 95, render: (s) => <InvoiceStatusTag status={s} /> },
                    {
                      title: '',
                      width: 72,
                      render: (_, r) => (
                        <Button size="small" icon={<EyeOutlined />} onClick={() => openInvoice(r.id)}>
                          Mở
                        </Button>
                      ),
                    },
                  ]}
                />
              </>
            ),
          },
          {
            key: 'unmatched',
            label: 'Chưa đối chiếu',
            children: (
              <>
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
                  <Button icon={<ReloadOutlined />} onClick={() => unmatchedQ.refetch()} loading={unmatchedQ.isFetching}>
                    Làm mới
                  </Button>
                </div>

                <Divider orientation="left" style={{ marginTop: 0 }}>
                  Phiếu kho đã ghi sổ chưa gắn hóa đơn ({unmatchedQ.data?.uninvoicedDocuments?.length ?? 0})
                </Divider>
                <Table
                  rowKey="id"
                  size="small"
                  loading={unmatchedQ.isLoading}
                  pagination={{ pageSize: 10 }}
                  dataSource={unmatchedQ.data?.uninvoicedDocuments ?? []}
                  columns={[
                    {
                      title: 'Số phiếu',
                      dataIndex: 'docNo',
                      width: 145,
                      render: (v, r) => (
                        <Button type="link" style={{ padding: 0 }} onClick={() => setWhDocModal({ open: true, docType: r.docType, docId: r.id })}>
                          {v}
                        </Button>
                      ),
                    },
                    {
                      title: 'Chiều',
                      dataIndex: 'direction',
                      width: 90,
                      render: (v) => <Tag color={v === 'purchase' ? 'blue' : 'purple'}>{v === 'purchase' ? 'Mua vào' : 'Bán ra'}</Tag>,
                    },
                    { title: 'Lý do', render: (_, r) => DOC_CONFIG[r.docType]?.reasons?.[r.reason] ?? r.reason },
                    { title: 'Kho', dataIndex: 'warehouseCode', width: 95 },
                    { title: 'Ngày HT', dataIndex: 'postingDate', width: 100, render: (v) => dayjs(v).format('DD/MM/YYYY') },
                    { title: 'Đối tác', render: (_, r) => (r.partnerCode ? `${r.partnerCode} – ${r.partnerName}` : '—') },
                    { title: 'Giá trị kho', dataIndex: 'totalAmount', width: 125, align: 'right', render: fmtMoney },
                    {
                      title: '',
                      width: 115,
                      render: (_, r) =>
                        can('INVOICE', 'create') && (
                          <Button
                            size="small"
                            onClick={() => {
                              setOpenId(null);
                              setInitialInvoice({
                                direction: r.direction,
                                partnerId: r.partnerId,
                                note: `Hóa đơn cho phiếu ${r.docNo}`,
                              });
                              setModalOpen(true);
                            }}
                          >
                            Tạo hóa đơn
                          </Button>
                        ),
                    },
                  ]}
                />

                <Divider orientation="left">
                  Hóa đơn chưa liên kết đủ / còn lệch ({unmatchedQ.data?.unmatchedInvoices?.length ?? 0})
                </Divider>
                <Table
                  rowKey="id"
                  size="small"
                  loading={unmatchedQ.isLoading}
                  pagination={{ pageSize: 10 }}
                  dataSource={unmatchedQ.data?.unmatchedInvoices ?? []}
                  columns={[
                    {
                      title: 'Chiều',
                      dataIndex: 'direction',
                      width: 90,
                      render: (v) => <Tag color={v === 'purchase' ? 'blue' : 'purple'}>{v === 'purchase' ? 'Mua vào' : 'Bán ra'}</Tag>,
                    },
                    {
                      title: 'Ký hiệu / Số HĐ',
                      width: 155,
                      render: (_, r) => (
                        <Button type="link" style={{ padding: 0 }} onClick={() => openInvoice(r.id)}>
                          {r.serialNo}/{r.invoiceNo}
                        </Button>
                      ),
                    },
                    { title: 'Ngày HĐ', dataIndex: 'invoiceDate', width: 100, render: (v) => dayjs(v).format('DD/MM/YYYY') },
                    { title: 'Đối tác', render: (_, r) => `${r.partnerCode} – ${r.partnerName}` },
                    { title: 'Tổng tiền', dataIndex: 'grandTotal', width: 120, align: 'right', render: fmtMoney },
                    { title: 'Đối chiếu', dataIndex: 'reconciliationStatus', width: 120, render: (s) => <ReconciliationTag status={s} /> },
                    {
                      title: '',
                      width: 75,
                      render: (_, r) => (
                        <Button size="small" icon={<EyeOutlined />} onClick={() => openInvoice(r.id)}>
                          Mở
                        </Button>
                      ),
                    },
                  ]}
                />
              </>
            ),
          },
        ]}
      />

      <InvoiceModal
        invoiceId={openId}
        initialValues={initialInvoice}
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onChanged={refreshAll}
      />

      {whDocModal.open && (
        <InventoryDocModal
          docType={whDocModal.docType}
          docId={whDocModal.docId}
          open={whDocModal.open}
          onClose={() => setWhDocModal((p) => ({ ...p, open: false }))}
          onChanged={refreshAll}
        />
      )}
    </Card>
  );
}
