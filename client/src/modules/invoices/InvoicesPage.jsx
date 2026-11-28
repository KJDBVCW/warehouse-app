import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Card, Divider, Input, Modal, Table, Tag, Typography } from 'antd';
import {
  AppstoreOutlined,
  BarChartOutlined,
  EditOutlined,
  ExportOutlined,
  EyeOutlined,
  FileDoneOutlined,
  FileSearchOutlined,
  FileTextOutlined,
  HistoryOutlined,
  ImportOutlined,
  LinkOutlined,
  LockOutlined,
  ReloadOutlined,
  StopOutlined,
  TeamOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import {
  DOC_CONFIG,
  INVOICE_STATUS,
  RECONCILIATION_STATUS,
  fmtMoney,
  invoiceApi,
} from '../../api/inventory.js';
import { fmtQty } from '../../components/catalog.jsx';
import { useAuth } from '../../auth/AuthContext.jsx';
import { useCan } from '../../auth/usePermission.js';
import DocumentListShell from '../../components/DocumentListShell.jsx';
import ProcessDiagram from '../../components/ProcessDiagram.jsx';
import ReferenceLinks from '../../components/ReferenceLinks.jsx';
import ScrollableModuleTabs from '../../components/ScrollableModuleTabs.jsx';
import InventoryDocModal from '../warehouse/InventoryDocModal.jsx';
import InvoiceModal, { InvoiceStatusTag, PaymentStatusTag, ReconciliationTag } from './InvoiceModal.jsx';

/** MH13 – Hóa đơn & đối chiếu chứng từ kho theo khung danh sách chung GĐ6C. */
export default function InvoicesPage() {
  const { message } = App.useApp();
  const { user } = useAuth();
  const { can } = useCan();
  const qc = useQueryClient();
  const navigate = useNavigate();

  const [tab, setTab] = useState('process');
  const [modalOpen, setModalOpen] = useState(false);
  const [openId, setOpenId] = useState(null);
  const [initialInvoice, setInitialInvoice] = useState(null);
  const [whDocModal, setWhDocModal] = useState({ open: false, docType: 'NK', docId: null });
  const [reloadToken, setReloadToken] = useState(0);
  const [cancelModal, setCancelModal] = useState({ open: false, row: null, text: '' });
  const [busy, setBusy] = useState(false);

  const unmatchedQ = useQuery({
    queryKey: ['invoices-unmatched', reloadToken],
    queryFn: invoiceApi.unmatched,
    enabled: tab === 'unmatched',
  });

  const openInvoice = (id, initVals = null) => {
    setOpenId(id);
    setInitialInvoice(initVals);
    setModalOpen(true);
  };

  const refreshAll = () => {
    setReloadToken((n) => n + 1);
    qc.invalidateQueries({ queryKey: ['invoices'] });
    unmatchedQ.refetch();
  };

  const onConfirmCancel = async () => {
    if (!cancelModal.text.trim()) {
      message.error('Bắt buộc nhập lý do hủy hóa đơn.');
      return;
    }
    try {
      setBusy(true);
      await invoiceApi.cancel(cancelModal.row.id, { version: cancelModal.row.version, comment: cancelModal.text.trim() });
      message.success('Đã hủy hóa đơn.');
      setCancelModal({ open: false, row: null, text: '' });
      refreshAll();
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const columns = useMemo(
    () => [
      {
        key: 'invoiceDate',
        title: 'Ngày HĐ',
        dataIndex: 'invoiceDate',
        sortKey: 'invoiceDate',
        width: 105,
        render: (v) => (v ? dayjs(v).format('DD/MM/YYYY') : ''),
      },
      {
        key: 'invoiceFullNo',
        title: 'Ký hiệu / Số HĐ',
        exportKey: 'invoiceFullNo',
        sortKey: 'invoiceNo',
        width: 155,
        render: (_, r) => (
          <Typography.Link
            strong
            onClick={(e) => {
              e.stopPropagation();
              openInvoice(r.id);
            }}
          >
            {r.serialNo}/{r.invoiceNo}
          </Typography.Link>
        ),
      },
      {
        key: 'direction',
        title: 'Chiều',
        dataIndex: 'direction',
        width: 95,
        render: (v) => <Tag color={v === 'purchase' ? 'blue' : 'purple'}>{v === 'purchase' ? 'Mua vào' : 'Bán ra'}</Tag>,
      },
      {
        key: 'partnerName',
        title: 'Đối tác',
        dataIndex: 'partnerName',
        width: 210,
        ellipsis: true,
        render: (_, r) => `${r.partnerCode} – ${r.partnerName}`,
      },
      { key: 'note', title: 'Ghi chú', dataIndex: 'note', ellipsis: true, width: 170, render: (v) => v || '—' },
      { key: 'subtotal', title: 'Tiền hàng', dataIndex: 'subtotal', width: 115, align: 'right', render: fmtMoney, defaultHidden: true },
      { key: 'taxTotal', title: 'Thuế', dataIndex: 'taxTotal', width: 100, align: 'right', render: fmtMoney, defaultHidden: true },
      {
        key: 'grandTotal',
        title: 'Tổng tiền',
        dataIndex: 'grandTotal',
        sortKey: 'grandTotal',
        width: 125,
        align: 'right',
        render: fmtMoney,
      },
      { key: 'reconciliationStatus', title: 'Đối chiếu', dataIndex: 'reconciliationStatus', width: 120, render: (s) => <ReconciliationTag status={s} /> },
      { key: 'paymentStatus', title: 'Thanh toán', dataIndex: 'paymentStatus', width: 130, render: (s) => <PaymentStatusTag status={s} /> },
      { key: 'status', title: 'Trạng thái', dataIndex: 'status', sortKey: 'status', width: 95, render: (s) => <InvoiceStatusTag status={s} /> },
      {
        key: 'references',
        title: 'Tham chiếu',
        exportKey: 'referencesText',
        width: 175,
        render: (_, r) => <ReferenceLinks references={r.references} maxVisible={2} />,
      },
      { key: 'createdByName', title: 'Người lập', dataIndex: 'createdByName', width: 130, defaultHidden: true },
    ],
    [],
  );

  const detailColumns = useMemo(
    () => [
      { key: 'stt', title: 'STT', width: 50, align: 'center', render: (_, __, i) => i + 1 },
      { key: 'itemCode', title: 'Mã hàng', dataIndex: 'itemCode', width: 115 },
      { key: 'itemName', title: 'Tên hàng', dataIndex: 'itemName', ellipsis: true },
      { key: 'unitCode', title: 'ĐVT', dataIndex: 'unitCode', width: 70, align: 'center' },
      { key: 'qty', title: 'Số lượng', dataIndex: 'qty', width: 90, align: 'right', render: fmtQty },
      { key: 'unitPrice', title: 'Đơn giá', dataIndex: 'unitPrice', width: 110, align: 'right', render: fmtMoney },
      { key: 'lineAmount', title: 'Tiền hàng', dataIndex: 'lineAmount', width: 115, align: 'right', render: fmtMoney },
      { key: 'taxRate', title: 'Thuế %', dataIndex: 'taxRate', width: 75, align: 'right', render: (v) => `${v ?? 0}%` },
      { key: 'taxAmount', title: 'Tiền thuế', dataIndex: 'taxAmount', width: 105, align: 'right', render: fmtMoney },
      { key: 'lineTotal', title: 'Thành tiền', dataIndex: 'lineTotal', width: 120, align: 'right', render: fmtMoney },
    ],
    [],
  );

  const buildRowMenu = (row) => {
    const items = [];
    const isCreator = row.createdBy === user?.id;
    if (row.status === 'active') {
      if (isCreator && can('INVOICE', 'update')) {
        items.push({ key: 'edit', icon: <EditOutlined />, label: 'Sửa / Đối chiếu', onClick: () => openInvoice(row.id) });
      }
      items.push({ key: 'link', icon: <LinkOutlined />, label: 'Liên kết phiếu kho', onClick: () => openInvoice(row.id) });
      items.push({ key: 'history', icon: <HistoryOutlined />, label: 'Lịch sử', onClick: () => openInvoice(row.id) });
      if (isCreator && can('INVOICE', 'cancel')) {
        items.push({ type: 'divider' });
        items.push({
          key: 'cancel',
          icon: <StopOutlined />,
          label: 'Hủy hóa đơn',
          danger: true,
          onClick: () => setCancelModal({ open: true, row, text: '' }),
        });
      }
    } else {
      items.push({ key: 'history', icon: <HistoryOutlined />, label: 'Lịch sử', onClick: () => openInvoice(row.id) });
    }
    return items;
  };

  const processNodes = [
    { key: 'nk', label: 'Phiếu nhập kho', Icon: ImportOutlined, x: 150, y: 92, tick: 'up', allowed: can('INV_RECEIPT', 'view'), actionHint: 'Xem phiếu nhập kho đã ghi sổ' },
    { key: 'hd-in', label: 'Hóa đơn mua vào', Icon: FileTextOutlined, x: 390, y: 92, tick: 'up', allowed: can('INVOICE', 'create'), actionHint: 'Lập hóa đơn mua vào' },
    { key: 'reconcile', label: 'Đối chiếu chứng từ', Icon: FileDoneOutlined, x: 640, y: 92, tick: 'up', allowed: can('INVOICE', 'view'), actionHint: 'Mở Danh sách hóa đơn để đối chiếu' },
    { key: 'xk', label: 'Phiếu xuất kho', Icon: ExportOutlined, x: 150, y: 278, tick: 'down', allowed: can('INV_ISSUE', 'view'), actionHint: 'Xem phiếu xuất kho đã ghi sổ' },
    { key: 'hd-out', label: 'Hóa đơn bán ra', Icon: FileTextOutlined, x: 390, y: 278, tick: 'down', allowed: can('INVOICE', 'create'), actionHint: 'Lập hóa đơn bán ra' },
    { key: 'unmatched', label: 'Chưa đối chiếu / Lệch', Icon: WarningOutlined, x: 640, y: 278, tick: 'down', allowed: can('INVOICE', 'view'), actionHint: 'Rà soát phiếu kho chưa gắn hóa đơn & hóa đơn lệch' },
  ];

  const processShortcuts = [
    { key: 'partners', label: 'Đối tác (KH/NCC)', Icon: TeamOutlined, to: '/catalog/partners', allowed: can('CAT_PARTNER', 'view') },
    { key: 'items', label: 'Hàng hóa, vật tư', Icon: AppstoreOutlined, to: '/catalog/items', allowed: can('CAT_ITEM', 'view') },
    { key: 'search', label: 'Tra cứu chứng từ', Icon: FileSearchOutlined, to: '/general/documents', allowed: can('DOC_SEARCH', 'view') },
    { key: 'nxt', label: 'Báo cáo NXT', Icon: BarChartOutlined, to: '/reports?tab=nxt', allowed: can('REPORT', 'view') },
    { key: 'periods', label: 'Kỳ và khóa sổ', Icon: LockOutlined, to: '/general/periods', allowed: can('PERIOD_LOCK', 'view') },
  ];

  const onSelectProcessNode = (node) => {
    if (node.key === 'nk') navigate('/warehouse/receipts');
    else if (node.key === 'xk') navigate('/warehouse/issues');
    else if (node.key === 'hd-in') openInvoice(null, { direction: 'purchase' });
    else if (node.key === 'hd-out') openInvoice(null, { direction: 'sales' });
    else if (node.key === 'reconcile') setTab('list');
    else if (node.key === 'unmatched') setTab('unmatched');
  };

  return (
    <>
      <ScrollableModuleTabs
        activeKey={tab}
        onChange={setTab}
        items={[
          {
            key: 'process',
            label: 'Quy trình',
            children: (
              <ProcessDiagram
                title="NGHIỆP VỤ HÓA ĐƠN & ĐỐI CHIẾU"
                nodes={processNodes}
                shortcuts={processShortcuts}
                onSelectNode={onSelectProcessNode}
              />
            ),
          },
          {
            key: 'list',
            label: 'Danh sách hóa đơn',
            children: (
              <Card title="Danh sách hóa đơn">
                <DocumentListShell
                  screenKey="HD"
                  title="Hóa đơn"
                  queryKeyBase="invoices"
                  fetchList={(params) => {
                    const { from, to, ...rest } = params;
                    return invoiceApi.list({ ...rest, dateFrom: from, dateTo: to });
                  }}
                  fetchDetail={(row) => invoiceApi.get(row.id)}
                  detailAmountKey="lineTotal"
                  summaryAmountColKey="grandTotal"
                  statusOptions={Object.entries(INVOICE_STATUS).map(([value, m]) => ({ value, label: m.label }))}
                  showWarehouseFilter={false}
                  partnerFilterRole="all"
                  extraFilterDefs={[
                    {
                      key: 'direction',
                      label: 'Chiều hóa đơn',
                      options: [
                        { value: 'purchase', label: 'Mua vào' },
                        { value: 'sales', label: 'Bán ra' },
                      ],
                    },
                    {
                      key: 'reconciliationStatus',
                      label: 'Đối chiếu',
                      options: Object.entries(RECONCILIATION_STATUS).map(([value, m]) => ({ value, label: m.label })),
                    },
                  ]}
                  canCreate={can('INVOICE', 'create')}
                  createLabel="Thêm"
                  onCreateDefault={() => openInvoice(null, { direction: 'purchase' })}
                  createMenuItems={[
                    { key: 'purchase', label: 'Hóa đơn mua vào', onClick: () => openInvoice(null, { direction: 'purchase' }) },
                    { key: 'sales', label: 'Hóa đơn bán ra', onClick: () => openInvoice(null, { direction: 'sales' }) },
                  ]}
                  onOpenRow={(row) => openInvoice(row.id)}
                  buildRowMenuItems={buildRowMenu}
                  reloadToken={reloadToken}
                />
              </Card>
            ),
          },
          {
            key: 'unmatched',
            label: 'Chưa đối chiếu',
            children: (
              <Card
                title="Chứng từ & hóa đơn chưa đối chiếu"
                extra={
                  <Button icon={<ReloadOutlined />} onClick={() => unmatchedQ.refetch()} loading={unmatchedQ.isFetching}>
                    Làm mới
                  </Button>
                }
              >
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
                            onClick={() =>
                              openInvoice(null, {
                                direction: r.direction,
                                partnerId: r.partnerId,
                                note: `Hóa đơn cho phiếu ${r.docNo}`,
                              })
                            }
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
              </Card>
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

      <Modal
        open={cancelModal.open}
        title={`Hủy hóa đơn ${cancelModal.row ? `${cancelModal.row.serialNo}/${cancelModal.row.invoiceNo}` : ''}`}
        okText="Xác nhận hủy"
        okButtonProps={{ danger: true, loading: busy }}
        cancelText="Đóng"
        onCancel={() => setCancelModal({ open: false, row: null, text: '' })}
        onOk={onConfirmCancel}
      >
        <Typography.Paragraph>Hóa đơn sẽ chuyển sang trạng thái Đã hủy và giữ lịch sử. Bắt buộc nhập lý do:</Typography.Paragraph>
        <Input.TextArea
          rows={3}
          value={cancelModal.text}
          onChange={(e) => setCancelModal((p) => ({ ...p, text: e.target.value }))}
          placeholder="Nhập lý do hủy..."
        />
      </Modal>
    </>
  );
}
