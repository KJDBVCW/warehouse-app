import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Checkbox,
  Col,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Modal,
  Popover,
  Row,
  Select,
  Space,
  Spin,
  Switch,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import {
  BulbOutlined,
  CheckOutlined,
  CloseOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  QrcodeOutlined,
  RollbackOutlined,
  ScanOutlined,
  SendOutlined,
  StopOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { catalogApi } from '../../api/catalog.js';
import {
  APPROVAL_ACTION_LABELS,
  DOC_CONFIG,
  DOC_STATUS,
  fmtMoney,
  inventoryApi,
  partnerRoleForReason,
} from '../../api/inventory.js';
import { fmtQty } from '../../components/catalog.jsx';
import { useAuth } from '../../auth/AuthContext.jsx';
import { useCan } from '../../auth/usePermission.js';

let lineKeySeq = 1;
const blankLine = () => ({
  _key: `l-${lineKeySeq++}`,
  itemId: null,
  unitId: null,
  qty: 1,
  lotId: null,
  createNewLot: false,
  newLotNo: '',
  newMfgDate: null,
  newExpDate: null,
  binId: null,
  unitCost: 0,
  keepManualCost: false,
  note: '',
});

export function DocStatusTag({ status }) {
  const s = DOC_STATUS[status] ?? { label: status, color: 'default' };
  return <Tag color={s.color}>{s.label}</Tag>;
}

export default function InventoryDocModal({ docType, docId, open, onClose, onChanged }) {
  const { message, modal } = App.useApp();
  const { user } = useAuth();
  const { can } = useCan();
  const qc = useQueryClient();
  const [form] = Form.useForm();

  const [activeId, setActiveId] = useState(docId);
  const [editing, setEditing] = useState(!docId);
  const [lines, setLines] = useState([blankLine()]);
  const [warnings, setWarnings] = useState([]);
  const [busy, setBusy] = useState(false);
  const [scanText, setScanText] = useState('');
  const [itemDetails, setItemDetails] = useState({});
  const [itemLots, setItemLots] = useState({});
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectComment, setRejectComment] = useState('');
  const [approveComment, setApproveComment] = useState('');
  const [suggestState, setSuggestState] = useState({ key: null, loading: false, mode: null, data: null });

  const resolvedDocType = docType;
  const cfg = DOC_CONFIG[resolvedDocType] ?? DOC_CONFIG.NK;

  useEffect(() => {
    setActiveId(docId);
    setEditing(!docId);
    setWarnings([]);
    setApproveComment('');
    if (!docId && open) {
      form.setFieldsValue({
        docDate: dayjs(),
        reason: cfg.defaultReason,
        warehouseId: undefined,
        partnerId: undefined,
        note: '',
      });
      setLines([blankLine()]);
    }
  }, [docId, open, cfg.defaultReason, form]);

  const docQuery = useQuery({
    queryKey: ['inv-doc', activeId],
    queryFn: () => inventoryApi.get(activeId),
    enabled: open && !!activeId,
  });
  const doc = activeId ? docQuery.data : null;
  const effectiveType = doc?.docType ?? resolvedDocType;
  const effectiveCfg = DOC_CONFIG[effectiveType] ?? cfg;

  const warehousesQ = useQuery({
    queryKey: ['warehouses-mine'],
    queryFn: () => catalogApi.warehouses({ mine: true }),
    enabled: open,
  });
  const itemsQ = useQuery({
    queryKey: ['items-select'],
    queryFn: () => catalogApi.items({ status: 'active', pageSize: 200 }).then((r) => r.data),
    enabled: open,
  });
  const partnersQ = useQuery({
    queryKey: ['partners-select'],
    queryFn: () => catalogApi.partners({ status: 'active', pageSize: 200 }).then((r) => r.data),
    enabled: open,
  });

  const selectedWarehouseId = Form.useWatch('warehouseId', form);
  const selectedReason = Form.useWatch('reason', form) ?? effectiveCfg.defaultReason;

  const binsQ = useQuery({
    queryKey: ['bins-wh', selectedWarehouseId],
    queryFn: () => catalogApi.bins({ warehouseId: selectedWarehouseId, status: 'active' }),
    enabled: open && !!selectedWarehouseId,
  });

  const ensureItemMeta = async (itemId) => {
    if (!itemId) return null;
    if (!itemDetails[itemId]) {
      try {
        const d = await catalogApi.getItem(itemId);
        setItemDetails((prev) => ({ ...prev, [itemId]: d }));
        if (d.lotTracked) {
          const lots = await inventoryApi.lotsForItem(itemId);
          setItemLots((prev) => ({ ...prev, [itemId]: lots }));
        }
        return d;
      } catch {
        return null;
      }
    }
    if (itemDetails[itemId]?.lotTracked && !itemLots[itemId]) {
      try {
        const lots = await inventoryApi.lotsForItem(itemId);
        setItemLots((prev) => ({ ...prev, [itemId]: lots }));
      } catch {
        // bỏ qua lỗi tra cứu lô
      }
    }
    return itemDetails[itemId];
  };

  // Nạp dữ liệu chứng từ vào form khi mở xem / sửa
  useEffect(() => {
    if (!open || !doc) return;
    form.setFieldsValue({
      docDate: dayjs(doc.docDate),
      reason: doc.reason,
      warehouseId: doc.warehouseId,
      partnerId: doc.partnerId ?? undefined,
      note: doc.note,
    });
    setLines(
      doc.lines.map((l) => ({
        _key: `d-${l.id}`,
        itemId: l.itemId,
        unitId: l.unitId,
        qty: l.qty,
        lotId: l.lotId,
        createNewLot: !!l.isPendingNewLot,
        newLotNo: l.newLot?.lotNo ?? '',
        newMfgDate: l.newLot?.mfgDate ? dayjs(l.newLot.mfgDate) : null,
        newExpDate: l.newLot?.expDate ? dayjs(l.newLot.expDate) : null,
        binId: l.binId,
        unitCost: l.unitCost,
        keepManualCost: l.keepManualCost,
        note: l.note,
      })),
    );
    if (doc.warnings?.length) setWarnings(doc.warnings);
    setEditing(doc.status === 'draft' && doc.createdBy === user?.id && can(effectiveCfg.fn, 'update'));
    doc.lines.forEach((l) => ensureItemMeta(l.itemId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.id, doc?.version, open]);

  const partnerMeta = partnerRoleForReason(effectiveType, selectedReason);
  const partnerOptions = useMemo(() => {
    const rows = partnersQ.data ?? [];
    return rows
      .filter((p) => (partnerMeta.role === 'supplier' ? p.isSupplier : partnerMeta.role === 'customer' ? p.isCustomer : true))
      .map((p) => ({ value: p.id, label: `${p.code} – ${p.name}` }));
  }, [partnersQ.data, partnerMeta.role]);

  const binOptions = useMemo(
    () => (binsQ.data ?? []).map((b) => ({ value: b.id, label: `${b.code} (khu ${b.zoneCode})` })),
    [binsQ.data],
  );

  const itemOptions = useMemo(
    () => (itemsQ.data ?? []).map((i) => ({ value: i.id, label: `${i.code} – ${i.name}` })),
    [itemsQ.data],
  );

  const unitOptionsFor = (itemId) => {
    const d = itemDetails[itemId];
    if (!d) {
      const basic = (itemsQ.data ?? []).find((x) => x.id === itemId);
      return basic ? [{ value: basic.baseUnitId, label: `${basic.baseUnitCode} (chính)`, ratio: 1 }] : [];
    }
    return [
      { value: d.baseUnitId, label: `${d.baseUnitCode} (chính)`, ratio: 1 },
      ...(d.units ?? []).map((u) => ({ value: u.unitId, label: `${u.unitCode} (×${u.ratio})`, ratio: u.ratio })),
    ];
  };

  const ratioOf = (itemId, unitId) => unitOptionsFor(itemId).find((u) => u.value === unitId)?.ratio ?? 1;

  const updateLine = (key, patch) => {
    setLines((prev) => prev.map((l) => (l._key === key ? { ...l, ...patch } : l)));
  };

  const onSelectItem = async (key, itemId) => {
    const basic = (itemsQ.data ?? []).find((x) => x.id === itemId);
    const detail = await ensureItemMeta(itemId);
    const baseUnitId = detail?.baseUnitId ?? basic?.baseUnitId ?? null;
    const plannedCost = detail?.plannedCost ?? basic?.plannedCost ?? 0;
    const defaultCost =
      effectiveType === 'NK' && (selectedReason === 'production_finished' || selectedReason === 'production_scrap')
        ? plannedCost || 0
        : effectiveType === 'XK'
          ? 0
          : plannedCost || 0;
    updateLine(key, {
      itemId,
      unitId: baseUnitId,
      lotId: null,
      createNewLot: false,
      newLotNo: '',
      unitCost: defaultCost,
    });
  };

  // Quét QR ngay trên form phiếu để thêm nhanh mặt hàng / chọn ô / chọn lô
  const onScanInForm = async (val) => {
    const code = val.trim();
    if (!code) return;
    setScanText('');
    try {
      const r = await catalogApi.scan(code);
      if (r.type === 'item') {
        const empty = lines.find((l) => !l.itemId);
        if (empty) {
          await onSelectItem(empty._key, r.id);
        } else {
          const nl = blankLine();
          setLines((prev) => [...prev, nl]);
          setTimeout(() => onSelectItem(nl._key, r.id), 0);
        }
        message.success(`Đã chọn ${r.label}`);
      } else if (r.type === 'bin') {
        const target = [...lines].reverse().find((l) => !l.binId) ?? lines[lines.length - 1];
        if (target) updateLine(target._key, { binId: r.id });
        message.success(`Đã gán ${r.label}`);
      } else if (r.type === 'lot') {
        const target = [...lines].reverse().find((l) => l.itemId && !l.lotId) ?? lines[lines.length - 1];
        if (target) updateLine(target._key, { lotId: r.id, createNewLot: false });
        message.success(`Đã chọn ${r.label}`);
      } else {
        message.info(`Mã quét: ${r.label}`);
      }
    } catch (err) {
      message.error(err.message);
    }
  };

  const loadPutaway = async (line) => {
    if (!selectedWarehouseId || !line.itemId) {
      message.warning('Chọn kho và mặt hàng trước khi gợi ý ô.');
      return;
    }
    setSuggestState({ key: line._key, loading: true, mode: 'putaway', data: null });
    try {
      const baseQty = (line.qty ?? 0) * ratioOf(line.itemId, line.unitId);
      const list = await inventoryApi.putaway({
        itemId: line.itemId,
        warehouseId: selectedWarehouseId,
        lotId: line.lotId ?? undefined,
        qty: baseQty,
      });
      setSuggestState({ key: line._key, loading: false, mode: 'putaway', data: list });
    } catch (err) {
      message.error(err.message);
      setSuggestState({ key: null, loading: false, mode: null, data: null });
    }
  };

  const loadPicking = async (line) => {
    if (!selectedWarehouseId || !line.itemId) {
      message.warning('Chọn kho và mặt hàng trước khi gợi ý FEFO.');
      return;
    }
    setSuggestState({ key: line._key, loading: true, mode: 'picking', data: null });
    try {
      const baseQty = (line.qty ?? 0) * ratioOf(line.itemId, line.unitId);
      const res = await inventoryApi.picking({
        itemId: line.itemId,
        warehouseId: selectedWarehouseId,
        qty: baseQty,
        reason: selectedReason,
      });
      setSuggestState({ key: line._key, loading: false, mode: 'picking', data: res });
    } catch (err) {
      message.error(err.message);
      setSuggestState({ key: null, loading: false, mode: null, data: null });
    }
  };

  const applyFefoAllocations = (line, allocs) => {
    const picked = allocs.filter((a) => a.suggestedQty > 0);
    if (!picked.length) return;
    const ratio = ratioOf(line.itemId, line.unitId);
    setLines((prev) => {
      const idx = prev.findIndex((x) => x._key === line._key);
      if (idx < 0) return prev;
      const replacement = picked.map((a, i) => ({
        ...line,
        _key: i === 0 ? line._key : `l-${lineKeySeq++}`,
        binId: a.binId,
        lotId: a.lotId,
        qty: Number((a.suggestedQty / ratio).toFixed(3)),
      }));
      return [...prev.slice(0, idx), ...replacement, ...prev.slice(idx + 1)];
    });
    setSuggestState({ key: null, loading: false, mode: null, data: null });
    message.success('Đã điền lô và ô theo gợi ý FEFO.');
  };

  const buildPayload = async () => {
    const header = await form.validateFields();
    if (!lines.length) throw new Error('Phiếu phải có ít nhất một dòng hàng.');
    const payloadLines = lines.map((l) => {
      const item = itemDetails[l.itemId] ?? (itemsQ.data ?? []).find((x) => x.id === l.itemId);
      const hasUnitCost = l.unitCost !== null && l.unitCost !== undefined && l.unitCost !== '';
      const base = {
        itemId: l.itemId,
        unitId: l.unitId,
        qty: Number(l.qty),
        binId: l.binId,
        ...(hasUnitCost ? { unitCost: Number(l.unitCost) } : {}),
        keepManualCost: !!l.keepManualCost,
        note: l.note ?? '',
      };
      if (item?.lotTracked) {
        if (l.createNewLot && effectiveType !== 'XK') {
          base.newLot = {
            lotNo: l.newLotNo,
            mfgDate: l.newMfgDate ? l.newMfgDate.format('YYYY-MM-DD') : null,
            expDate: l.newExpDate ? l.newExpDate.format('YYYY-MM-DD') : null,
          };
        } else {
          base.lotId = l.lotId;
        }
      }
      return base;
    });
    return {
      docType: effectiveType,
      docDate: header.docDate.format('YYYY-MM-DD'),
      reason: header.reason,
      warehouseId: header.warehouseId,
      partnerId: header.partnerId ?? null,
      note: header.note ?? '',
      lines: payloadLines,
      ...(doc ? { version: doc.version } : {}),
    };
  };

  const notifyAndRefresh = (updated) => {
    if (updated?.id) setActiveId(updated.id);
    if (updated?.warnings) setWarnings(updated.warnings);
    qc.invalidateQueries({ queryKey: ['inv-doc'] });
    qc.invalidateQueries({ queryKey: ['inv-docs'] });
    qc.invalidateQueries({ queryKey: ['pending-approvals'] });
    onChanged?.(updated);
  };

  const save = async () => {
    let payload;
    try {
      payload = await buildPayload();
    } catch (err) {
      if (err?.message) message.error(err.message);
      return null;
    }
    setBusy(true);
    try {
      const saved = activeId ? await inventoryApi.update(activeId, payload) : await inventoryApi.create(payload);
      message.success(activeId ? `Đã cập nhật ${saved.docNo}.` : `Đã tạo ${saved.docNo}.`);
      notifyAndRefresh(saved);
      return saved;
    } catch (err) {
      if (err.details?.length) {
        message.error(err.details.map((d) => d.message).join(' | '));
      } else {
        message.error(err.message);
      }
      return null;
    } finally {
      setBusy(false);
    }
  };

  const runAction = async (fn, successMsg) => {
    setBusy(true);
    try {
      const updated = await fn();
      message.success(successMsg);
      notifyAndRefresh(updated);
      return updated;
    } catch (err) {
      if (err.details?.length) {
        modal.error({
          title: err.message,
          content: (
            <ul style={{ paddingLeft: 18, margin: 0 }}>
              {err.details.map((d, i) => (
                <li key={i}>{d.message}</li>
              ))}
            </ul>
          ),
        });
      } else {
        message.error(err.message);
      }
      return null;
    } finally {
      setBusy(false);
    }
  };

  const onSubmitDoc = async () => {
    let current = doc;
    if (editing || !activeId) {
      current = await save();
      if (!current) return;
    }
    await runAction(
      () => inventoryApi.submit(current.id, { version: current.version }),
      `Đã gửi duyệt ${current.docNo}.`,
    );
  };

  const onApproveDoc = async () => {
    await runAction(
      () => inventoryApi.approve(doc.id, { version: doc.version, comment: approveComment }),
      doc.pendingLevel === 2 ? `Đã duyệt cấp 2 và tự ghi sổ ${doc.docNo}.` : `Đã duyệt cấp 1 ${doc.docNo}.`,
    );
    setApproveComment('');
  };

  const onRejectDoc = async () => {
    if (!rejectComment.trim()) {
      message.error('Bắt buộc nhập lý do từ chối (BR-D2).');
      return;
    }
    const ok = await runAction(
      () => inventoryApi.reject(doc.id, { version: doc.version, comment: rejectComment.trim() }),
      `Đã từ chối ${doc.docNo} về Nháp.`,
    );
    if (ok) {
      setRejectOpen(false);
      setRejectComment('');
    }
  };

  const onCancelDoc = () => {
    modal.confirm({
      title: `Hủy chứng từ ${doc.docNo}?`,
      content: 'Chứng từ chuyển sang trạng thái Hủy và không thể khôi phục.',
      okText: 'Hủy phiếu',
      okButtonProps: { danger: true },
      cancelText: 'Đóng',
      onOk: () => runAction(() => inventoryApi.cancel(doc.id, { version: doc.version }), `Đã hủy ${doc.docNo}.`),
    });
  };

  const onUnpostDoc = () => {
    modal.confirm({
      title: `Bỏ ghi sổ ${doc.docNo}?`,
      content: 'Hệ thống sẽ xóa dòng sổ kho của chứng từ và trừ/cộng lại tồn kho, chứng từ về Nháp và phải duyệt lại từ cấp 1.',
      okText: 'Bỏ ghi sổ',
      okButtonProps: { danger: true },
      cancelText: 'Đóng',
      onOk: () => runAction(() => inventoryApi.unpost(doc.id, { version: doc.version }), `Đã bỏ ghi sổ ${doc.docNo}.`),
    });
  };

  const onEnterEditPending = () => {
    modal.confirm({
      title: 'Sửa chứng từ đang chờ duyệt?',
      content: 'Theo quy tắc BR-D3, khi lưu sửa chứng từ đang chờ duyệt, phiếu sẽ quay về trạng thái Nháp và mất các lượt duyệt đã có.',
      okText: 'Tiếp tục sửa',
      cancelText: 'Đóng',
      onOk: () => setEditing(true),
    });
  };

  const onPrintLotLabels = () => {
    const lotIds = [...new Set((doc?.lines ?? []).map((l) => l.lotId).filter(Boolean))];
    if (!lotIds.length) {
      message.info('Phiếu không có dòng quản lý theo lô.');
      return;
    }
    catalogApi.printLabels('lot', lotIds).catch((err) => message.error(err.message));
  };

  const totalAmount = lines.reduce((sum, l) => sum + Math.round((Number(l.qty) || 0) * (Number(l.unitCost) || 0)), 0);

  const lineColumns = [
    {
      title: '#',
      width: 42,
      render: (_, __, i) => i + 1,
    },
    {
      title: 'Vật tư hàng hóa *',
      width: 220,
      render: (_, r) =>
        editing ? (
          <Select
            showSearch
            optionFilterProp="label"
            placeholder="Chọn mặt hàng"
            style={{ width: '100%' }}
            value={r.itemId}
            options={itemOptions}
            onChange={(v) => onSelectItem(r._key, v)}
          />
        ) : (
          <span>
            <b>{doc?.lines.find((x) => `d-${x.id}` === r._key)?.itemCode}</b> –{' '}
            {doc?.lines.find((x) => `d-${x.id}` === r._key)?.itemName}
          </span>
        ),
    },
    {
      title: 'ĐVT *',
      width: 115,
      render: (_, r) => {
        const opts = unitOptionsFor(r.itemId);
        return editing ? (
          <Select
            style={{ width: '100%' }}
            value={r.unitId}
            options={opts}
            disabled={!r.itemId}
            onChange={(v) => updateLine(r._key, { unitId: v })}
          />
        ) : (
          doc?.lines.find((x) => `d-${x.id}` === r._key)?.unitCode
        );
      },
    },
    {
      title: 'Số lượng *',
      width: 120,
      render: (_, r) => {
        const ratio = ratioOf(r.itemId, r.unitId);
        const detail = itemDetails[r.itemId] ?? (itemsQ.data ?? []).find((x) => x.id === r.itemId);
        const baseQty = (Number(r.qty) || 0) * ratio;
        return editing ? (
          <div>
            <InputNumber
              min={0.001}
              step={1}
              style={{ width: '100%' }}
              value={r.qty}
              onChange={(v) => updateLine(r._key, { qty: v })}
            />
            {ratio !== 1 && detail && (
              <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                = {fmtQty(baseQty)} {detail.baseUnitCode}
              </Typography.Text>
            )}
          </div>
        ) : (
          <div>
            {fmtQty(r.qty)}
            {ratio !== 1 && detail && (
              <div style={{ fontSize: 11, color: '#888' }}>
                ({fmtQty(baseQty)} {detail.baseUnitCode})
              </div>
            )}
          </div>
        );
      },
    },
    {
      title: 'Lô (BR-L1)',
      width: 210,
      render: (_, r) => {
        const item = itemDetails[r.itemId] ?? (itemsQ.data ?? []).find((x) => x.id === r.itemId);
        const docLine = doc?.lines.find((x) => `d-${x.id}` === r._key);
        if (!item?.lotTracked && !docLine?.lotTracked) {
          return <Typography.Text type="secondary">Không theo lô</Typography.Text>;
        }
        if (!editing) {
          return docLine?.lotNo ? (
            <div>
              <Tag>{docLine.lotNo}</Tag>
              {docLine.isPendingNewLot && <Tag color="cyan">Tạo khi ghi sổ</Tag>}
              {docLine.expDate && <div style={{ fontSize: 11, color: '#888' }}>HSD: {docLine.expDate}</div>}
            </div>
          ) : (
            '—'
          );
        }
        const lots = itemLots[r.itemId] ?? [];
        return (
          <div>
            {effectiveType !== 'XK' && (
              <div style={{ marginBottom: 4 }}>
                <Switch
                  size="small"
                  checked={r.createNewLot}
                  onChange={(v) => updateLine(r._key, { createNewLot: v, lotId: null })}
                />{' '}
                <Typography.Text style={{ fontSize: 12 }}>Tạo lô mới</Typography.Text>
              </div>
            )}
            {r.createNewLot && effectiveType !== 'XK' ? (
              <Space direction="vertical" size={4} style={{ width: '100%' }}>
                <Input
                  size="small"
                  placeholder="Số lô *"
                  value={r.newLotNo}
                  onChange={(e) => updateLine(r._key, { newLotNo: e.target.value })}
                />
                <Space size={4}>
                  <DatePicker
                    size="small"
                    placeholder="NSX"
                    style={{ width: 92 }}
                    value={r.newMfgDate}
                    onChange={(d) => updateLine(r._key, { newMfgDate: d })}
                  />
                  <DatePicker
                    size="small"
                    placeholder="HSD"
                    style={{ width: 92 }}
                    value={r.newExpDate}
                    onChange={(d) => updateLine(r._key, { newExpDate: d })}
                  />
                </Space>
              </Space>
            ) : (
              <Select
                showSearch
                optionFilterProp="label"
                placeholder="Chọn lô"
                style={{ width: '100%' }}
                value={r.lotId}
                onChange={(v) => updateLine(r._key, { lotId: v })}
                options={lots.map((lt) => ({
                  value: lt.id,
                  label: `${lt.lotNo}${lt.expDate ? ` (HSD ${lt.expDate})` : ''}${lt.isExpired ? ' [Hết hạn]' : lt.status === 'locked' ? ' [Khóa]' : lt.status === 'quarantine' ? ' [Cách ly]' : ''}`,
                }))}
              />
            )}
          </div>
        );
      },
    },
    {
      title: 'Ô vị trí *',
      width: 210,
      render: (_, r) => {
        const docLine = doc?.lines.find((x) => `d-${x.id}` === r._key);
        if (!editing) return docLine ? `${docLine.binCode} (khu ${docLine.zoneCode})` : '—';
        const openPop = suggestState.key === r._key;
        const popContent = (
          <div style={{ width: 380 }}>
            {suggestState.loading ? (
              <Spin size="small" />
            ) : suggestState.mode === 'putaway' ? (
              suggestState.data?.length ? (
                <Space direction="vertical" style={{ width: '100%' }} size={6}>
                  {suggestState.data.slice(0, 8).map((s) => (
                    <div
                      key={s.binId}
                      style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}
                    >
                      <div>
                        <b>{s.binCode}</b> <Tag color="blue">B{s.step}</Tag>
                        {s.overCapacity && <Tag color="orange">Vượt sức chứa</Tag>}
                        <div style={{ fontSize: 11, color: '#666' }}>{s.reason}</div>
                      </div>
                      <Button
                        size="small"
                        type="link"
                        onClick={() => {
                          updateLine(r._key, { binId: s.binId });
                          setSuggestState({ key: null, loading: false, mode: null, data: null });
                        }}
                      >
                        Chọn
                      </Button>
                    </div>
                  ))}
                </Space>
              ) : (
                <Typography.Text type="secondary">Không có ô phù hợp trong kho.</Typography.Text>
              )
            ) : suggestState.mode === 'picking' ? (
              suggestState.data?.allocations?.length ? (
                <div>
                  <div style={{ marginBottom: 8, fontSize: 12 }}>
                    Tồn khả dụng: <b>{fmtQty(suggestState.data.totalAvailable)}</b>
                    {suggestState.data.shortage > 0 && (
                      <Tag color="red" style={{ marginLeft: 8 }}>
                        Thiếu {fmtQty(suggestState.data.shortage)}
                      </Tag>
                    )}
                  </div>
                  <Space direction="vertical" style={{ width: '100%' }} size={6}>
                    {suggestState.data.allocations.slice(0, 6).map((a, i) => (
                      <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                        <span>
                          <b>{a.binCode}</b> {a.lotNo ? `/ ${a.lotNo}` : ''}{' '}
                          {a.expDate ? `(HSD ${a.expDate})` : ''}
                        </span>
                        <span>
                          Tồn {fmtQty(a.availableQty)} → <b>Xuất {fmtQty(a.suggestedQty)}</b>
                        </span>
                      </div>
                    ))}
                  </Space>
                  <Button
                    size="small"
                    type="primary"
                    style={{ marginTop: 8 }}
                    onClick={() => applyFefoAllocations(r, suggestState.data.allocations)}
                  >
                    Áp dụng phân bổ FEFO
                  </Button>
                </div>
              ) : (
                <Typography.Text type="secondary">Không có tồn khả dụng phù hợp để xuất.</Typography.Text>
              )
            ) : null}
          </div>
        );
        return (
          <Space.Compact style={{ width: '100%' }}>
            <Select
              showSearch
              optionFilterProp="label"
              placeholder="Chọn ô"
              style={{ width: 'calc(100% - 32px)' }}
              value={r.binId}
              options={binOptions}
              disabled={!selectedWarehouseId}
              onChange={(v) => updateLine(r._key, { binId: v })}
            />
            <Popover
              open={openPop}
              onOpenChange={(v) => !v && setSuggestState({ key: null, loading: false, mode: null, data: null })}
              trigger="click"
              title={effectiveType === 'XK' ? 'Gợi ý FEFO' : 'Gợi ý Putaway (4 bước)'}
              content={popContent}
            >
              <Tooltip title={effectiveType === 'XK' ? 'Gợi ý lô & ô theo FEFO' : 'Gợi ý ô cất hàng (Putaway)'}>
                <Button
                  icon={<BulbOutlined />}
                  onClick={() => (effectiveType === 'XK' ? loadPicking(r) : loadPutaway(r))}
                />
              </Tooltip>
            </Popover>
          </Space.Compact>
        );
      },
    },
    {
      title: effectiveType === 'XK' ? 'Đơn giá (tạm)' : 'Đơn giá *',
      width: 130,
      render: (_, r) =>
        editing ? (
          <div>
            <InputNumber
              min={0}
              style={{ width: '100%' }}
              value={r.unitCost}
              placeholder={
                effectiveType === 'XK'
                  ? 'Tự lấy giá tạm'
                  : selectedReason === 'production_finished' || selectedReason === 'production_scrap'
                    ? 'Để trống = giá KH'
                    : '> 0'
              }
              onChange={(v) => updateLine(r._key, { unitCost: v })}
            />
            {effectiveType === 'XK' && (
              <Checkbox
                style={{ fontSize: 11, marginTop: 2 }}
                checked={r.keepManualCost}
                onChange={(e) => updateLine(r._key, { keepManualCost: e.target.checked })}
              >
                Giữ giá tay
              </Checkbox>
            )}
          </div>
        ) : (
          fmtMoney(r.unitCost)
        ),
    },
    {
      title: 'Thành tiền',
      width: 115,
      align: 'right',
      render: (_, r) => fmtMoney(Math.round((Number(r.qty) || 0) * (Number(r.unitCost) || 0))),
    },
    ...(editing
      ? [
          {
            title: '',
            width: 40,
            render: (_, r) => (
              <Button
                type="text"
                danger
                size="small"
                icon={<DeleteOutlined />}
                disabled={lines.length === 1}
                onClick={() => setLines((prev) => prev.filter((x) => x._key !== r._key))}
              />
            ),
          },
        ]
      : []),
  ];

  const isPending = doc && (doc.status === 'pending_l1' || doc.status === 'pending_l2');
  const isDraft = !doc || doc.status === 'draft';
  const isPosted = doc?.status === 'posted';
  const isCreator = !doc || doc.createdBy === user?.id;

  const footer = (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
      <div>
        {isPending && doc.cannotApproveReason && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {doc.cannotApproveReason}
          </Typography.Text>
        )}
        {doc && isDraft && !isCreator && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            Chỉ người lập ({doc.createdByName}) mới được sửa, gửi duyệt hoặc hủy phiếu nháp (BR-D7).
          </Typography.Text>
        )}
      </div>
      <Space wrap>
        {isDraft && isCreator && editing && (can(effectiveCfg.fn, activeId ? 'update' : 'create')) && (
          <>
            <Button onClick={save} loading={busy}>
              Lưu Nháp
            </Button>
            <Button type="primary" icon={<SendOutlined />} onClick={onSubmitDoc} loading={busy}>
              Gửi duyệt
            </Button>
          </>
        )}
        {doc?.status === 'draft' && isCreator && can(effectiveCfg.fn, 'cancel') && (
          <Button danger icon={<StopOutlined />} onClick={onCancelDoc} loading={busy}>
            Hủy phiếu
          </Button>
        )}
        {isPending && isCreator && !editing && can(effectiveCfg.fn, 'update') && (
          <Button icon={<EditOutlined />} onClick={onEnterEditPending} loading={busy}>
            Sửa (về Nháp)
          </Button>
        )}
        {isPending && isCreator && editing && can(effectiveCfg.fn, 'update') && (
          <Button type="primary" onClick={save} loading={busy}>
            Lưu sửa (về Nháp)
          </Button>
        )}
        {isPending && !editing && doc.canApproveNow && (
          <>
            <Input
              placeholder="Ý kiến duyệt (tùy chọn)"
              value={approveComment}
              onChange={(e) => setApproveComment(e.target.value)}
              style={{ width: 200 }}
            />
            <Button danger icon={<CloseOutlined />} onClick={() => setRejectOpen(true)} loading={busy}>
              Từ chối
            </Button>
            <Button type="primary" icon={<CheckOutlined />} onClick={onApproveDoc} loading={busy}>
              {doc.pendingLevel === 2 ? 'Duyệt cấp 2 & Ghi sổ' : 'Duyệt cấp 1'}
            </Button>
          </>
        )}
        {isPosted && effectiveType !== 'XK' && can('CAT_QR', 'print') && (
          <Button icon={<QrcodeOutlined />} onClick={onPrintLotLabels}>
            In nhãn QR lô
          </Button>
        )}
        {isPosted && can(effectiveCfg.fn, 'unpost') && (
          <Button danger icon={<RollbackOutlined />} onClick={onUnpostDoc} loading={busy}>
            Bỏ ghi sổ
          </Button>
        )}
        <Button onClick={onClose}>Đóng</Button>
      </Space>
    </div>
  );

  return (
    <>
      <Modal
        open={open}
        onCancel={onClose}
        width={1180}
        destroyOnClose
        title={
          <Space>
            <span>{effectiveCfg.title}</span>
            {doc && <Tag color="blue">{doc.docNo}</Tag>}
            {doc && <DocStatusTag status={doc.status} />}
            {doc && <Typography.Text type="secondary" style={{ fontSize: 12 }}>v{doc.version}</Typography.Text>}
          </Space>
        }
        footer={footer}
      >
        {activeId && docQuery.isLoading ? (
          <div style={{ textAlign: 'center', padding: 48 }}>
            <Spin />
          </div>
        ) : (
          <Tabs
            items={[
              {
                key: 'detail',
                label: 'Nội dung chứng từ',
                children: (
                  <>
                    {warnings.length > 0 && (
                      <Alert
                        type="warning"
                        showIcon
                        closable
                        style={{ marginBottom: 12 }}
                        message="Cảnh báo nghiệp vụ (không chặn lưu)"
                        description={
                          <ul style={{ margin: 0, paddingLeft: 18 }}>
                            {warnings.map((w, i) => (
                              <li key={i}>{w.message}</li>
                            ))}
                          </ul>
                        }
                      />
                    )}
                    <Form form={form} layout="vertical" disabled={!editing}>
                      <Row gutter={12}>
                        <Col span={5}>
                          <Form.Item name="docDate" label="Ngày chứng từ" rules={[{ required: true, message: 'Chọn ngày.' }]}>
                            <DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} />
                          </Form.Item>
                        </Col>
                        <Col span={6}>
                          <Form.Item name="reason" label="Lý do" rules={[{ required: true }]}>
                            <Select
                              options={Object.entries(effectiveCfg.reasons).map(([value, label]) => ({ value, label }))}
                            />
                          </Form.Item>
                        </Col>
                        <Col span={6}>
                          <Form.Item name="warehouseId" label="Kho" rules={[{ required: true, message: 'Chọn kho.' }]}>
                            <Select
                              showSearch
                              optionFilterProp="label"
                              placeholder="Chọn kho được phân quyền"
                              options={(warehousesQ.data ?? [])
                                .filter((w) => w.status === 'active')
                                .map((w) => ({ value: w.id, label: `${w.code} – ${w.name}` }))}
                              onChange={() => setLines((prev) => prev.map((l) => ({ ...l, binId: null })))}
                            />
                          </Form.Item>
                        </Col>
                        {effectiveType !== 'DK' && (
                          <Col span={7}>
                            <Form.Item
                              name="partnerId"
                              label={partnerMeta.label}
                              rules={partnerMeta.required ? [{ required: true, message: `Chọn ${partnerMeta.label.toLowerCase()}.` }] : []}
                            >
                              <Select
                                allowClear={!partnerMeta.required}
                                showSearch
                                optionFilterProp="label"
                                placeholder={`Chọn ${partnerMeta.label.toLowerCase()}`}
                                options={partnerOptions}
                              />
                            </Form.Item>
                          </Col>
                        )}
                      </Row>
                      <Form.Item
                        name="note"
                        label="Diễn giải / Ghi chú (bắt buộc khi không có chứng từ gốc)"
                        rules={[{ required: true, whitespace: true, message: 'Bắt buộc nhập ghi chú giải thích khi phiếu không có chứng từ gốc.' }]}
                        style={{ marginBottom: 12 }}
                      >
                        <Input placeholder="Nhập diễn giải lý do lập phiếu" />
                      </Form.Item>
                    </Form>

                    {editing && (
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8, gap: 12 }}>
                        <Input.Search
                          value={scanText}
                          onChange={(e) => setScanText(e.target.value)}
                          onSearch={onScanInForm}
                          prefix={<ScanOutlined />}
                          placeholder="Quét mã QR mặt hàng / ô / lô để điền nhanh"
                          enterButton="Quét"
                          style={{ maxWidth: 420 }}
                        />
                        <Button icon={<PlusOutlined />} onClick={() => setLines((prev) => [...prev, blankLine()])}>
                          Thêm dòng
                        </Button>
                      </div>
                    )}

                    <Table
                      size="small"
                      rowKey="_key"
                      pagination={false}
                      scroll={{ x: 1020 }}
                      dataSource={lines}
                      columns={lineColumns}
                      summary={() => (
                        <Table.Summary.Row>
                          <Table.Summary.Cell index={0} colSpan={6}>
                            <b>Tổng cộng ({lines.length} dòng)</b>
                          </Table.Summary.Cell>
                          <Table.Summary.Cell index={6} align="right">
                            <b>{fmtMoney(totalAmount)} đ</b>
                          </Table.Summary.Cell>
                          {editing && <Table.Summary.Cell index={7} />}
                        </Table.Summary.Row>
                      )}
                    />
                  </>
                ),
              },
              {
                key: 'history',
                label: `Lịch sử duyệt (${doc?.approvalHistories?.length ?? 0})`,
                disabled: !doc,
                children: doc && (
                  <>
                    <Alert
                      type="info"
                      showIcon
                      style={{ marginBottom: 12 }}
                      message={`Cấu hình duyệt: Cấp 1 = ${doc.approvalConfig?.level1?.roleName ?? 'Chưa cấu hình'} | Cấp 2 = ${doc.approvalConfig?.level2?.roleName ?? 'Chưa cấu hình'}`}
                    />
                    <Table
                      size="small"
                      rowKey="id"
                      pagination={false}
                      dataSource={doc.approvalHistories}
                      columns={[
                        {
                          title: 'Thời điểm',
                          dataIndex: 'actedAt',
                          width: 155,
                          render: (v) => dayjs(v).format('DD/MM/YYYY HH:mm:ss'),
                        },
                        {
                          title: 'Hành động',
                          dataIndex: 'action',
                          width: 120,
                          render: (a, r) => (
                            <Tag color={a === 'approve' ? 'green' : a === 'reject' ? 'red' : 'blue'}>
                              {APPROVAL_ACTION_LABELS[a] ?? a}
                              {r.level ? ` cấp ${r.level}` : ''}
                            </Tag>
                          ),
                        },
                        { title: 'Người thực hiện', dataIndex: 'userName', width: 180 },
                        { title: 'Ý kiến / Lý do', dataIndex: 'comment' },
                      ]}
                    />
                  </>
                ),
              },
            ]}
          />
        )}
      </Modal>

      <Modal
        open={rejectOpen}
        title="Từ chối duyệt chứng từ (BR-D2)"
        okText="Xác nhận từ chối"
        okButtonProps={{ danger: true, loading: busy }}
        cancelText="Hủy"
        onCancel={() => setRejectOpen(false)}
        onOk={onRejectDoc}
      >
        <Typography.Paragraph>
          Phiếu sẽ quay về trạng thái <b>Nháp</b>. Vui lòng nhập lý do từ chối:
        </Typography.Paragraph>
        <Input.TextArea
          rows={3}
          value={rejectComment}
          onChange={(e) => setRejectComment(e.target.value)}
          placeholder="Nhập lý do từ chối..."
        />
      </Modal>
    </>
  );
}
