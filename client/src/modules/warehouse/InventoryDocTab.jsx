import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { App, Card, Input, Modal, Tag, Typography } from 'antd';
import {
  CheckOutlined,
  CloseOutlined,
  EditOutlined,
  HistoryOutlined,
  PaperClipOutlined,
  PrinterOutlined,
  QrcodeOutlined,
  RollbackOutlined,
  SendOutlined,
  StopOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { catalogApi } from '../../api/catalog.js';
import {
  DOC_CONFIG,
  DOC_STATUS,
  SYSTEM_ONLY_REASONS,
  fmtMoney,
  inventoryApi,
  reportApi,
} from '../../api/inventory.js';
import { fmtQty } from '../../components/catalog.jsx';
import { useAuth } from '../../auth/AuthContext.jsx';
import { useCan } from '../../auth/usePermission.js';
import DocumentListShell from '../../components/DocumentListShell.jsx';
import ReferenceLinks from '../../components/ReferenceLinks.jsx';
import InventoryDocModal, { canAddInventoryAttachment, canUnpostInventoryDoc, DocStatusTag } from './InventoryDocModal.jsx';

/**
 * Danh sách chứng từ kho dùng chung khung DocumentListShell (GĐ6C Phần A & C):
 * - Phục vụ NK, XK, LR, DK tại phân hệ Kho & Số dư đầu kỳ
 * - Đồng thời phục vụ góc nhìn Nhập mua / Trả lại hàng mua (Mua hàng) và Xuất bán / Hàng bán trả lại (Bán hàng)
 */
export default function InventoryDocTab({
  docType,
  screenKey = null,
  title = null,
  fixedReason = null,
  viewContext = null, // 'purchasing' | 'sales' | null
  headerAlert = null,
  extraActions = null,
  hideCard = false,
}) {
  const { message } = App.useApp();
  const { user } = useAuth();
  const { can } = useCan();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const cfg = DOC_CONFIG[docType];
  const effectiveScreenKey = screenKey || docType;
  const effectiveTitle = title || cfg.title;

  const [modalState, setModalState] = useState({ open: false, docId: null, initialValues: null, initialTab: 'detail' });
  const [reloadToken, setReloadToken] = useState(0);
  const [reasonAction, setReasonAction] = useState({ open: false, action: null, doc: null, title: '', desc: '', text: '' });
  const [actionBusy, setActionBusy] = useState(false);

  // Mở trực tiếp chứng từ từ trang Chờ duyệt / quy trình (?open=<id>)
  useEffect(() => {
    if (viewContext) return;
    const openId = Number(searchParams.get('open'));
    if (openId > 0) {
      setModalState({ open: true, docId: openId, initialValues: null, initialTab: 'detail' });
      searchParams.delete('open');
      setSearchParams(searchParams, { replace: true });
    }
  }, [searchParams, setSearchParams, viewContext]);

  const triggerReload = () => {
    setReloadToken((n) => n + 1);
    qc.invalidateQueries({ queryKey: ['inv-docs'] });
    qc.invalidateQueries({ queryKey: ['doc-references'] });
  };

  const openModal = (docId, { initialValues = null, initialTab = 'detail' } = {}) => {
    setModalState({ open: true, docId, initialValues, initialTab });
  };

  const onDirectAction = async (action, row) => {
    try {
      setActionBusy(true);
      if (action === 'submit') {
        await inventoryApi.submit(row.id, { version: row.version, comment: '' });
        message.success(`Đã gửi duyệt ${row.docNo}.`);
      } else if (action === 'approve') {
        await inventoryApi.approve(row.id, { version: row.version, comment: '' });
        message.success(row.pendingLevel === 2 ? `Đã duyệt cấp 2 & ghi sổ ${row.docNo}.` : `Đã duyệt cấp 1 ${row.docNo}.`);
      }
      triggerReload();
    } catch (err) {
      message.error(err.message);
    } finally {
      setActionBusy(false);
    }
  };

  const onConfirmReasonAction = async () => {
    if (!reasonAction.text.trim()) {
      message.error('Bắt buộc nhập lý do.');
      return;
    }
    const { action, doc, text } = reasonAction;
    try {
      setActionBusy(true);
      if (action === 'cancel') {
        await inventoryApi.cancel(doc.id, { version: doc.version, comment: text.trim() });
        message.success(`Đã hủy ${doc.docNo}.`);
      } else if (action === 'reject') {
        await inventoryApi.reject(doc.id, { version: doc.version, comment: text.trim() });
        message.success(`Đã từ chối ${doc.docNo}.`);
      } else if (action === 'unpost') {
        await inventoryApi.unpost(doc.id, { version: doc.version, comment: text.trim() });
        message.success(`Đã bỏ ghi sổ ${doc.docNo}.`);
      }
      setReasonAction({ open: false, action: null, doc: null, title: '', desc: '', text: '' });
      triggerReload();
    } catch (err) {
      message.error(err.message);
    } finally {
      setActionBusy(false);
    }
  };

  const onPrintLotLabels = async (row) => {
    try {
      const full = await inventoryApi.get(row.id);
      const lotIds = [...new Set((full.lines ?? []).map((l) => l.lotId).filter(Boolean))];
      if (!lotIds.length) {
        message.warning('Phiếu này không có mặt hàng quản lý theo lô.');
        return;
      }
      await catalogApi.printLabels({ type: 'lot', ids: lotIds });
    } catch (err) {
      message.error(err.message);
    }
  };

  const isPurchasingView = viewContext === 'purchasing';
  const isSalesView = viewContext === 'sales';

  // Cột bảng trên (Master) theo loại phiếu & góc nhìn
  const columns = useMemo(() => {
    const partnerColTitle = isPurchasingView
      ? 'Nhà cung cấp'
      : isSalesView
        ? 'Khách hàng'
        : docType === 'XK'
          ? 'Người nhận / Khách hàng'
          : 'Người giao / Đối tác';

    const baseCols = [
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
        title: 'Số chứng từ',
        dataIndex: 'docNo',
        sortKey: 'docNo',
        width: 145,
        render: (v, r) => (
          <Typography.Link
            strong
            onClick={(e) => {
              e.stopPropagation();
              openModal(r.id);
            }}
          >
            {v}
          </Typography.Link>
        ),
      },
    ];

    if (isPurchasingView || isSalesView) {
      baseCols.push({
        key: 'linkedInvoiceNos',
        title: 'Số hóa đơn',
        dataIndex: 'linkedInvoiceNos',
        width: 140,
        render: (arr) => (arr?.length ? arr.join(', ') : <Typography.Text type="secondary">—</Typography.Text>),
      });
    }

    if (isPurchasingView || isSalesView) {
      baseCols.push({
        key: 'partnerName',
        title: partnerColTitle,
        dataIndex: 'partnerName',
        width: 200,
        ellipsis: true,
        render: (v, r) => (r.partnerCode ? `${r.partnerCode} – ${v}` : v || '—'),
      });
    } else {
      baseCols.push({
        key: 'note',
        title: 'Diễn giải',
        dataIndex: 'note',
        ellipsis: true,
        width: 220,
        render: (v) => v || '—',
      });
    }

    baseCols.push({
      key: 'totalAmount',
      title: 'Tổng tiền',
      dataIndex: 'totalAmount',
      sortKey: 'totalAmount',
      width: 130,
      align: 'right',
      render: (v) => fmtMoney(v),
    });

    if (isPurchasingView && docType === 'NK') {
      baseCols.push({
        key: 'warehouseValue',
        title: 'Giá trị nhập kho',
        dataIndex: 'totalAmount',
        exportKey: 'totalAmount',
        width: 130,
        align: 'right',
        render: (v) => fmtMoney(v),
      });
    }

    if (!isPurchasingView && !isSalesView && (docType === 'NK' || docType === 'XK')) {
      baseCols.push({
        key: 'partnerDisplay',
        title: partnerColTitle,
        exportKey: 'partnerDisplay',
        width: 180,
        ellipsis: true,
        render: (_, r) => r.contactName || r.partnerName || r.contactPartnerName || '—',
      });
    }

    if (isPurchasingView || isSalesView) {
      baseCols.push({
        key: 'note',
        title: 'Diễn giải',
        dataIndex: 'note',
        ellipsis: true,
        width: 200,
        defaultHidden: false,
        render: (v) => v || '—',
      });
    }

    baseCols.push({
      key: 'warehouseCode',
      title: 'Kho',
      dataIndex: 'warehouseCode',
      width: 135,
      render: (v, r) => `${v}${r.warehouseName ? ` – ${r.warehouseName}` : ''}`,
    });

    if (!fixedReason && Object.keys(cfg.reasons).length > 1) {
      baseCols.push({
        key: 'reason',
        title: 'Loại',
        dataIndex: 'reason',
        width: 150,
        render: (v) => cfg.reasons[v] ?? v,
      });
    }

    baseCols.push(
      {
        key: 'status',
        title: 'Trạng thái',
        dataIndex: 'status',
        sortKey: 'status',
        width: 130,
        render: (s) => <DocStatusTag status={s} />,
      },
      {
        key: 'references',
        title: 'Tham chiếu',
        exportKey: 'referencesText',
        width: 175,
        render: (_, r) => <ReferenceLinks references={r.references} maxVisible={2} />,
      },
      {
        key: 'createdByName',
        title: 'Người lập',
        dataIndex: 'createdByName',
        width: 130,
        defaultHidden: true,
      },
    );

    return baseCols;
  }, [docType, cfg, fixedReason, isPurchasingView, isSalesView]);

  // Cột bảng dưới ("Chi tiết")
  const detailColumns = useMemo(() => {
    const cols = [
      { key: 'stt', title: 'STT', width: 52, align: 'center', render: (_, __, idx) => idx + 1 },
      { key: 'itemCode', title: 'Mã hàng', dataIndex: 'itemCode', width: 115 },
      { key: 'itemName', title: 'Tên hàng', dataIndex: 'itemName', ellipsis: true },
    ];
    if (docType === 'LR') {
      cols.push({
        key: 'lineRole',
        title: 'Vai trò',
        dataIndex: 'lineRole',
        width: 115,
        render: (v) => <Tag color={v === 'finished' ? 'green' : 'blue'}>{v === 'finished' ? 'Thành phẩm bộ' : 'Thành phần'}</Tag>,
      });
    }
    cols.push(
      { key: 'binCode', title: 'Ô / Vị trí', dataIndex: 'binCode', width: 110 },
      { key: 'lotNo', title: 'Lô', dataIndex: 'lotNo', width: 115, render: (v) => v || '—' },
    );
    // A7: Phiếu xuất kho hiển thị thêm HSD trên bảng chi tiết
    if (docType === 'XK') {
      cols.push({
        key: 'expDate',
        title: 'Hạn dùng (HSD)',
        dataIndex: 'expDate',
        width: 110,
        render: (v) => (v ? dayjs(v).format('DD/MM/YYYY') : '—'),
      });
    }
    cols.push(
      { key: 'unitCode', title: 'ĐVT', dataIndex: 'unitCode', width: 75, align: 'center' },
      { key: 'qty', title: 'Số lượng', dataIndex: 'qty', width: 95, align: 'right', render: fmtQty },
      { key: 'unitCost', title: 'Đơn giá', dataIndex: 'unitCost', width: 115, align: 'right', render: fmtMoney },
      { key: 'amount', title: 'Thành tiền', dataIndex: 'amount', width: 130, align: 'right', render: fmtMoney },
    );
    return cols;
  }, [docType]);

  // Menu xổ xuống trên cột "Chức năng" (Xem | ⌄) lọc theo trạng thái & quyền (A6)
  const buildRowMenuItems = (row) => {
    const items = [];
    const isCreator = row.createdBy === user?.id;
    const isDraft = row.status === 'draft';
    const isPending = row.status === 'pending_l1' || row.status === 'pending_l2';
    const isPosted = row.status === 'posted';
    const canPrint = can('REPORT', 'print') || can(cfg.fn, 'print');

    if (isDraft) {
      if (isCreator && can(cfg.fn, 'update')) {
        items.push({ key: 'edit', icon: <EditOutlined />, label: 'Sửa', onClick: () => openModal(row.id) });
      }
      if (isCreator && (can(cfg.fn, 'create') || can(cfg.fn, 'update'))) {
        items.push({
          key: 'submit',
          icon: <SendOutlined />,
          label: 'Gửi duyệt',
          onClick: () => onDirectAction('submit', row),
        });
      }
      if (canAddInventoryAttachment(row, user?.id, can)) {
        items.push({ key: 'attach', icon: <PaperClipOutlined />, label: 'Đính kèm', onClick: () => openModal(row.id, { initialTab: 'attachments' }) });
      }
      items.push({
        key: 'history',
        icon: <HistoryOutlined />,
        label: 'Lịch sử',
        onClick: () => openModal(row.id, { initialTab: 'history' }),
      });
      if (isCreator && can(cfg.fn, 'cancel')) {
        items.push({ type: 'divider' });
        items.push({
          key: 'cancel',
          icon: <StopOutlined />,
          label: 'Hủy phiếu',
          danger: true,
          onClick: () =>
            setReasonAction({
              open: true,
              action: 'cancel',
              doc: row,
              title: `Hủy phiếu ${row.docNo}`,
              desc: 'Phiếu sẽ chuyển sang trạng thái Hủy và giữ nguyên lịch sử (không xóa cứng). Bắt buộc nhập lý do:',
              text: '',
            }),
        });
      }
    } else if (isPending) {
      if (row.canApproveNow) {
        items.push({
          key: 'approve',
          icon: <CheckOutlined />,
          label: row.pendingLevel === 2 ? 'Duyệt cấp 2 & Ghi sổ' : 'Duyệt cấp 1',
          onClick: () => onDirectAction('approve', row),
        });
        items.push({
          key: 'reject',
          icon: <CloseOutlined />,
          label: 'Từ chối',
          danger: true,
          onClick: () =>
            setReasonAction({
              open: true,
              action: 'reject',
              doc: row,
              title: `Từ chối duyệt ${row.docNo}`,
              desc: 'Phiếu sẽ trả về Nháp để người lập chỉnh sửa. Bắt buộc nhập lý do từ chối:',
              text: '',
            }),
        });
      }
      items.push({
        key: 'history',
        icon: <HistoryOutlined />,
        label: 'Lịch sử',
        onClick: () => openModal(row.id, { initialTab: 'history' }),
      });
    } else if (isPosted) {
      if (canPrint && ['NK', 'DK', 'LR'].includes(docType)) {
        items.push({
          key: 'print-01',
          icon: <PrinterOutlined />,
          label: 'In phiếu nhập kho 01-VT',
          onClick: () => reportApi.printVoucher(row.id, '01-VT').catch((e) => message.error(e.message)),
        });
      }
      if (canPrint && ['XK', 'CK', 'LR'].includes(docType)) {
        items.push({
          key: 'print-02',
          icon: <PrinterOutlined />,
          label: 'In phiếu xuất kho 02-VT',
          onClick: () => reportApi.printVoucher(row.id, '02-VT').catch((e) => message.error(e.message)),
        });
      }
      if (docType !== 'XK' && can('CAT_QR', 'print')) {
        items.push({
          key: 'print-qr',
          icon: <QrcodeOutlined />,
          label: 'In nhãn QR lô',
          onClick: () => onPrintLotLabels(row),
        });
      }
      items.push({
        key: 'history',
        icon: <HistoryOutlined />,
        label: 'Lịch sử',
        onClick: () => openModal(row.id, { initialTab: 'history' }),
      });
      if (canUnpostInventoryDoc(row, can)) {
        items.push({ type: 'divider' });
        items.push({
          key: 'unpost',
          icon: <RollbackOutlined />,
          label: 'Bỏ ghi sổ',
          danger: true,
          onClick: () =>
            setReasonAction({
              open: true,
              action: 'unpost',
              doc: row,
              title: `Bỏ ghi sổ ${row.docNo}`,
              desc: 'Bỏ ghi sổ sẽ hoàn tác phát sinh tồn kho và đưa phiếu về Nháp (chỉ khi kỳ chưa khóa). Bắt buộc nhập lý do:',
              text: '',
            }),
        });
      }
    } else {
      items.push({
        key: 'history',
        icon: <HistoryOutlined />,
        label: 'Lịch sử',
        onClick: () => openModal(row.id, { initialTab: 'history' }),
      });
    }
    return items;
  };

  // Menu xổ xuống nút "Thêm | ⌄" chọn lý do (A1)
  const createMenuItems = useMemo(() => {
    if (fixedReason) return [];
    const entries = Object.entries(cfg.reasons).filter(([r]) => !SYSTEM_ONLY_REASONS.has(r));
    if (entries.length <= 1) return [];
    return entries.map(([reasonKey, label]) => ({
      key: reasonKey,
      label,
      onClick: () => openModal(null, { initialValues: { reason: reasonKey } }),
    }));
  }, [cfg, fixedReason]);

  const extraFilterDefs = useMemo(() => {
    if (fixedReason || Object.keys(cfg.reasons).length <= 1) return [];
    return [
      {
        key: 'reason',
        label: 'Loại / Lý do',
        options: Object.entries(cfg.reasons).map(([value, label]) => ({ value, label })),
      },
    ];
  }, [cfg, fixedReason]);

  const partnerFilterRole = useMemo(() => {
    if (isPurchasingView || fixedReason === 'purchase' || fixedReason === 'supplier_return') return 'supplier';
    if (isSalesView || fixedReason === 'sales' || fixedReason === 'sales_return') return 'customer';
    if (docType === 'NK' || docType === 'XK') return 'all';
    return null;
  }, [docType, fixedReason, isPurchasingView, isSalesView]);

  const statusOptions = useMemo(
    () => ['draft', 'pending_l1', 'pending_l2', 'posted', 'cancelled'].map((v) => ({ value: v, label: DOC_STATUS[v].label })),
    [],
  );

  const shell = (
    <>
      {headerAlert}
      <DocumentListShell
        screenKey={effectiveScreenKey}
        title={effectiveTitle}
        queryKeyBase="inv-docs"
        fetchList={(params) =>
          inventoryApi.list({
            ...params,
            type: docType,
            reason: fixedReason || params.reason,
            viewContext: viewContext || undefined,
          })
        }
        fetchDetail={(row) => inventoryApi.get(row.id)}
        columns={columns}
        detailColumns={detailColumns}
        detailAmountKey="amount"
        summaryAmountColKey="totalAmount"
        statusOptions={statusOptions}
        showWarehouseFilter
        partnerFilterRole={partnerFilterRole}
        extraFilterDefs={extraFilterDefs}
        extraExportFilters={{
          type: docType,
          ...(fixedReason ? { reason: fixedReason } : {}),
          ...(viewContext ? { viewContext } : {}),
        }}
        canCreate={can(cfg.fn, 'create')}
        createLabel="Thêm"
        onCreateDefault={() => openModal(null, { initialValues: fixedReason ? { reason: fixedReason } : null })}
        createMenuItems={createMenuItems}
        onOpenRow={(row) => openModal(row.id)}
        buildRowMenuItems={buildRowMenuItems}
        batchPrintEnabled={['NK', 'XK', 'CK', 'LR', 'DK'].includes(docType)}
        batchPrintForm={docType === 'NK' || docType === 'DK' ? '01-VT' : docType === 'XK' || docType === 'CK' ? '02-VT' : undefined}
        canBatchPrint={can('REPORT', 'print') || can(cfg.fn, 'print')}
        extraToolbarButtons={extraActions}
        reloadToken={reloadToken}
      />

      <InventoryDocModal
        docType={docType}
        docId={modalState.docId}
        initialValues={modalState.initialValues}
        initialTab={modalState.initialTab}
        viewMode={viewContext || 'warehouse'}
        open={modalState.open}
        onClose={() => setModalState((s) => ({ ...s, open: false }))}
        onChanged={triggerReload}
      />

      <Modal
        open={reasonAction.open}
        title={reasonAction.title}
        okText="Xác nhận"
        okButtonProps={{ danger: true, loading: actionBusy }}
        cancelText="Đóng"
        onCancel={() => setReasonAction({ open: false, action: null, doc: null, title: '', desc: '', text: '' })}
        onOk={onConfirmReasonAction}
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

  if (hideCard) return shell;
  return <Card title={effectiveTitle}>{shell}</Card>;
}
