import { useEffect, useMemo, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { App, Input, Modal, Typography } from 'antd';
import {
  AppstoreOutlined,
  CheckOutlined,
  CloseOutlined,
  EditOutlined,
  FileDoneOutlined,
  HistoryOutlined,
  ImportOutlined,
  RollbackOutlined,
  SendOutlined,
  SettingOutlined,
  ShoppingCartOutlined,
  StopOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { DOC_STATUS, RECEIPT_STATUS, fmtMoney, purchaseOrderApi } from '../../api/inventory.js';
import { fmtQty } from '../../components/catalog.jsx';
import { useAuth } from '../../auth/AuthContext.jsx';
import { useCan } from '../../auth/usePermission.js';
import DocumentListShell from '../../components/DocumentListShell.jsx';
import ProcessDiagram from '../../components/ProcessDiagram.jsx';
import ReferenceLinks from '../../components/ReferenceLinks.jsx';
import ScrollableModuleTabs from '../../components/ScrollableModuleTabs.jsx';
import InventoryDocModal, { DocStatusTag } from '../warehouse/InventoryDocModal.jsx';
import InventoryDocTab from '../warehouse/InventoryDocTab.jsx';
import InvoicesPage from '../invoices/InvoicesPage.jsx';
import InvoiceModal from '../invoices/InvoiceModal.jsx';
import { reportPath } from '../reports/reportLinks.js';
import { CommercialForm, CommercialRegister, commercialLabel } from '../commercial/CommercialForms.jsx';
import PurchaseOrderModal, { ReceiptStatusTag } from './PurchaseOrderModal.jsx';

/**
 * Phân hệ Mua hàng (GĐ5 + GĐ6C Phần C):
 * - Tab 1: Đơn mua hàng (DMH)
 * - Tab 2: Nhập mua (NK lý do Mua hàng – C4 yêu cầu đồng thời PURCHASE_ORDER:view & INV_RECEIPT:view)
 * - Tab 3: Trả lại hàng mua (XK lý do Trả hàng NCC – C4 yêu cầu đồng thời PURCHASE_ORDER:view & INV_ISSUE:view)
 */
export default function PurchasingPage() {
  const { message } = App.useApp();
  const { user } = useAuth();
  const { can } = useCan();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const [activeTab, setActiveTab] = useState(searchParams.get('tab') || 'process');
  const [modalOpen, setModalOpen] = useState(false);
  const [processForm, setProcessForm] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [reasonAction, setReasonAction] = useState({ open: false, action: null, row: null, title: '', desc: '', text: '' });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const openParam = Number(searchParams.get('open'));
    if (openParam > 0) {
      setOpenId(openParam);
      setModalOpen(true);
      searchParams.delete('open');
      setSearchParams(searchParams, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const triggerReload = () => {
    setReloadToken((n) => n + 1);
    qc.invalidateQueries({ queryKey: ['purchase-orders'] });
  };

  const openPo = (id) => {
    setOpenId(id);
    setModalOpen(true);
  };

  const onDirect = async (action, row) => {
    try {
      setBusy(true);
      if (action === 'submit') await purchaseOrderApi.submit(row.id, { version: row.version, comment: '' });
      else if (action === 'approve') await purchaseOrderApi.approve(row.id, { version: row.version, comment: '' });
      message.success('Đã thực hiện thành công.');
      triggerReload();
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const onConfirmReason = async () => {
    if (!reasonAction.text.trim()) {
      message.error('Bắt buộc nhập lý do.');
      return;
    }
    try {
      setBusy(true);
      const { action, row, text } = reasonAction;
      if (action === 'cancel') await purchaseOrderApi.cancel(row.id, { version: row.version, comment: text.trim() });
      else if (action === 'reject') await purchaseOrderApi.reject(row.id, { version: row.version, comment: text.trim() });
      message.success('Đã thực hiện thành công.');
      setReasonAction({ open: false, action: null, row: null, title: '', desc: '', text: '' });
      triggerReload();
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const dmhColumns = useMemo(
    () => [
      {
        key: 'postingDate',
        title: 'Ngày hạch toán',
        dataIndex: 'postingDate',
        sortKey: 'postingDate',
        width: 115,
        render: (v) => (v ? dayjs(v).format('DD/MM/YYYY') : ''),
      },
      {
        key: 'docNo',
        title: 'Số đơn mua',
        dataIndex: 'docNo',
        sortKey: 'docNo',
        width: 145,
        render: (v, r) => (
          <Typography.Link
            strong
            onClick={(e) => {
              e.stopPropagation();
              openPo(r.id);
            }}
          >
            {v}
          </Typography.Link>
        ),
      },
      {
        key: 'supplierName',
        title: 'Nhà cung cấp',
        dataIndex: 'supplierName',
        width: 210,
        ellipsis: true,
        render: (_, r) => `${r.supplierCode} – ${r.supplierName}`,
      },
      { key: 'note', title: 'Diễn giải', dataIndex: 'note', ellipsis: true, width: 200, render: (v) => v || '—' },
      {
        key: 'grandTotal',
        title: 'Tổng tiền',
        dataIndex: 'grandTotal',
        sortKey: 'grandTotal',
        width: 130,
        align: 'right',
        render: fmtMoney,
      },
      {
        key: 'expectedDate',
        title: 'Giao dự kiến',
        dataIndex: 'expectedDate',
        width: 105,
        render: (v) => (v ? dayjs(v).format('DD/MM/YYYY') : '—'),
      },
      {
        key: 'status',
        title: 'Duyệt',
        dataIndex: 'status',
        sortKey: 'status',
        width: 130,
        render: (s) => <DocStatusTag status={s} />,
      },
      {
        key: 'receiptStatus',
        title: 'Nhận hàng',
        dataIndex: 'receiptStatus',
        width: 130,
        render: (s) => <ReceiptStatusTag status={s} />,
      },
      {
        key: 'references',
        title: 'Tham chiếu',
        exportKey: 'referencesText',
        width: 180,
        render: (_, r) => <ReferenceLinks references={r.references} maxVisible={2} />,
      },
      { key: 'createdByName', title: 'Người lập', dataIndex: 'createdByName', width: 130, defaultHidden: true },
    ],
    [],
  );

  const dmhDetailColumns = useMemo(
    () => [
      { key: 'stt', title: 'STT', width: 50, align: 'center', render: (_, __, i) => i + 1 },
      { key: 'itemCode', title: 'Mã hàng', dataIndex: 'itemCode', width: 115 },
      { key: 'itemName', title: 'Tên hàng', dataIndex: 'itemName', ellipsis: true },
      { key: 'unitCode', title: 'ĐVT', dataIndex: 'unitCode', width: 70, align: 'center' },
      { key: 'qty', title: 'SL đặt', dataIndex: 'qty', width: 90, align: 'right', render: fmtQty },
      { key: 'receivedBaseQty', title: 'Đã nhận (ĐVT chính)', dataIndex: 'receivedBaseQty', width: 130, align: 'right', render: fmtQty },
      { key: 'unitPrice', title: 'Đơn giá', dataIndex: 'unitPrice', width: 110, align: 'right', render: fmtMoney },
      { key: 'taxRate', title: 'Thuế %', dataIndex: 'taxRate', width: 75, align: 'right', render: (v) => `${v ?? 0}%` },
      { key: 'lineAmount', title: 'Tiền hàng', dataIndex: 'lineAmount', width: 120, align: 'right', render: fmtMoney },
      { key: 'taxAmount', title: 'Tiền thuế', dataIndex: 'taxAmount', width: 105, align: 'right', render: fmtMoney },
    ],
    [],
  );

  const buildDmhMenu = (row) => {
    const items = [];
    const isCreator = row.createdBy === user?.id;
    if (row.status === 'draft') {
      if (isCreator && can('PURCHASE_ORDER', 'update')) {
        items.push({ key: 'edit', icon: <EditOutlined />, label: 'Sửa', onClick: () => openPo(row.id) });
      }
      if (isCreator && (can('PURCHASE_ORDER', 'create') || can('PURCHASE_ORDER', 'update'))) {
        items.push({ key: 'submit', icon: <SendOutlined />, label: 'Gửi duyệt', onClick: () => onDirect('submit', row) });
      }
      if (isCreator && can('PURCHASE_ORDER', 'cancel')) {
        items.push({ type: 'divider' });
        items.push({
          key: 'cancel',
          icon: <StopOutlined />,
          label: 'Hủy đơn',
          danger: true,
          onClick: () =>
            setReasonAction({ open: true, action: 'cancel', row, title: `Hủy ${row.docNo}`, desc: 'Nhập lý do hủy:', text: '' }),
        });
      }
    } else if (row.status === 'pending_l1' || row.status === 'pending_l2') {
      if (row.canApproveNow) {
        items.push({
          key: 'approve',
          icon: <CheckOutlined />,
          label: row.pendingLevel === 2 ? 'Duyệt cấp 2' : 'Duyệt cấp 1',
          onClick: () => onDirect('approve', row),
        });
        items.push({
          key: 'reject',
          icon: <CloseOutlined />,
          label: 'Từ chối',
          danger: true,
          onClick: () =>
            setReasonAction({ open: true, action: 'reject', row, title: `Từ chối ${row.docNo}`, desc: 'Nhập lý do từ chối:', text: '' }),
        });
      }
    }
    items.push({ key: 'history', icon: <HistoryOutlined />, label: 'Lịch sử', onClick: () => openPo(row.id) });
    return items;
  };

  const canReceipts = can('PURCHASE_ORDER', 'view') && can('INV_RECEIPT', 'view');
  const canReturns = can('PURCHASE_ORDER', 'view') && can('INV_ISSUE', 'view');
  const commercialKinds = ['contract', 'discount'];
  const canUseCommercial = (kind, action) => can('PURCHASE_ORDER', action) && (kind !== 'discount' || can('INVOICE'));

  const processNodes = [
    { key: 'dmh', label: 'Đơn mua hàng', Icon: ShoppingCartOutlined, x: 140, y: 92, tick: 'up', allowed: can('PURCHASE_ORDER', 'create'), actionHint: 'Lập đơn mua hàng' },
    { key: 'receipt', label: 'Nhận hàng hóa, vật tư', Icon: ImportOutlined, x: 350, y: 92, tick: 'up', allowed: can('INV_RECEIPT', 'create'), actionHint: 'Lập phiếu nhập mua' },
    { key: 'inv-in', label: 'Nhận hóa đơn', Icon: FileDoneOutlined, x: 560, y: 92, tick: 'up', allowed: can('INVOICE', 'create'), actionHint: 'Nhập hóa đơn mua vào' },
    { key: 'return', label: 'Trả lại hàng mua', Icon: RollbackOutlined, x: 350, y: 278, tick: 'down', allowed: can('INV_ISSUE', 'create'), actionHint: 'Lập phiếu trả lại hàng mua' },
    { key: 'contract', label: commercialLabel('purchase', 'contract'), Icon: FileDoneOutlined, x: 140, y: 278, tick: 'down', allowed: canUseCommercial('contract', 'create') },
    { key: 'discount', label: commercialLabel('purchase', 'discount'), Icon: FileDoneOutlined, x: 560, y: 278, tick: 'down', allowed: canUseCommercial('discount', 'create') },
  ];

  const processShortcuts = [
    { key: 'ncc', label: 'Nhà cung cấp', Icon: TeamOutlined, to: '/catalog/partners', allowed: can('CAT_PARTNER', 'view') },
    { key: 'items', label: 'Hàng hóa, vật tư', Icon: AppstoreOutlined, to: '/catalog/items', allowed: can('CAT_ITEM', 'view') },
    { key: 'cfg', label: 'Cấu hình duyệt', Icon: SettingOutlined, to: '/admin/approval', allowed: can('SYS_APPROVAL_CONFIG', 'view') },
  ];

  const onSelectProcessNode = (node) => {
    if (node.key === 'dmh') openPo(null);
    else if (node.key === 'receipt') setProcessForm({ docType: 'NK', reason: 'purchase' });
    else if (node.key === 'return') setProcessForm({ docType: 'XK', reason: 'supplier_return' });
    else if (node.key === 'inv-in') setProcessForm({ docType: 'invoice' });
    else if (commercialKinds.includes(node.key)) setProcessForm({ docType: 'commercial', kind: node.key });
  };

  const tabItems = [
    {
      key: 'process',
      label: 'Quy trình',
      children: (
        <ProcessDiagram
          title="NGHIỆP VỤ MUA HÀNG"
          nodes={processNodes}
          width={720}
          shortcuts={processShortcuts}
          onSelectNode={onSelectProcessNode}
        />
      ),
    },
    {
      key: 'po',
      label: 'Đơn mua hàng',
      children: (
        <DocumentListShell
          screenKey="DMH"
          title="Đơn mua hàng"
          queryKeyBase="purchase-orders"
          fetchList={(params) => {
            const { partnerId, ...rest } = params;
            return purchaseOrderApi.list({ ...rest, supplierId: partnerId });
          }}
          fetchDetail={(row) => purchaseOrderApi.get(row.id)}
          columns={dmhColumns}
          detailColumns={dmhDetailColumns}
          detailAmountKey="lineAmount"
          summaryAmountColKey="grandTotal"
          statusOptions={['draft', 'pending_l1', 'pending_l2', 'approved', 'cancelled'].map((v) => ({
            value: v,
            label: DOC_STATUS[v].label,
          }))}
          showWarehouseFilter={false}
          partnerFilterRole="supplier"
          extraFilterDefs={[
            {
              key: 'receiptStatus',
              label: 'Tình trạng nhập',
              options: Object.entries(RECEIPT_STATUS).map(([value, v]) => ({ value, label: v.label })),
            },
          ]}
          canCreate={can('PURCHASE_ORDER', 'create')}
          createLabel="Thêm"
          onCreateDefault={() => openPo(null)}
          onOpenRow={(row) => openPo(row.id)}
          buildRowMenuItems={buildDmhMenu}
          reloadToken={reloadToken}
        />
      ),
    },
  ];

  // C1 & C4: Chỉ hiển thị tab Nhập mua khi user có ĐỒNG THỜI PURCHASE_ORDER:view và INV_RECEIPT:view
  if (can('PURCHASE_ORDER', 'view') && can('INV_RECEIPT', 'view')) {
    tabItems.push({
      key: 'purchase-receipts',
      label: 'Nhập mua',
      children: (
        <InventoryDocTab
          docType="NK"
          screenKey="PURCHASE_NK"
          title="Chứng từ nhập mua hàng"
          fixedReason="purchase"
          viewContext="purchasing"
        />
      ),
    });
  }

  // C1 & C4: Chỉ hiển thị tab Trả lại hàng mua khi user có ĐỒNG THỜI PURCHASE_ORDER:view và INV_ISSUE:view
  if (can('PURCHASE_ORDER', 'view') && can('INV_ISSUE', 'view')) {
    tabItems.push({
      key: 'purchase-returns',
      label: 'Trả lại hàng mua',
      children: (
        <InventoryDocTab
          docType="XK"
          screenKey="PURCHASE_RETURN_XK"
          title="Chứng từ trả lại hàng mua"
          fixedReason="supplier_return"
          viewContext="purchasing"
        />
      ),
    });
  }

  if (can('INVOICE')) tabItems.push({
    key: 'purchase-invoices', label: 'Nhận hóa đơn',
    children: <InvoicesPage fixedDirection="purchase" title="Nhận hóa đơn" />,
  });
  for (const kind of commercialKinds.filter((key) => canUseCommercial(key, 'view'))) tabItems.push({
    key: kind, label: commercialLabel('purchase', kind), children: <CommercialRegister key={kind} direction="purchase" kind={kind} />,
  });

  if (searchParams.get('tab') === 'detail') return <Navigate replace to={reportPath('purchasing')} />;
  return (
    <>
      <ScrollableModuleTabs activeKey={activeTab} onChange={setActiveTab} items={tabItems} />

      <PurchaseOrderModal orderId={openId} open={modalOpen} onClose={() => setModalOpen(false)} onChanged={triggerReload} />
      {processForm?.docType === 'commercial' ? (
        <CommercialForm direction="purchase" kind={processForm.kind} onClose={() => setProcessForm(null)} />
      ) : processForm?.docType === 'invoice' ? (
        <InvoiceModal open fixedDirection="purchase" initialValues={{ direction: 'purchase' }}
          onClose={() => setProcessForm(null)} onChanged={() => qc.invalidateQueries({ queryKey: ['invoices'] })} />
      ) : processForm && (
        <InventoryDocModal open docType={processForm.docType} viewMode="purchasing" initialValues={{ reason: processForm.reason }}
          onClose={() => setProcessForm(null)} onChanged={() => {
            qc.invalidateQueries({ queryKey: ['inv-docs'] });
            qc.invalidateQueries({ queryKey: ['registers'] });
            triggerReload();
          }} />
      )}

      <Modal
        open={reasonAction.open}
        title={reasonAction.title}
        okText="Xác nhận"
        okButtonProps={{ danger: true, loading: busy }}
        cancelText="Đóng"
        onCancel={() => setReasonAction({ open: false, action: null, row: null, title: '', desc: '', text: '' })}
        onOk={onConfirmReason}
      >
        <Typography.Paragraph>{reasonAction.desc}</Typography.Paragraph>
        <Input.TextArea
          rows={3}
          value={reasonAction.text}
          onChange={(e) => setReasonAction((prev) => ({ ...prev, text: e.target.value }))}
          placeholder="Nhập lý do..."
        />
      </Modal>
    </>
  );
}
