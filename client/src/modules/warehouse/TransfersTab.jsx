import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Card, Input, Modal, Radio, Space, Table, Tabs, Tag, Typography } from 'antd';
import {
  CheckOutlined,
  CloseOutlined,
  EditOutlined,
  HistoryOutlined,
  InboxOutlined,
  PaperClipOutlined,
  PrinterOutlined,
  ReloadOutlined,
  RollbackOutlined,
  SendOutlined,
  StopOutlined,
  ToolOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { DOC_CONFIG, DOC_STATUS, TRANSFER_STATUS, fmtMoney, inventoryApi, reportApi } from '../../api/inventory.js';
import { fmtQty } from '../../components/catalog.jsx';
import { useAuth } from '../../auth/AuthContext.jsx';
import { useCan } from '../../auth/usePermission.js';
import DocumentListShell from '../../components/DocumentListShell.jsx';
import ReferenceLinks from '../../components/ReferenceLinks.jsx';
import { useReferenceModal } from '../../components/ReferenceModalHost.jsx';
import InventoryDocModal, { canAddInventoryAttachment, canUnpostInventoryDoc, DocStatusTag, TransferStatusTag } from './InventoryDocModal.jsx';

/** MH18 – Chuyển kho (Phiếu chuyển kho, Hàng đang vận chuyển, Biên bản chênh lệch) theo khung chung GĐ6C. */
export default function TransfersTab() {
  const { message } = App.useApp();
  const { user } = useAuth();
  const { can } = useCan();
  const { openReference } = useReferenceModal();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const [modalState, setModalState] = useState({ open: false, docType: 'CK', docId: null, initialValues: null, initialTab: 'detail' });
  const [reloadToken, setReloadToken] = useState(0);
  const [reasonAction, setReasonAction] = useState({ open: false, action: null, doc: null, title: '', desc: '', text: '' });
  const [actionBusy, setActionBusy] = useState(false);

  const [resolveModal, setResolveModal] = useState({ open: false, disc: null, resolutionType: 'transfer_loss', note: '' });
  const [resolving, setResolving] = useState(false);

  useEffect(() => {
    const openParam = Number(searchParams.get('open'));
    if (openParam > 0) {
      setModalState({ open: true, docType: 'CK', docId: openParam, initialValues: null, initialTab: 'detail' });
      searchParams.delete('open');
      setSearchParams(searchParams, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const inTransitQ = useQuery({
    queryKey: ['in-transit', reloadToken],
    queryFn: () => inventoryApi.inTransit({}),
  });
  const pendingDiscQ = useQuery({
    queryKey: ['transfer-discrepancies-count', reloadToken],
    queryFn: () => inventoryApi.discrepancies({ status: 'pending' }),
  });

  const triggerReload = () => {
    setReloadToken((n) => n + 1);
    qc.invalidateQueries({ queryKey: ['inv-docs'] });
    qc.invalidateQueries({ queryKey: ['transfer-discrepancies'] });
    qc.invalidateQueries({ queryKey: ['in-transit'] });
  };

  const openDoc = (id, docType = 'CK', opts = {}) => {
    setModalState({
      open: true,
      docType,
      docId: id,
      initialValues: opts.initialValues ?? null,
      initialTab: opts.initialTab ?? 'detail',
    });
  };

  const onDirectAction = async (action, row) => {
    try {
      setActionBusy(true);
      if (action === 'submit') {
        await inventoryApi.submit(row.id, { version: row.version, comment: '' });
        message.success(`Đã gửi duyệt ${row.docNo}.`);
      } else if (action === 'approve') {
        await inventoryApi.approve(row.id, { version: row.version, comment: '' });
        message.success(`Đã duyệt cấp ${row.pendingLevel}${row.isFinalApproval ? ' và ghi sổ' : ''} ${row.docNo}.`);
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
      if (action === 'cancel') await inventoryApi.cancel(doc.id, { version: doc.version, comment: text.trim() });
      else if (action === 'reject') await inventoryApi.reject(doc.id, { version: doc.version, comment: text.trim() });
      else if (action === 'unpost') await inventoryApi.unpost(doc.id, { version: doc.version, comment: text.trim() });
      message.success('Đã thực hiện thành công.');
      setReasonAction({ open: false, action: null, doc: null, title: '', desc: '', text: '' });
      triggerReload();
    } catch (err) {
      message.error(err.message);
    } finally {
      setActionBusy(false);
    }
  };

  const onConfirmResolve = async () => {
    if (!resolveModal.note.trim()) {
      message.error('Bắt buộc nhập lý do xử lý chênh lệch.');
      return;
    }
    setResolving(true);
    try {
      const res = await inventoryApi.resolveDiscrepancy(resolveModal.disc.id, {
        resolutionType: resolveModal.resolutionType,
        note: resolveModal.note.trim(),
      });
      if (res.generatedDocument) {
        message.success(`Đã tạo phiếu xử lý ${res.generatedDocument.docNo} (biên bản chuyển sang Đang xử lý cho đến khi phiếu được duyệt ghi sổ).`);
      } else {
        message.success(`Đã đóng biên bản ${resolveModal.disc.docNo} (trả lại hàng thừa ngoài sổ).`);
      }
      setResolveModal({ open: false, disc: null, resolutionType: 'transfer_loss', note: '' });
      triggerReload();
      if (res.generatedDocument) {
        openDoc(res.generatedDocument.id, res.generatedDocument.docType);
      }
    } catch (err) {
      message.error(err.message);
    } finally {
      setResolving(false);
    }
  };

  // Cột danh sách Phiếu chuyển kho (CK)
  const ckColumns = useMemo(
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
        title: 'Số chứng từ',
        dataIndex: 'docNo',
        sortKey: 'docNo',
        width: 145,
        render: (v, r) => (
          <Typography.Link
            strong
            onClick={(e) => {
              e.stopPropagation();
              openDoc(r.id, 'CK');
            }}
          >
            {v}
          </Typography.Link>
        ),
      },
      {
        key: 'note',
        title: 'Diễn giải',
        dataIndex: 'note',
        ellipsis: true,
        width: 210,
        render: (v) => v || '—',
      },
      {
        key: 'totalAmount',
        title: 'Tổng tiền',
        dataIndex: 'totalAmount',
        sortKey: 'totalAmount',
        width: 125,
        align: 'right',
        render: fmtMoney,
      },
      {
        key: 'warehouses',
        title: 'Kho đi → Kho đến',
        exportKey: 'warehouseCode',
        width: 165,
        render: (_, r) => (r.destWarehouseCode ? `${r.warehouseCode} → ${r.destWarehouseCode}` : `${r.warehouseCode} (nội bộ)`),
      },
      {
        key: 'reason',
        title: 'Loại',
        dataIndex: 'reason',
        width: 155,
        render: (v) => DOC_CONFIG.CK.reasons[v] ?? v,
      },
      {
        key: 'status',
        title: 'Trạng thái',
        dataIndex: 'status',
        sortKey: 'status',
        width: 125,
        render: (s) => <DocStatusTag status={s} />,
      },
      {
        key: 'transferStatus',
        title: 'Vận chuyển',
        dataIndex: 'transferStatus',
        width: 135,
        render: (s) => <TransferStatusTag status={s} />,
      },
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

  const ckDetailColumns = useMemo(
    () => [
      { key: 'stt', title: 'STT', width: 52, align: 'center', render: (_, __, idx) => idx + 1 },
      { key: 'itemCode', title: 'Mã hàng', dataIndex: 'itemCode', width: 115 },
      { key: 'itemName', title: 'Tên hàng', dataIndex: 'itemName', ellipsis: true },
      {
        key: 'bins',
        title: 'Ô đi → Ô đến',
        width: 160,
        render: (_, r) => (r.destBinCode ? `${r.binCode} → ${r.destBinCode}` : r.binCode),
      },
      { key: 'lotNo', title: 'Lô', dataIndex: 'lotNo', width: 110, render: (v) => v || '—' },
      { key: 'unitCode', title: 'ĐVT', dataIndex: 'unitCode', width: 70, align: 'center' },
      { key: 'qty', title: 'SL xuất', dataIndex: 'qty', width: 90, align: 'right', render: fmtQty },
      {
        key: 'receivedQty',
        title: 'SL nhận',
        dataIndex: 'receivedQty',
        width: 90,
        align: 'right',
        render: (v) => (v !== null && v !== undefined ? fmtQty(v) : '—'),
      },
      { key: 'unitCost', title: 'Đơn giá', dataIndex: 'unitCost', width: 110, align: 'right', render: fmtMoney },
      { key: 'amount', title: 'Thành tiền', dataIndex: 'amount', width: 125, align: 'right', render: fmtMoney },
    ],
    [],
  );

  const buildCkRowMenu = (row) => {
    const items = [];
    const isCreator = row.createdBy === user?.id;
    const canPrint = can('REPORT', 'print') || can('INV_TRANSFER', 'print');
    if (row.status === 'draft') {
      if (isCreator && can('INV_TRANSFER', 'update')) {
        items.push({ key: 'edit', icon: <EditOutlined />, label: 'Sửa', onClick: () => openDoc(row.id, 'CK') });
      }
      if (isCreator && (can('INV_TRANSFER', 'create') || can('INV_TRANSFER', 'update'))) {
        items.push({ key: 'submit', icon: <SendOutlined />, label: 'Gửi duyệt', onClick: () => onDirectAction('submit', row) });
      }
      if (canAddInventoryAttachment(row, user?.id, can)) {
        items.push({ key: 'attach', icon: <PaperClipOutlined />, label: 'Đính kèm', onClick: () => openDoc(row.id, 'CK', { initialTab: 'attachments' }) });
      }
      items.push({ key: 'history', icon: <HistoryOutlined />, label: 'Lịch sử', onClick: () => openDoc(row.id, 'CK', { initialTab: 'history' }) });
      if (isCreator && can('INV_TRANSFER', 'cancel')) {
        items.push({ type: 'divider' });
        items.push({
          key: 'cancel',
          icon: <StopOutlined />,
          label: 'Hủy phiếu',
          danger: true,
          onClick: () =>
            setReasonAction({ open: true, action: 'cancel', doc: row, title: `Hủy ${row.docNo}`, desc: 'Nhập lý do hủy:', text: '' }),
        });
      }
    } else if (row.status === 'pending_l1' || row.status === 'pending_l2') {
      if (row.canApproveNow) {
        items.push({
          key: 'approve',
          icon: <CheckOutlined />,
          label: `Duyệt cấp ${row.pendingLevel}${row.isFinalApproval ? ' & ghi sổ' : ''}`,
          onClick: () => onDirectAction('approve', row),
        });
        items.push({
          key: 'reject',
          icon: <CloseOutlined />,
          label: 'Từ chối',
          danger: true,
          onClick: () =>
            setReasonAction({ open: true, action: 'reject', doc: row, title: `Từ chối ${row.docNo}`, desc: 'Nhập lý do từ chối:', text: '' }),
        });
      }
      items.push({ key: 'history', icon: <HistoryOutlined />, label: 'Lịch sử', onClick: () => openDoc(row.id, 'CK', { initialTab: 'history' }) });
    } else if (row.status === 'posted') {
      if (row.canReceiveNow) {
        items.push({ key: 'receive', icon: <InboxOutlined />, label: 'Nhận hàng tại kho đến', onClick: () => openDoc(row.id, 'CK') });
      }
      if (canPrint) {
        items.push({
          key: 'print-02',
          icon: <PrinterOutlined />,
          label: 'In phiếu xuất kho 02-VT',
          onClick: () => reportApi.printVoucher(row.id, '02-VT').catch((e) => message.error(e.message)),
        });
      }
      items.push({ key: 'history', icon: <HistoryOutlined />, label: 'Lịch sử', onClick: () => openDoc(row.id, 'CK', { initialTab: 'history' }) });
      if (canUnpostInventoryDoc(row, can)) {
        items.push({ type: 'divider' });
        items.push({
          key: 'unpost',
          icon: <RollbackOutlined />,
          label: 'Bỏ ghi sổ',
          danger: true,
          onClick: () =>
            setReasonAction({ open: true, action: 'unpost', doc: row, title: `Bỏ ghi sổ ${row.docNo}`, desc: 'Nhập lý do bỏ ghi sổ:', text: '' }),
        });
      }
    } else {
      items.push({ key: 'history', icon: <HistoryOutlined />, label: 'Lịch sử', onClick: () => openDoc(row.id, 'CK', { initialTab: 'history' }) });
    }
    return items;
  };

  // Cột danh sách Biên bản chênh lệch (BBCL) dùng cùng DocumentListShell
  const bbclColumns = useMemo(
    () => [
      {
        key: 'transferPostingDate',
        title: 'Ngày CK',
        dataIndex: 'transferPostingDate',
        sortKey: 'postingDate',
        width: 105,
        render: (v) => (v ? dayjs(v).format('DD/MM/YYYY') : ''),
      },
      {
        key: 'docNo',
        title: 'Số biên bản',
        dataIndex: 'docNo',
        sortKey: 'docNo',
        width: 175,
        render: (v, r) => (
          <Typography.Link
            strong
            onClick={(e) => {
              e.stopPropagation();
              openReference({ type: 'BBCL', id: r.id, canOpen: true });
            }}
          >
            {v}
          </Typography.Link>
        ),
      },
      {
        key: 'warehouses',
        title: 'Kho đi → Kho đến',
        exportKey: 'fromWarehouseCode',
        width: 145,
        render: (_, r) => `${r.fromWarehouseCode} → ${r.toWarehouseCode}`,
      },
      {
        key: 'item',
        title: 'Mặt hàng',
        exportKey: 'itemName',
        width: 210,
        ellipsis: true,
        render: (_, r) => `${r.itemCode} – ${r.itemName}`,
      },
      { key: 'diffBaseQty', title: 'Chênh lệch', dataIndex: 'diffBaseQty', sortKey: 'diffBaseQty', width: 105, align: 'right', render: (v) => <Tag color={v < 0 ? 'red' : 'blue'}>{v > 0 ? `+${fmtQty(v)}` : fmtQty(v)}</Tag> },
      {
        key: 'status',
        title: 'Trạng thái',
        dataIndex: 'status',
        sortKey: 'status',
        width: 120,
        render: (s) => (
          <Tag color={s === 'resolved' ? 'green' : s === 'in_progress' ? 'processing' : 'gold'}>
            {s === 'resolved' ? 'Đã xử lý' : s === 'in_progress' ? 'Đang xử lý' : 'Chờ xử lý'}
          </Tag>
        ),
      },
      {
        key: 'references',
        title: 'Tham chiếu',
        exportKey: 'referencesText',
        width: 195,
        render: (_, r) => <ReferenceLinks references={r.references} maxVisible={2} />,
      },
    ],
    [openReference],
  );

  const bbclDetailColumns = useMemo(
    () => [
      { key: 'itemCode', title: 'Mã hàng', dataIndex: 'itemCode', width: 115 },
      { key: 'itemName', title: 'Tên hàng', dataIndex: 'itemName' },
      { key: 'lotNo', title: 'Lô', dataIndex: 'lotNo', width: 110, render: (v) => v || '—' },
      { key: 'fromBinCode', title: 'Ô đi', dataIndex: 'fromBinCode', width: 100 },
      { key: 'toBinCode', title: 'Ô đến', dataIndex: 'toBinCode', width: 100, render: (v) => v || '—' },
      { key: 'baseUnitCode', title: 'ĐVT', dataIndex: 'baseUnitCode', width: 70, align: 'center' },
      { key: 'shippedBaseQty', title: 'SL xuất đi', dataIndex: 'shippedBaseQty', width: 95, align: 'right', render: fmtQty },
      { key: 'receivedBaseQty', title: 'SL thực nhận', dataIndex: 'receivedBaseQty', width: 100, align: 'right', render: fmtQty },
      { key: 'diffBaseQty', title: 'Chênh lệch', dataIndex: 'diffBaseQty', width: 95, align: 'right', render: fmtQty },
      { key: 'unitCost', title: 'Đơn giá', dataIndex: 'unitCost', width: 110, align: 'right', render: fmtMoney },
    ],
    [],
  );

  const buildBbclRowMenu = (row) => {
    const items = [];
    if (row.status === 'pending') {
      items.push({
        key: 'resolve',
        icon: <ToolOutlined />,
        label: 'Xử lý chênh lệch',
        onClick: () =>
          setResolveModal({
            open: true,
            disc: row,
            resolutionType: row.diffBaseQty < 0 ? 'transfer_loss' : 'supplement_transfer',
            note: '',
          }),
      });
    }
    items.push({
      key: 'open-ck',
      label: `Mở phiếu CK gốc (${row.transferDocNo})`,
      onClick: () => openDoc(row.documentId, 'CK'),
    });
    if (row.resolutionDocId) {
      items.push({
        key: 'open-res',
        label: `Mở phiếu xử lý (${row.resolutionDocNo})`,
        onClick: () => openDoc(row.resolutionDocId, row.resolutionDocType),
      });
    }
    return items;
  };

  const pendingDiscCount = (pendingDiscQ.data ?? []).length;
  const inTransitCount = inTransitQ.data?.items?.length ?? 0;

  return (
    <Card title="Chuyển kho">
      <Tabs
        defaultActiveKey={searchParams.get('tab') === 'in-transit' ? 'in-transit' : 'docs'}
        items={[
          {
            key: 'docs',
            label: 'Phiếu chuyển kho',
            children: (
              <DocumentListShell
                screenKey="CK"
                title="Phiếu chuyển kho"
                queryKeyBase="inv-docs"
                fetchList={(params) => inventoryApi.list({ ...params, type: 'CK' })}
                fetchDetail={(row) => inventoryApi.get(row.id)}
                columns={ckColumns}
                detailColumns={ckDetailColumns}
                detailAmountKey="amount"
                summaryAmountColKey="totalAmount"
                statusOptions={['draft', 'pending_l1', 'pending_l2', 'posted', 'cancelled'].map((v) => ({
                  value: v,
                  label: DOC_STATUS[v].label,
                }))}
                showWarehouseFilter
                extraFilterDefs={[
                  {
                    key: 'reason',
                    label: 'Loại chuyển',
                    options: Object.entries(DOC_CONFIG.CK.reasons).map(([value, label]) => ({ value, label })),
                  },
                  {
                    key: 'transferStatus',
                    label: 'Vận chuyển',
                    options: Object.entries(TRANSFER_STATUS).map(([value, v]) => ({ value, label: v.label })),
                  },
                ]}
                extraExportFilters={{ type: 'CK' }}
                canCreate={can('INV_TRANSFER', 'create')}
                createLabel="Thêm"
                onCreateDefault={() => openDoc(null, 'CK', { initialValues: { reason: 'transfer' } })}
                createMenuItems={[
                  { key: 'transfer', label: 'Chuyển giữa hai kho', onClick: () => openDoc(null, 'CK', { initialValues: { reason: 'transfer' } }) },
                  { key: 'relocate', label: 'Chuyển vị trí trong kho', onClick: () => openDoc(null, 'CK', { initialValues: { reason: 'relocate' } }) },
                ]}
                onOpenRow={(row) => openDoc(row.id, 'CK')}
                buildRowMenuItems={buildCkRowMenu}
                batchPrintEnabled
                batchPrintForm="02-VT"
                canBatchPrint={can('REPORT', 'print') || can('INV_TRANSFER', 'print')}
                reloadToken={reloadToken}
              />
            ),
          },
          {
            key: 'in-transit',
            label: `Hàng đang vận chuyển (${inTransitCount})`,
            children: (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12 }}>
                  <Space size="large">
                    <span>
                      Tổng SL đang vận chuyển: <b>{fmtQty(inTransitQ.data?.totalQty ?? 0)}</b>
                    </span>
                    <span>
                      Giá trị tạm: <b>{fmtMoney(inTransitQ.data?.totalValue ?? 0)} đ</b>
                    </span>
                  </Space>
                  <Button size="small" icon={<ReloadOutlined />} onClick={() => inTransitQ.refetch()}>
                    Làm mới
                  </Button>
                </div>
                <Table
                  rowKey="lineId"
                  size="small"
                  loading={inTransitQ.isLoading}
                  dataSource={inTransitQ.data?.items ?? []}
                  pagination={{ pageSize: 20 }}
                  columns={[
                    {
                      title: 'Phiếu CK',
                      dataIndex: 'docNo',
                      width: 140,
                      render: (v, r) => (
                        <Button type="link" style={{ padding: 0 }} onClick={() => openDoc(r.documentId, 'CK')}>
                          {v}
                        </Button>
                      ),
                    },
                    { title: 'Ngày xuất', dataIndex: 'postingDate', width: 100, render: (v) => dayjs(v).format('DD/MM/YYYY') },
                    { title: 'Kho đi → Kho đến', render: (_, r) => `${r.fromWarehouseCode} → ${r.toWarehouseCode}` },
                    { title: 'Mặt hàng', render: (_, r) => `${r.itemCode} – ${r.itemName}` },
                    { title: 'Lô', dataIndex: 'lotNo', width: 110, render: (v) => v ?? '—' },
                    { title: 'Xuất đi', dataIndex: 'shippedQty', width: 90, align: 'right', render: fmtQty },
                    { title: 'Đã nhận', dataIndex: 'receivedQty', width: 90, align: 'right', render: fmtQty },
                    {
                      title: 'Đang vận chuyển',
                      dataIndex: 'inTransitQty',
                      width: 125,
                      align: 'right',
                      render: (v, r) => (
                        <Tag color="orange">
                          {fmtQty(v)} {r.baseUnitCode}
                        </Tag>
                      ),
                    },
                    { title: 'Giá trị', dataIndex: 'value', width: 120, align: 'right', render: fmtMoney },
                  ]}
                />
              </>
            ),
          },
          {
            key: 'discrepancies',
            label: `Biên bản chênh lệch (${pendingDiscCount} chờ xử lý)`,
            children: (
              <DocumentListShell
                screenKey="BBCL"
                title="Biên bản chênh lệch chuyển kho"
                queryKeyBase="transfer-discrepancies"
                fetchList={(params) => inventoryApi.discrepanciesPaged(params)}
                fetchDetail={(row) => inventoryApi.getDiscrepancy(row.id)}
                extractDetailLines={(detail) => (detail ? [detail] : [])}
                detailAmountKey={null}
                columns={bbclColumns}
                detailColumns={bbclDetailColumns}
                statusOptions={[
                  { value: 'pending', label: 'Chờ xử lý' },
                  { value: 'in_progress', label: 'Đang xử lý' },
                  { value: 'resolved', label: 'Đã xử lý' },
                ]}
                showWarehouseFilter
                canCreate={false}
                onOpenRow={(row) => openReference({ type: 'BBCL', id: row.id, canOpen: true })}
                buildRowMenuItems={buildBbclRowMenu}
                reloadToken={reloadToken}
              />
            ),
          },
        ]}
      />

      <InventoryDocModal
        docType={modalState.docType}
        docId={modalState.docId}
        initialValues={modalState.initialValues}
        initialTab={modalState.initialTab}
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

      <Modal
        open={resolveModal.open}
        title={`Xử lý biên bản chênh lệch ${resolveModal.disc?.docNo ?? ''}`}
        okText="Tạo phiếu xử lý"
        okButtonProps={{ loading: resolving }}
        cancelText="Đóng"
        onCancel={() => setResolveModal({ open: false, disc: null, resolutionType: 'transfer_loss', note: '' })}
        onOk={onConfirmResolve}
      >
        {resolveModal.disc && (
          <Space direction="vertical" style={{ width: '100%' }} size={12}>
            <Typography.Text>
              Mặt hàng: <b>{resolveModal.disc.itemCode} – {resolveModal.disc.itemName}</b> · Chênh lệch:{' '}
              <b>{fmtQty(resolveModal.disc.diffBaseQty)} {resolveModal.disc.baseUnitCode}</b>
            </Typography.Text>
            <div>
              <Typography.Text strong>Phương án xử lý:</Typography.Text>
              <div style={{ marginTop: 6 }}>
                <Radio.Group title="Chọn phương án xử lý"
                  value={resolveModal.resolutionType}
                  onChange={(e) => setResolveModal((p) => ({ ...p, resolutionType: e.target.value }))}
                >
                  <Space direction="vertical">
                    {resolveModal.disc.diffBaseQty < 0 ? (
                      <>
                        <Radio title="Chọn phương án xử lý" value="transfer_loss">Xuất hao hụt chuyển kho (sinh phiếu XK tại kho đi {resolveModal.disc.fromWarehouseCode})</Radio>
                        <Radio title="Chọn phương án xử lý" value="return_transfer">Trả về kho đi (sinh phiếu CK ngược trả hàng đang vận chuyển về {resolveModal.disc.fromWarehouseCode})</Radio>
                      </>
                    ) : (
                      <>
                        <Radio title="Chọn phương án xử lý" value="supplement_transfer">
                          Xác nhận kho đi xuất thiếu sổ (sinh phiếu CK bổ sung từ {resolveModal.disc.fromWarehouseCode} → {resolveModal.disc.toWarehouseCode})
                        </Radio>
                        <Radio title="Chọn phương án xử lý" value="return_surplus_physical">
                          Trả lại hàng thừa cho kho đi ngoài sổ (hàng chưa từng vào sổ kho đến, đóng biên bản kèm lý do)
                        </Radio>
                      </>
                    )}
                  </Space>
                </Radio.Group>
              </div>
            </div>
            <div>
              <Typography.Text strong>Lý do / Ghi chú xử lý *:</Typography.Text>
              <Input.TextArea
                rows={3}
                style={{ marginTop: 4 }}
                value={resolveModal.note}
                onChange={(e) => setResolveModal((p) => ({ ...p, note: e.target.value }))}
                placeholder="Nhập nguyên nhân và ghi chú xử lý..."
              />
            </div>
          </Space>
        )}
      </Modal>
    </Card>
  );
}
