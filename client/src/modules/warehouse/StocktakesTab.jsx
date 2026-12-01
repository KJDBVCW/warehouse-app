import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, Card, Input, Modal, Tag, Typography } from 'antd';
import { CalendarOutlined, CheckOutlined, CloseOutlined, EditOutlined, HistoryOutlined, StopOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { DOC_STATUS, fmtMoney, stocktakeApi } from '../../api/inventory.js';
import { fmtQty } from '../../components/catalog.jsx';
import { useAuth } from '../../auth/AuthContext.jsx';
import { useCan } from '../../auth/usePermission.js';
import DocumentListShell from '../../components/DocumentListShell.jsx';
import ReferenceLinks from '../../components/ReferenceLinks.jsx';
import { DocStatusTag } from './InventoryDocModal.jsx';
import StocktakeModal from './StocktakeModal.jsx';

/** MH22 – Kiểm kê kho (KK) theo khung danh sách chung GĐ6C. */
export default function StocktakesTab({ onOpenCycleCount }) {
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
    qc.invalidateQueries({ queryKey: ['stocktakes'] });
  };

  const openStocktake = (id) => {
    setOpenId(id);
    setModalOpen(true);
  };

  const onApprove = async (row) => {
    try {
      setBusy(true);
      await stocktakeApi.approve(row.id, { version: row.version, comment: '' });
      message.success(`Đã duyệt cấp ${row.pendingLevel}${row.isFinalApproval ? ' và xử lý chênh lệch' : ''} ${row.docNo}.`);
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
      if (action === 'cancel') await stocktakeApi.cancel(row.id, { version: row.version, comment: text.trim() });
      else if (action === 'reject') await stocktakeApi.reject(row.id, { version: row.version, comment: text.trim() });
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
        title: 'Ngày chốt',
        dataIndex: 'postingDate',
        sortKey: 'postingDate',
        width: 110,
        render: (v) => (v ? dayjs(v).format('DD/MM/YYYY') : ''),
      },
      {
        key: 'docNo',
        title: 'Số phiếu KK',
        dataIndex: 'docNo',
        sortKey: 'docNo',
        width: 145,
        render: (v, r) => (
          <Typography.Link
            strong
            onClick={(e) => {
              e.stopPropagation();
              openStocktake(r.id);
            }}
          >
            {v}
          </Typography.Link>
        ),
      },
      {
        key: 'warehouseName',
        title: 'Kho',
        width: 165,
        render: (_, r) => `${r.warehouseCode} – ${r.warehouseName}`,
      },
      { key: 'scopeLabel', title: 'Phạm vi', dataIndex: 'scopeLabel', width: 165, ellipsis: true },
      { key: 'note', title: 'Diễn giải', dataIndex: 'note', ellipsis: true, width: 190 },
      {
        key: 'diffLineCount',
        title: 'Dòng lệch / Tổng',
        width: 120,
        align: 'center',
        render: (_, r) => (
          <span>
            <Tag color={r.diffLineCount > 0 ? 'orange' : 'default'}>{r.diffLineCount}</Tag> / {r.lineCount}
          </span>
        ),
      },
      {
        key: 'surplusValue',
        title: 'GT thừa',
        dataIndex: 'surplusValue',
        width: 110,
        align: 'right',
        render: (v) => (v > 0 ? <Typography.Text type="success">+{fmtMoney(v)}</Typography.Text> : '0'),
      },
      {
        key: 'shortageValue',
        title: 'GT thiếu',
        dataIndex: 'shortageValue',
        width: 110,
        align: 'right',
        render: (v) => (v > 0 ? <Typography.Text type="danger">-{fmtMoney(v)}</Typography.Text> : '0'),
      },
      {
        key: 'status',
        title: 'Trạng thái',
        dataIndex: 'status',
        sortKey: 'status',
        width: 155,
        render: (s, row) => row.minutesStatus === 'pending_accountant' ? <Tag color="gold">Chờ kế toán</Tag>
          : row.minutesStatus === 'pending_director' ? <Tag color="blue">Chờ giám đốc</Tag> : <DocStatusTag status={s} />,
      },
      {
        key: 'references',
        title: 'Tham chiếu',
        exportKey: 'referencesText',
        width: 185,
        render: (_, r) => <ReferenceLinks references={r.references} maxVisible={2} />,
      },
      { key: 'createdByName', title: 'Người lập', dataIndex: 'createdByName', width: 130, defaultHidden: true },
    ],
    [],
  );

  const detailColumns = useMemo(
    () => [
      { key: 'stt', title: 'STT', width: 50, align: 'center', render: (_, __, i) => i + 1 },
      { key: 'binCode', title: 'Ô', dataIndex: 'binCode', width: 95 },
      { key: 'itemCode', title: 'Mã hàng', dataIndex: 'itemCode', width: 115 },
      { key: 'itemName', title: 'Tên hàng', dataIndex: 'itemName', ellipsis: true },
      { key: 'lotNo', title: 'Lô', dataIndex: 'lotNo', width: 110, render: (v) => v || '—' },
      { key: 'baseUnitCode', title: 'ĐVT', dataIndex: 'baseUnitCode', width: 70, align: 'center' },
      { key: 'bookQty', title: 'Sổ sách', dataIndex: 'bookQty', width: 90, align: 'right', render: fmtQty },
      {
        key: 'countedQty',
        title: 'Thực tế',
        dataIndex: 'countedQty',
        width: 90,
        align: 'right',
        render: (v) => (v !== null && v !== undefined ? fmtQty(v) : '—'),
      },
      {
        key: 'diffQty',
        title: 'Chênh lệch',
        dataIndex: 'diffQty',
        width: 95,
        align: 'right',
        render: (v) => <Tag color={v > 0 ? 'blue' : v < 0 ? 'red' : 'default'}>{v > 0 ? `+${fmtQty(v)}` : fmtQty(v)}</Tag>,
      },
      { key: 'diffValue', title: 'GT chênh lệch', dataIndex: 'diffValue', width: 120, align: 'right', render: fmtMoney },
    ],
    [],
  );

  const buildRowMenu = (row) => {
    const items = [];
    const isCreator = row.createdBy === user?.id;
    if (row.status === 'draft' || row.status === 'counting') {
      if (row.twoRounds && row.status === 'counting') {
        items.push({ key: 'rounds', icon: <EditOutlined />, label: 'Mở hồ sơ hai vòng', onClick: () => openStocktake(row.id) });
      } else if (isCreator && can('STOCKTAKE', 'update')) {
        items.push({ key: 'edit', icon: <EditOutlined />, label: row.status === 'counting' ? 'Nhập số đếm' : 'Sửa', onClick: () => openStocktake(row.id) });
      }
      if (isCreator && can('STOCKTAKE', 'cancel')) {
        items.push({ type: 'divider' });
        items.push({
          key: 'cancel',
          icon: <StopOutlined />,
          label: 'Hủy phiếu KK',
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
          label: `Duyệt cấp ${row.pendingLevel}${row.isFinalApproval ? ' & xử lý lệch' : ''}`,
          onClick: () => onApprove(row),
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
    items.push({ key: 'history', icon: <HistoryOutlined />, label: 'Lịch sử', onClick: () => openStocktake(row.id) });
    return items;
  };

  return (
    <Card title="Kiểm kê kho" extra={onOpenCycleCount && (
      <Button icon={<CalendarOutlined />} onClick={onOpenCycleCount}>Kiểm kê luân phiên</Button>
    )}>
      <DocumentListShell
        screenKey="KK"
        title="Phiếu kiểm kê kho"
        queryKeyBase="stocktakes"
        fetchList={(params) => stocktakeApi.list(params)}
        fetchDetail={(row) => stocktakeApi.get(row.id)}
        detailAmountKey="diffValue"
        columns={columns}
        detailColumns={detailColumns}
        statusOptions={['draft', 'counting', 'pending_l1', 'pending_l2', 'posted', 'cancelled'].map((v) => ({
          value: v,
          label: DOC_STATUS[v].label,
        }))}
        showWarehouseFilter
        canCreate={can('STOCKTAKE', 'create')}
        createLabel="Thêm"
        onCreateDefault={() => openStocktake(null)}
        onOpenRow={(row) => openStocktake(row.id)}
        buildRowMenuItems={buildRowMenu}
        reloadToken={reloadToken}
      />

      <StocktakeModal stocktakeId={openId} open={modalOpen} onClose={() => setModalOpen(false)} onChanged={triggerReload} />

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
