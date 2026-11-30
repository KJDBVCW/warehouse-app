import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { App, Input, Modal, Typography } from 'antd';
import {
  AppstoreOutlined,
  BarChartOutlined,
  BarcodeOutlined,
  CarOutlined,
  CheckOutlined,
  CloseOutlined,
  DollarOutlined,
  EditOutlined,
  ExportOutlined,
  FileProtectOutlined,
  FileTextOutlined,
  HistoryOutlined,
  HourglassOutlined,
  PercentageOutlined,
  ProfileOutlined,
  RollbackOutlined,
  SendOutlined,
  ShopOutlined,
  StopOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { DELIVERY_STATUS, DOC_STATUS, fmtMoney, salesOrderApi } from '../../api/inventory.js';
import { fmtQty } from '../../components/catalog.jsx';
import { useAuth } from '../../auth/AuthContext.jsx';
import { useCan } from '../../auth/usePermission.js';
import DocumentListShell from '../../components/DocumentListShell.jsx';
import ProcessDiagram from '../../components/ProcessDiagram.jsx';
import ReferenceLinks from '../../components/ReferenceLinks.jsx';
import ScrollableModuleTabs from '../../components/ScrollableModuleTabs.jsx';
import { DocStatusTag } from '../warehouse/InventoryDocModal.jsx';
import InventoryDocTab from '../warehouse/InventoryDocTab.jsx';
import SalesOrderModal, { CustomerReceiptTag, DeliveryStatusTag } from './SalesOrderModal.jsx';

/**
 * Phân hệ Bán hàng (GĐ5 + GĐ6C Phần C):
 * - Tab 1: Đơn bán hàng (DBH)
 * - Tab 2: Xuất bán (XK lý do Bán hàng – C4 yêu cầu đồng thời SALES_ORDER:view & INV_ISSUE:view)
 * - Tab 3: Hàng bán trả lại (NK lý do Hàng bán bị trả lại – C4 yêu cầu đồng thời SALES_ORDER:view & INV_RECEIPT:view)
 */
export default function SalesPage() {
  const { message } = App.useApp();
  const { user } = useAuth();
  const { can } = useCan();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [activeTab, setActiveTab] = useState(searchParams.get('tab') || 'process');
  const [modalOpen, setModalOpen] = useState(false);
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
    qc.invalidateQueries({ queryKey: ['sales-orders'] });
  };

  const openSo = (id) => {
    setOpenId(id);
    setModalOpen(true);
  };

  const onDirect = async (action, row) => {
    try {
      setBusy(true);
      if (action === 'submit') await salesOrderApi.submit(row.id, { version: row.version, comment: '' });
      else if (action === 'approve') await salesOrderApi.approve(row.id, { version: row.version, comment: '' });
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
      if (action === 'cancel') await salesOrderApi.cancel(row.id, { version: row.version, comment: text.trim() });
      else if (action === 'reject') await salesOrderApi.reject(row.id, { version: row.version, comment: text.trim() });
      message.success('Đã thực hiện thành công.');
      setReasonAction({ open: false, action: null, row: null, title: '', desc: '', text: '' });
      triggerReload();
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const dbhColumns = useMemo(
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
        title: 'Số đơn bán',
        dataIndex: 'docNo',
        sortKey: 'docNo',
        width: 145,
        render: (v, r) => (
          <Typography.Link
            strong
            onClick={(e) => {
              e.stopPropagation();
              openSo(r.id);
            }}
          >
            {v}
          </Typography.Link>
        ),
      },
      {
        key: 'customerName',
        title: 'Khách hàng',
        dataIndex: 'customerName',
        width: 210,
        ellipsis: true,
        render: (_, r) => `${r.customerCode} – ${r.customerName}`,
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
        key: 'deliveryStatus',
        title: 'Giao hàng',
        dataIndex: 'deliveryStatus',
        width: 130,
        render: (s, row) => <Space wrap><DeliveryStatusTag status={s} /><CustomerReceiptTag status={row.receivedStatus} /></Space>,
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

  const dbhDetailColumns = useMemo(
    () => [
      { key: 'stt', title: 'STT', width: 50, align: 'center', render: (_, __, i) => i + 1 },
      { key: 'itemCode', title: 'Mã hàng', dataIndex: 'itemCode', width: 115 },
      { key: 'itemName', title: 'Tên hàng', dataIndex: 'itemName', ellipsis: true },
      { key: 'unitCode', title: 'ĐVT', dataIndex: 'unitCode', width: 70, align: 'center' },
      { key: 'qty', title: 'SL đặt', dataIndex: 'qty', width: 90, align: 'right', render: fmtQty },
      { key: 'deliveredBaseQty', title: 'Đã xuất ghi sổ (ĐVT chính)', dataIndex: 'deliveredBaseQty', width: 140, align: 'right', render: fmtQty },
      { key: 'unitPrice', title: 'Đơn giá', dataIndex: 'unitPrice', width: 110, align: 'right', render: fmtMoney },
      { key: 'taxRate', title: 'Thuế %', dataIndex: 'taxRate', width: 75, align: 'right', render: (v) => `${v ?? 0}%` },
      { key: 'lineAmount', title: 'Tiền hàng', dataIndex: 'lineAmount', width: 120, align: 'right', render: fmtMoney },
      { key: 'taxAmount', title: 'Tiền thuế', dataIndex: 'taxAmount', width: 105, align: 'right', render: fmtMoney },
    ],
    [],
  );

  const buildDbhMenu = (row) => {
    const items = [];
    const isCreator = row.createdBy === user?.id;
    if (row.status === 'draft') {
      if (isCreator && can('SALES_ORDER', 'update')) {
        items.push({ key: 'edit', icon: <EditOutlined />, label: 'Sửa', onClick: () => openSo(row.id) });
      }
      if (isCreator && (can('SALES_ORDER', 'create') || can('SALES_ORDER', 'update'))) {
        items.push({ key: 'submit', icon: <SendOutlined />, label: 'Gửi duyệt', onClick: () => onDirect('submit', row) });
      }
      if (isCreator && can('SALES_ORDER', 'cancel')) {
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
    items.push({ key: 'history', icon: <HistoryOutlined />, label: 'Lịch sử', onClick: () => openSo(row.id) });
    return items;
  };

  const canIssues = can('SALES_ORDER', 'view') && can('INV_ISSUE', 'view');
  const canReturns = can('SALES_ORDER', 'view') && can('INV_RECEIPT', 'view');

  const processNodes = [
    { key: 'quote', label: 'Báo giá', Icon: ProfileOutlined, x: 115, y: 74, disabled: true, tooltip: 'Chưa thuộc phạm vi hiện tại (mở rộng sau)' },
    { key: 'dbh', label: 'Đơn đặt hàng', Icon: ShopOutlined, x: 115, y: 185, allowed: can('SALES_ORDER', 'view'), actionHint: 'Mở danh sách Đơn bán hàng' },
    { key: 'contract', label: 'Hợp đồng bán hàng', Icon: FileProtectOutlined, x: 115, y: 296, disabled: true, tooltip: 'Chưa thuộc phạm vi hiện tại (mở rộng sau)' },
    { key: 'issue', label: 'Xuất kho bán hàng', Icon: ExportOutlined, x: 350, y: 92, tick: 'up', allowed: canIssues, actionHint: 'Mở tab Xuất bán hàng' },
    { key: 'return', label: 'Trả lại hàng bán', Icon: RollbackOutlined, x: 560, y: 92, tick: 'up', allowed: canReturns, actionHint: 'Mở tab Hàng bán trả lại' },
    { key: 'delivery', label: 'Giao nhận & vận chuyển', Icon: CarOutlined, x: 760, y: 92, tick: 'up', allowed: can('INV_ISSUE', 'view'), actionHint: 'Mở theo dõi Giao nhận hàng theo chuyến' },
    { key: 'inv-out', label: 'Xuất hóa đơn', Icon: FileTextOutlined, x: 350, y: 278, tick: 'down', allowed: can('INVOICE', 'view'), actionHint: 'Mở phân hệ Hóa đơn bán ra' },
    { key: 'discount', label: 'Giảm giá hàng bán', Icon: PercentageOutlined, x: 560, y: 278, tick: 'down', disabled: true, tooltip: 'Ngoài phạm vi kế toán theo SRS' },
    { key: 'collect', label: 'Thu tiền theo hóa đơn', Icon: DollarOutlined, x: 760, y: 278, tick: 'down', disabled: true, tooltip: 'Ngoài phạm vi kế toán tiền theo SRS' },
  ];

  const processShortcuts = [
    { key: 'kh', label: 'Khách hàng', Icon: TeamOutlined, to: '/catalog/partners', allowed: can('CAT_PARTNER', 'view') },
    { key: 'items', label: 'Hàng hóa, thành phẩm', Icon: AppstoreOutlined, to: '/catalog/items', allowed: can('CAT_ITEM', 'view') },
    { key: 'lots', label: 'Lô hàng & FEFO', Icon: BarcodeOutlined, to: '/catalog/lots', allowed: can('CAT_LOT', 'view') },
    { key: 'aging', label: 'Tuổi tồn', Icon: HourglassOutlined, to: '/reports?tab=aging', allowed: can('REPORT', 'view') },
    { key: 'nxt', label: 'Báo cáo NXT', Icon: BarChartOutlined, to: '/reports?tab=nxt', allowed: can('REPORT', 'view') },
  ];

  const onSelectProcessNode = (node) => {
    if (node.key === 'dbh') setActiveTab('so');
    else if (node.key === 'issue') setActiveTab('sales-issues');
    else if (node.key === 'return') setActiveTab('sales-returns');
    else if (node.key === 'delivery') navigate('/warehouse/delivery');
    else if (node.key === 'inv-out') navigate('/invoices');
  };

  const tabItems = [
    {
      key: 'process',
      label: 'Quy trình',
      children: (
        <ProcessDiagram
          title="NGHIỆP VỤ BÁN HÀNG"
          nodes={processNodes}
          shortcuts={processShortcuts}
          axisStartX={225}
          leftBracket={{ x1: 185, x2: 225, topY: 74, bottomY: 296 }}
          onSelectNode={onSelectProcessNode}
        />
      ),
    },
    {
      key: 'so',
      label: 'Đơn bán hàng',
      children: (
        <DocumentListShell
          screenKey="DBH"
          title="Đơn bán hàng"
          queryKeyBase="sales-orders"
          fetchList={(params) => {
            const { partnerId, ...rest } = params;
            return salesOrderApi.list({ ...rest, customerId: partnerId });
          }}
          fetchDetail={(row) => salesOrderApi.get(row.id)}
          columns={dbhColumns}
          detailColumns={dbhDetailColumns}
          detailAmountKey="lineAmount"
          summaryAmountColKey="grandTotal"
          statusOptions={['draft', 'pending_l1', 'pending_l2', 'approved', 'cancelled'].map((v) => ({
            value: v,
            label: DOC_STATUS[v].label,
          }))}
          showWarehouseFilter={false}
          partnerFilterRole="customer"
          extraFilterDefs={[
            {
              key: 'deliveryStatus',
              label: 'Tình trạng ghi sổ xuất',
              options: Object.entries(DELIVERY_STATUS).map(([value, v]) => ({ value, label: v.label })),
            },
          ]}
          canCreate={can('SALES_ORDER', 'create')}
          createLabel="Thêm"
          onCreateDefault={() => openSo(null)}
          onOpenRow={(row) => openSo(row.id)}
          buildRowMenuItems={buildDbhMenu}
          reloadToken={reloadToken}
        />
      ),
    },
  ];

  // C2 & C4: Chỉ hiển thị tab Xuất bán khi user có ĐỒNG THỜI SALES_ORDER:view và INV_ISSUE:view
  if (can('SALES_ORDER', 'view') && can('INV_ISSUE', 'view')) {
    tabItems.push({
      key: 'sales-issues',
      label: 'Xuất bán',
      children: (
        <InventoryDocTab
          docType="XK"
          screenKey="SALES_XK"
          title="Chứng từ xuất bán hàng"
          fixedReason="sales"
          viewContext="sales"
        />
      ),
    });
  }

  // C2 & C4: Chỉ hiển thị tab Hàng bán trả lại khi user có ĐỒNG THỜI SALES_ORDER:view và INV_RECEIPT:view
  if (can('SALES_ORDER', 'view') && can('INV_RECEIPT', 'view')) {
    tabItems.push({
      key: 'sales-returns',
      label: 'Hàng bán trả lại',
      children: (
        <InventoryDocTab
          docType="NK"
          screenKey="SALES_RETURN_NK"
          title="Chứng từ hàng bán trả lại"
          fixedReason="sales_return"
          viewContext="sales"
        />
      ),
    });
  }

  return (
    <>
      <ScrollableModuleTabs activeKey={activeTab} onChange={setActiveTab} items={tabItems} />

      <SalesOrderModal orderId={openId} open={modalOpen} onClose={() => setModalOpen(false)} onChanged={triggerReload} />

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
import { Space } from 'antd';
