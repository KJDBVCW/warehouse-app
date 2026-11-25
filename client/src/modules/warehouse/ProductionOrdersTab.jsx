import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { App, Card, Input, Modal, Tag, Typography } from 'antd';
import { CheckOutlined, CloseOutlined, EditOutlined, HistoryOutlined, LockOutlined, SendOutlined, StopOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { DOC_STATUS, productionApi } from '../../api/inventory.js';
import { fmtQty } from '../../components/catalog.jsx';
import { useAuth } from '../../auth/AuthContext.jsx';
import { useCan } from '../../auth/usePermission.js';
import DocumentListShell from '../../components/DocumentListShell.jsx';
import ReferenceLinks from '../../components/ReferenceLinks.jsx';
import { DocStatusTag } from './InventoryDocModal.jsx';
import ProductionOrderModal from './ProductionOrderModal.jsx';

/** MH21 – Lệnh sản xuất (LSX) theo khung danh sách chung GĐ6C. */
export default function ProductionOrdersTab() {
  const { message } = App.useApp();
  const { user } = useAuth();
  const { can } = useCan();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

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
    qc.invalidateQueries({ queryKey: ['production-orders'] });
  };

  const openOrder = (id) => {
    setOpenId(id);
    setModalOpen(true);
  };

  const onDirect = async (action, row) => {
    try {
      setBusy(true);
      if (action === 'submit') await productionApi.submit(row.id, { version: row.version, comment: '' });
      else if (action === 'approve') await productionApi.approve(row.id, { version: row.version, comment: '' });
      else if (action === 'close') await productionApi.close(row.id, { version: row.version, comment: '' });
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
      if (action === 'cancel') await productionApi.cancel(row.id, { version: row.version, comment: text.trim() });
      else if (action === 'reject') await productionApi.reject(row.id, { version: row.version, comment: text.trim() });
      message.success('Đã thực hiện thành công.');
      setReasonAction({ open: false, action: null, row: null, title: '', desc: '', text: '' });
      triggerReload();
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const columns = useMemo(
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
        title: 'Số lệnh SX',
        dataIndex: 'docNo',
        sortKey: 'docNo',
        width: 145,
        render: (v, r) => (
          <Typography.Link
            strong
            onClick={(e) => {
              e.stopPropagation();
              openOrder(r.id);
            }}
          >
            {v}
          </Typography.Link>
        ),
      },
      {
        key: 'itemName',
        title: 'Thành phẩm',
        exportKey: 'itemName',
        width: 220,
        ellipsis: true,
        render: (_, r) => `${r.itemCode} – ${r.itemName}`,
      },
      {
        key: 'plannedQty',
        title: 'SL kế hoạch',
        dataIndex: 'plannedQty',
        sortKey: 'plannedQty',
        width: 110,
        align: 'right',
        render: (v, r) => `${fmtQty(v)} ${r.baseUnitCode}`,
      },
      {
        key: 'finishedQty',
        title: 'TP / Phế liệu',
        exportKey: 'finishedQty',
        width: 120,
        align: 'right',
        render: (_, r) => `${fmtQty(r.finishedQty)} / ${fmtQty(r.scrapQty)}`,
      },
      {
        key: 'warehouses',
        title: 'Kho NVL → Kho TP',
        exportKey: 'materialWarehouseCode',
        width: 150,
        render: (_, r) => `${r.materialWarehouseCode} → ${r.finishedWarehouseCode}`,
      },
      { key: 'note', title: 'Diễn giải', dataIndex: 'note', ellipsis: true, width: 180 },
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
        width: 180,
        render: (_, r) => <ReferenceLinks references={r.references} maxVisible={2} />,
      },
      { key: 'createdByName', title: 'Người lập', dataIndex: 'createdByName', width: 130, defaultHidden: true },
    ],
    [],
  );

  const detailColumns = useMemo(
    () => [
      { key: 'stt', title: 'STT', width: 50, align: 'center', render: (_, __, i) => i + 1 },
      { key: 'itemCode', title: 'Mã NVL', dataIndex: 'itemCode', width: 120 },
      { key: 'itemName', title: 'Tên nguyên vật liệu', dataIndex: 'itemName' },
      { key: 'baseUnitCode', title: 'ĐVT', dataIndex: 'baseUnitCode', width: 75, align: 'center' },
      { key: 'bomBaseQty', title: 'Định mức', dataIndex: 'bomBaseQty', width: 100, align: 'right', render: fmtQty },
      { key: 'issuedQty', title: 'Đã xuất', dataIndex: 'issuedQty', width: 95, align: 'right', render: fmtQty },
      { key: 'returnedQty', title: 'Đã trả', dataIndex: 'returnedQty', width: 95, align: 'right', render: fmtQty },
      { key: 'netUsedQty', title: 'Thực dùng', dataIndex: 'netUsedQty', width: 100, align: 'right', render: fmtQty },
      {
        key: 'varianceQty',
        title: 'Chênh lệch',
        dataIndex: 'varianceQty',
        width: 105,
        align: 'right',
        render: (v) => <Tag color={v > 0 ? 'red' : v < 0 ? 'blue' : 'default'}>{v > 0 ? `+${fmtQty(v)}` : fmtQty(v)}</Tag>,
      },
    ],
    [],
  );

  const buildRowMenu = (row) => {
    const items = [];
    const isCreator = row.createdBy === user?.id;
    if (row.status === 'draft') {
      if (isCreator && can('PRODUCTION_ORDER', 'update')) {
        items.push({ key: 'edit', icon: <EditOutlined />, label: 'Sửa', onClick: () => openOrder(row.id) });
      }
      if (isCreator && (can('PRODUCTION_ORDER', 'create') || can('PRODUCTION_ORDER', 'update'))) {
        items.push({ key: 'submit', icon: <SendOutlined />, label: 'Gửi duyệt', onClick: () => onDirect('submit', row) });
      }
      if (isCreator && can('PRODUCTION_ORDER', 'cancel')) {
        items.push({ type: 'divider' });
        items.push({
          key: 'cancel',
          icon: <StopOutlined />,
          label: 'Hủy lệnh',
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
    } else if (row.status === 'approved' && can('PRODUCTION_ORDER', 'run')) {
      items.push({ key: 'close', icon: <LockOutlined />, label: 'Đóng lệnh SX', onClick: () => onDirect('close', row) });
    }
    items.push({ key: 'history', icon: <HistoryOutlined />, label: 'Lịch sử', onClick: () => openOrder(row.id) });
    return items;
  };

  return (
    <Card title="Lệnh sản xuất">
      <DocumentListShell
        screenKey="LSX"
        title="Lệnh sản xuất"
        queryKeyBase="production-orders"
        fetchList={(params) => productionApi.list(params)}
        fetchDetail={(row) => productionApi.get(row.id)}
        extractDetailLines={(detail) => detail?.materials ?? []}
        detailAmountKey={null}
        columns={columns}
        detailColumns={detailColumns}
        statusOptions={['draft', 'pending_l1', 'pending_l2', 'approved', 'closed', 'cancelled'].map((v) => ({
          value: v,
          label: DOC_STATUS[v].label,
        }))}
        showWarehouseFilter
        canCreate={can('PRODUCTION_ORDER', 'create')}
        createLabel="Thêm"
        onCreateDefault={() => openOrder(null)}
        onOpenRow={(row) => openOrder(row.id)}
        buildRowMenuItems={buildRowMenu}
        reloadToken={reloadToken}
      />

      <ProductionOrderModal orderId={openId} open={modalOpen} onClose={() => setModalOpen(false)} onChanged={triggerReload} />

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
    </Card>
  );
}
