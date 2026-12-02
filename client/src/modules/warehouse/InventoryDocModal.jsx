import { DocumentExtraFields, useDocumentExtraFields } from '../../components/DocumentExtraFields.jsx';
import { AddDocumentLineColumn, renderDocumentLineColumns, useDocumentLineColumns } from '../../components/DocumentLineColumns.jsx';
import CatalogItemSelect from '../../components/CatalogItemSelect.jsx';
import ReceiptTemplateMenu from './ReceiptTemplateMenu.jsx';
import { arrangeReceiptColumns, columnNameKey, receiptEditorLayout } from './receiptLayout.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Checkbox,
  Col,
  ConfigProvider,
  DatePicker,
  Divider,
  Dropdown,
  Form,
  Input,
  InputNumber,
  List,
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
  Upload,
} from 'antd';
import {
  AppstoreAddOutlined,
  BulbOutlined,
  CheckOutlined,
  CloseOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  FileExcelOutlined,
  InboxOutlined,
  PaperClipOutlined,
  PlusOutlined,
  PrinterOutlined,
  QrcodeOutlined,
  RollbackOutlined,
  SearchOutlined,
  SendOutlined,
  StopOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { catalogApi } from '../../api/catalog.js';
import {
  DOC_CONFIG,
  DOC_STATUS,
  SYSTEM_ONLY_REASONS,
  TRANSFER_STATUS,
  fmtMoney,
  inventoryApi,
  partnerRoleForReason,
  productionApi,
  purchaseOrderApi,
  reportApi,
  salesOrderApi,
} from '../../api/inventory.js';
import { fmtQty } from '../../components/catalog.jsx';
import PogBinSelect from '../../components/PogBinSelect.jsx';
import QrScannerModal from '../../components/QrScannerModal.jsx';
import PickingPanel from './PickingPanel.jsx';
import { useAuth } from '../../auth/AuthContext.jsx';
import { useCan } from '../../auth/usePermission.js';
import { DocumentReferencesBar } from '../../components/ReferenceLinks.jsx';
import DocumentHistoryTab from './DocumentHistoryTab.jsx';

const SOURCE_LISTS = {
  LSX: { api: productionApi, permission: 'PRODUCTION_ORDER', filters: { status: 'approved' }, label: (row) => `${row.docNo} – ${row.itemCode}` },
  DMH: { api: purchaseOrderApi, permission: 'PURCHASE_ORDER', filters: { status: 'approved' }, label: (row) => `${row.docNo} – ${row.supplierName}` },
  DBH: { api: salesOrderApi, permission: 'SALES_ORDER', filters: { status: 'approved' }, label: (row) => `${row.docNo} – ${row.customerName}` },
  NK: { api: inventoryApi, permission: 'INV_RECEIPT', filters: { type: 'NK', status: 'posted', reason: 'purchase' }, label: (row) => `${row.docNo} (${row.warehouseCode})` },
  XK: { api: inventoryApi, permission: 'INV_ISSUE', filters: { type: 'XK', status: 'posted', reason: 'sales' }, label: (row) => `${row.docNo} (${row.warehouseCode})` },
};

const SOURCE_LABELS = {
  DMH: 'đơn mua hàng',
  DBH: 'đơn bán hàng',
  NK: 'phiếu nhập mua gốc',
  XK: 'phiếu xuất bán gốc',
  LSX: 'lệnh sản xuất',
};

let lineKeySeq = 1;
const blankLine = (overrides = {}) => ({
  _key: `l-${lineKeySeq++}`,
  lineRole: null,
  itemId: null,
  unitId: null,
  qty: 1,
  lotId: null,
  createNewLot: false,
  newLotNo: '',
  newMfgDate: null,
  newExpDate: null,
  newLotStatus: 'available',
  binId: null,
  destBinId: null,
  unitCost: undefined,
  keepManualCost: false,
  overBomReason: '',
  sourceLineId: null,
  note: '',
  ...overrides,
});

export function DocStatusTag({ status }) {
  const s = DOC_STATUS[status] ?? { label: status, color: 'default' };
  return <Tag color={s.color}>{s.label}</Tag>;
}

export function TransferStatusTag({ status }) {
  if (!status) return null;
  const s = TRANSFER_STATUS[status] ?? { label: status, color: 'default' };
  return <Tag color={s.color}>{s.label}</Tag>;
}

export function canAddInventoryAttachment(doc, userId, can) {
  if (!doc || doc.status === 'cancelled') return false;
  const { fn } = DOC_CONFIG[doc.docType];
  if (doc.status === 'posted') return can(fn, 'update') || can(fn, 'approve');
  return doc.createdBy === userId && (can(fn, 'create') || can(fn, 'update'));
}

export function canUnpostInventoryDoc(doc, can) {
  return doc?.status === 'posted' &&
    can(DOC_CONFIG[doc.docType].fn, 'unpost') &&
    doc.sourceType !== 'KK' &&
    doc.sourceType !== 'TRANSFER_DISCREPANCY' &&
    !(doc.docType === 'CK' && doc.reason === 'transfer' && ['received', 'discrepancy'].includes(doc.transferStatus));
}

export default function InventoryDocModal({
  docType,
  docId,
  open,
  onClose,
  onChanged,
  initialValues = null,
  viewMode = 'warehouse',
  initialTab = 'detail',
}) {
  const { message, modal } = App.useApp();
  const { user } = useAuth();
  const { can } = useCan();
  const qc = useQueryClient();
  const [form] = Form.useForm();

  const [activeId, setActiveId] = useState(docId);
  const [activeTab, setActiveTab] = useState(initialTab === 'attachments' ? 'detail' : initialTab);
  const [linePage, setLinePage] = useState(1);
  const attachmentsRef = useRef(null);
  const [sourceSearch, setSourceSearch] = useState('');
  const [sourceQueryText, setSourceQueryText] = useState('');
  const [selectedSourceOption, setSelectedSourceOption] = useState(null);
  const [editing, setEditing] = useState(!docId);
  const [lines, setLines] = useState([blankLine()]);
  const [warnings, setWarnings] = useState([]);
  const [busy, setBusy] = useState(false);
  const [itemDetails, setItemDetails] = useState({});
  const [itemLots, setItemLots] = useState({});
  const [approveComment, setApproveComment] = useState('');
  const [reasonModal, setReasonModal] = useState({ open: false, action: null, title: '', desc: '', text: '' });
  const [suggestState, setSuggestState] = useState({ key: null, loading: false, mode: null, data: null });
  const [qrPickOpen, setQrPickOpen] = useState(false);

  // GĐ4: Hộp thoại bước nhận chuyển kho (CK)
  const [receiveModal, setReceiveModal] = useState({ open: false, receivedDate: dayjs(), note: '', rows: [] });
  const [receiveQrState, setReceiveQrState] = useState({ open: false, targetIdx: null });
  // GĐ4: Gợi ý định mức lắp ráp (LR)
  const [bomPicker, setBomPicker] = useState({ itemId: null, qty: 1 });
  // GĐ5: Hộp thoại lập phiếu trả hàng nhanh
  const [returnModal, setReturnModal] = useState({ open: false, docType: 'XK', initialValues: null });

  const resolvedDocType = docType;
  const cfg = DOC_CONFIG[resolvedDocType] ?? DOC_CONFIG.NK;

  const sourceType = docId ? undefined : initialValues?.sourceType ?? null;
  const sourceId = docId ? undefined : initialValues?.sourceId ?? null;

  useEffect(() => {
    setActiveId(docId);
    setActiveTab(initialTab === 'attachments' ? 'detail' : initialTab || 'detail');
    setLinePage(1);
    setSourceSearch('');
    setSourceQueryText('');
    setSelectedSourceOption(null);
    setEditing(!docId);
    setWarnings([]);
    setApproveComment('');
    if (!docId && open) {
      const now = dayjs();
      form.setFieldsValue({
        docDate: now,
        postingDate: now,
        reason: initialValues?.reason ?? cfg.defaultReason,
        warehouseId: initialValues?.warehouseId ?? undefined,
        destWarehouseId: undefined,
        partnerId: initialValues?.partnerId ?? undefined,
        commercialSourceId: ['DMH', 'DBH', 'NK', 'XK'].includes(sourceType) ? sourceId : undefined,
        disposalOrigin: undefined,
        lsxSourceId: sourceType === 'LSX' ? sourceId : undefined,
        contactPartnerId: undefined,
        contactName: '',
        attachedDocCount: 0,
        externalDocNo: '',
        externalDocDate: null,
        adjustedDocumentId: undefined,
        note: initialValues?.note ?? '',
      });
      if (initialValues?.lines?.length) {
        setLines(initialValues.lines.map((l) => blankLine(l)));
        initialValues.lines.forEach((l) => l.itemId && ensureItemMeta(l.itemId));
      } else if (resolvedDocType === 'LR') {
        setLines([blankLine({ lineRole: 'component' }), blankLine({ lineRole: 'finished' })]);
      } else {
        setLines([blankLine()]);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docId, open, cfg.defaultReason, resolvedDocType, form]);

  const docQuery = useQuery({
    queryKey: ['inv-doc', activeId],
    queryFn: () => inventoryApi.get(activeId),
    enabled: open && !!activeId,
  });
  const doc = activeId ? docQuery.data : null;
  const lineTable = useDocumentLineColumns(doc, open);
  const [standardReceipt, setStandardReceipt] = useState(false);
  const [receiptTemplate, setReceiptTemplate] = useState(null);
  useEffect(() => {
    setStandardReceipt(false);
    setReceiptTemplate(null);
  }, [open, doc?.id]);
  useEffect(() => {
    if (editing && receiptTemplate) lineTable.includeTitles(receiptTemplate.columns);
    // Áp dụng lúc chọn mẫu hoặc khi bắt đầu sửa. Các thao tác trên cột sau đó thuộc phiếu hiện tại.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, receiptTemplate]);
  useEffect(() => {
    if (!open) return undefined;
    const onShortcut = (event) => {
      if (event.altKey && event.shiftKey && event.code === 'KeyD') {
        event.preventDefault();
        setStandardReceipt(false);
        setActiveTab('detail');
      }
    };
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, [open]);
  const loadedDocId = doc?.id;

  useEffect(() => {
    if (!open || initialTab !== 'attachments' || !loadedDocId) return;
    const frame = requestAnimationFrame(() => attachmentsRef.current?.scrollIntoView({ block: 'start' }));
    return () => cancelAnimationFrame(frame);
  }, [open, initialTab, loadedDocId]);

  const effectiveType = doc?.docType ?? resolvedDocType;
  const documentFields = useDocumentExtraFields(effectiveType, activeId, open);
  const effectiveCfg = DOC_CONFIG[effectiveType] ?? cfg;
  const effectiveSourceType = doc ? doc.sourceType : sourceType;
  const effectiveSourceId = doc ? doc.sourceId : sourceId;
  const effectiveSourceDocNo = doc ? doc.sourceDocNo : initialValues?.sourceDocNo ?? null;

  const warehousesMineQ = useQuery({
    queryKey: ['warehouses-mine'],
    queryFn: () => catalogApi.warehouses({ mine: true }),
    enabled: open,
  });
  const warehousesAllQ = useQuery({
    queryKey: ['warehouses-all'],
    queryFn: () => catalogApi.warehouses({ status: 'active' }),
    enabled: open && effectiveType === 'CK',
  });
  const itemsQ = useQuery({
    queryKey: ['items-select'],
    queryFn: () => catalogApi.items({ status: 'active', pageSize: 200 }).then((r) => r.data),
    enabled: open,
  });
  const partnersQ = useQuery({
    queryKey: ['partners-select'],
    queryFn: () => catalogApi.partners({ status: 'active', pageSize: 200 }).then((r) => r.data),
    enabled: open && (effectiveType === 'NK' || effectiveType === 'XK'),
  });

  const selectedWarehouseId = Form.useWatch('warehouseId', form);
  const selectedDestWarehouseId = Form.useWatch('destWarehouseId', form);
  const selectedReason = Form.useWatch('reason', form) ?? doc?.reason ?? initialValues?.reason ?? effectiveCfg.defaultReason;
  const selectedLsxId = Form.useWatch('lsxSourceId', form);
  const selectedCommercialSourceId = Form.useWatch('commercialSourceId', form);
  const needsProductionOrder = ['production_finished', 'production_scrap', 'material_return', 'production_material'].includes(selectedReason);
  const commercialSourceKind =
    effectiveType === 'NK' && selectedReason === 'purchase'
      ? 'DMH'
      : effectiveType === 'XK' && selectedReason === 'sales'
        ? 'DBH'
        : effectiveType === 'XK' && selectedReason === 'supplier_return'
          ? 'NK'
          : effectiveType === 'NK' && selectedReason === 'sales_return'
            ? 'XK'
            : null;
  const isSalesReturnCostLocked = effectiveType === 'NK' && selectedReason === 'sales_return';

  const sourceKind = needsProductionOrder && !effectiveSourceType ? 'LSX' : commercialSourceKind;
  const sourceList = SOURCE_LISTS[sourceKind];
  const selectedSourceId = sourceKind === 'LSX' ? selectedLsxId : selectedCommercialSourceId;
  const isDisposalTransfer = effectiveType === 'CK' && selectedReason === 'transfer'
    && (warehousesMineQ.data ?? []).some((w) => w.id === selectedWarehouseId && w.type === 'processing')
    && (warehousesAllQ.data ?? []).some((w) => w.id === selectedDestWarehouseId && ['disposal', 'scrap'].includes(w.type))
    && effectiveSourceType !== 'TRANSFER_DISCREPANCY';

  useEffect(() => {
    const timeout = setTimeout(() => setSourceQueryText(sourceSearch.trim()), 250);
    return () => clearTimeout(timeout);
  }, [sourceSearch]);

  const sourceListQuery = useQuery({
    queryKey: ['inventory-source-list', sourceKind, sourceQueryText],
    queryFn: async () => {
      const result = await sourceList.api.list({ ...sourceList.filters, q: sourceQueryText, pageSize: 100 });
      return result.data.map((row) => ({ value: row.id, label: sourceList.label(row) }));
    },
    enabled: open && editing && !!sourceList && can(sourceList.permission, 'view'),
  });
  const sourceOptions = [...(sourceListQuery.data ?? [])];
  if (selectedSourceId && !sourceOptions.some((option) => option.value === selectedSourceId)) {
    const remembered = selectedSourceOption?.kind === sourceKind && selectedSourceOption.value === selectedSourceId;
    const existing = effectiveSourceType === sourceKind && effectiveSourceId === selectedSourceId;
    if (remembered || (existing && effectiveSourceDocNo)) {
      sourceOptions.unshift({ value: selectedSourceId, label: remembered ? selectedSourceOption.label : effectiveSourceDocNo });
    }
  }
  const sourceSelectProps = {
    showSearch: true,
    filterOption: false,
    searchValue: sourceSearch,
    onSearch: setSourceSearch,
    onSelect: (_, option) => {
      setSelectedSourceOption({ ...option, kind: sourceKind });
      setSourceSearch('');
    },
    loading: sourceListQuery.isFetching,
    options: sourceOptions,
  };

  const disposalOriginsQ = useQuery({
    queryKey: ['disposal-origins', selectedWarehouseId, sourceQueryText],
    enabled: open && editing && isDisposalTransfer,
    queryFn: async () => {
      const filters = { warehouseId: selectedWarehouseId, status: 'posted', q: sourceQueryText, pageSize: 50 };
      const responses = await Promise.all(['NK', 'CK'].filter((type) =>
        can(type === 'NK' ? 'INV_RECEIPT' : 'INV_TRANSFER', 'view'),
      ).map((type) => inventoryApi.list({ ...filters, type })));
      return responses.flatMap(({ data }) => data.filter((row) =>
        row.docType === 'NK' || row.destWarehouseId === selectedWarehouseId,
      ).map((row) => ({ value: `${row.docType}:${row.id}`, label: row.docNo })));
    },
  });
  const selectedDisposalOrigin = Form.useWatch('disposalOrigin', form);
  const disposalOriginOptions = [...(disposalOriginsQ.data ?? [])];
  if (selectedDisposalOrigin && !disposalOriginOptions.some((option) => option.value === selectedDisposalOrigin)) {
    disposalOriginOptions.unshift({
      value: selectedDisposalOrigin,
      label: selectedSourceOption?.value === selectedDisposalOrigin ? selectedSourceOption.label : effectiveSourceDocNo ?? selectedDisposalOrigin,
    });
  }

  const binsQ = useQuery({
    queryKey: ['bins-wh', selectedWarehouseId],
    queryFn: () => catalogApi.bins({ warehouseId: selectedWarehouseId, status: 'active' }),
    enabled: open && !!selectedWarehouseId,
  });

  const destBinsQ = useQuery({
    queryKey: ['bins-wh', doc?.destWarehouseId],
    queryFn: () => catalogApi.bins({ warehouseId: doc.destWarehouseId, status: 'active' }),
    enabled: open && receiveModal.open && !!doc?.destWarehouseId,
  });

  const adjustableDocsQ = useQuery({
    queryKey: ['adjustable-docs', selectedWarehouseId],
    queryFn: async () => {
      const [nk, xk] = await Promise.all([
        can('INV_RECEIPT', 'view')
          ? inventoryApi.list({ type: 'NK', warehouseId: selectedWarehouseId, status: 'posted', pageSize: 100 }).then((r) => r.data)
          : [],
        can('INV_ISSUE', 'view')
          ? inventoryApi.list({ type: 'XK', warehouseId: selectedWarehouseId, status: 'posted', pageSize: 100 }).then((r) => r.data)
          : [],
      ]);
      return [...nk, ...xk].filter((d) => d.id !== activeId);
    },
    enabled: open && !!selectedWarehouseId && effectiveType !== 'DK',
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
        // ignore
      }
    }
    return itemDetails[itemId];
  };

  useEffect(() => {
    if (!open || !doc) return;
    form.setFieldsValue({
      docDate: dayjs(doc.docDate),
      postingDate: dayjs(doc.postingDate ?? doc.docDate),
      reason: doc.reason,
      warehouseId: doc.warehouseId,
      destWarehouseId: doc.destWarehouseId ?? undefined,
      partnerId: doc.partnerId ?? undefined,
      contactPartnerId: doc.contactPartnerId ?? undefined,
      contactName: doc.contactName ?? '',
      attachedDocCount: doc.attachedDocCount ?? 0,
      externalDocNo: doc.externalDocNo ?? '',
      externalDocDate: doc.externalDocDate ? dayjs(doc.externalDocDate) : null,
      adjustedDocumentId: doc.adjustedDocumentId ?? undefined,
      lsxSourceId: doc.sourceType === 'LSX' ? doc.sourceId ?? undefined : undefined,
      commercialSourceId: ['DMH', 'DBH', 'NK', 'XK'].includes(doc.sourceType) ? doc.sourceId ?? undefined : undefined,
      disposalOrigin: doc.docType === 'CK' && ['NK', 'CK'].includes(doc.sourceType) ? `${doc.sourceType}:${doc.sourceId}` : undefined,
      inspectionResult: doc.inspectionResult ?? '',
      note: doc.note,
    });
    setLines(
      doc.lines.map((l) => ({
        _key: `d-${l.id}`,
        lineRole: l.lineRole ?? null,
        itemId: l.itemId,
        unitId: l.unitId,
        qty: l.qty,
        lotId: l.lotId,
        createNewLot: !!l.isPendingNewLot,
        newLotNo: l.newLot?.lotNo ?? '',
        newMfgDate: l.newLot?.mfgDate ? dayjs(l.newLot.mfgDate) : null,
        newExpDate: l.newLot?.expDate ? dayjs(l.newLot.expDate) : null,
        newLotStatus: l.newLot?.status ?? 'available',
        binId: l.binId,
        destBinId: l.destBinId ?? null,
        unitCost: l.unitCost,
        keepManualCost: l.keepManualCost,
        overBomReason: l.overBomReason ?? '',
        sourceLineId: l.sourceLineId ?? null,
        note: l.note,
      })),
    );
    if (doc.warnings?.length) setWarnings(doc.warnings);
    setEditing(doc.status === 'draft' && doc.createdBy === user?.id && can(effectiveCfg.fn, 'update'));
    doc.lines.forEach((l) => ensureItemMeta(l.itemId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.id, doc?.version, open]);

  const partnerMeta = partnerRoleForReason(effectiveType, selectedReason);
  const allPartnerOptions = useMemo(
    () => (partnersQ.data ?? []).map((p) => ({ value: p.id, label: `${p.code} – ${p.name}`, rawName: p.name })),
    [partnersQ.data],
  );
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
  const destBinOptions = useMemo(
    () => (destBinsQ.data ?? []).map((b) => ({ value: b.id, label: `${b.code} (khu ${b.zoneCode})` })),
    [destBinsQ.data],
  );

  const isLineOutboundUi = (line) => {
    if (effectiveType === 'XK' || effectiveType === 'CK') return true;
    if (effectiveType === 'LR') {
      return (selectedReason === 'assembly' && line.lineRole === 'component') || (selectedReason === 'disassembly' && line.lineRole === 'finished');
    }
    return false;
  };
  const isLineInboundUi = (line) => {
    if (effectiveType === 'NK' || effectiveType === 'DK') return true;
    if (effectiveType === 'LR') {
      return (selectedReason === 'assembly' && line.lineRole === 'finished') || (selectedReason === 'disassembly' && line.lineRole === 'component');
    }
    return false;
  };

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

  const onSelectItem = async (key, itemId, basic) => {
    const detail = await ensureItemMeta(itemId);
    const baseUnitId = detail?.baseUnitId ?? basic?.baseUnitId ?? null;
    const plannedCost = detail?.plannedCost ?? basic?.plannedCost ?? null;
    const defaultCost =
      effectiveType === 'XK' || effectiveType === 'CK' || effectiveType === 'LR'
        ? 0
        : plannedCost && plannedCost > 0
          ? plannedCost
          : undefined;
    updateLine(key, {
      itemId,
      unitId: baseUnitId,
      lotId: null,
      binId: null,
      destBinId: null,
      createNewLot: false,
      newLotNo: '',
      unitCost: defaultCost,
    });
  };

  const onQrPickResolved = async (res) => {
    const whId = form.getFieldValue('warehouseId');
    if (res.type === 'item' && res.detail?.itemId) {
      const empty = lines.find((l) => !l.itemId);
      if (empty) {
        await onSelectItem(empty._key, res.detail.itemId);
      } else {
        const created = blankLine({ lineRole: effectiveType === 'LR' ? 'component' : null });
        setLines((prev) => [...prev, created]);
        setTimeout(() => onSelectItem(created._key, res.detail.itemId), 0);
      }
      message.success(`Đã điền mặt hàng ${res.detail.itemCode} từ mã QR.`);
      return;
    }
    if (res.type === 'lot' && res.detail?.itemId) {
      const detail = await ensureItemMeta(res.detail.itemId);
      const baseUnitId = detail?.baseUnitId ?? res.detail.baseUnitId ?? null;
      const patch = {
        itemId: res.detail.itemId,
        unitId: baseUnitId,
        lotId: res.detail.lotId,
        createNewLot: false,
      };
      const empty = lines.find((l) => !l.itemId);
      if (empty) {
        updateLine(empty._key, patch);
      } else {
        setLines((prev) => [...prev, blankLine({ ...patch, lineRole: effectiveType === 'LR' ? 'component' : null })]);
      }
      message.success(`Đã điền mặt hàng ${res.detail.itemCode} / lô ${res.detail.lotNo} từ mã QR.`);
      return;
    }
    if (res.type === 'bin' && res.detail?.binId) {
      if (whId && res.detail.warehouseId !== whId) {
        message.error(`Ô ${res.detail.binCode} thuộc kho ${res.detail.warehouseCode}, không khớp kho đang chọn trên phiếu.`);
        return;
      }
      const target = [...lines].reverse().find((l) => !l.binId) ?? lines[lines.length - 1];
      if (!target) return;
      updateLine(target._key, { binId: res.detail.binId });
      message.success(`Đã điền ô ${res.detail.binCode} từ mã QR (vẫn kiểm tra POG/bảo quản khi lưu & ghi sổ).`);
      return;
    }
    message.info(`Mã QR thuộc loại "${res.title}" — chỉ hỗ trợ điền nhanh Mặt hàng (ITM:), Lô (LOT:) hoặc Ô vị trí (LOC:).`);
  };

  const onApplyAssemblyBom = async () => {
    if (!bomPicker.itemId) {
      message.warning('Chọn thành phẩm bộ cần lắp ráp / tháo dỡ.');
      return;
    }
    setBusy(true);
    try {
      const res = await inventoryApi.assemblyBom({ itemId: bomPicker.itemId, qty: bomPicker.qty || 1 });
      if (!res.bom) {
        message.warning('Mặt hàng này chưa có định mức lắp ráp (loại assembly) đang hiệu lực.');
        return;
      }
      const finLine = blankLine({
        lineRole: 'finished',
        itemId: res.item.id,
        unitId: res.item.baseUnitId,
        qty: bomPicker.qty || 1,
        unitCost: 0,
      });
      const compLines = res.components.map((c) =>
        blankLine({
          lineRole: 'component',
          itemId: c.itemId,
          unitId: c.unitId,
          qty: c.qty,
          unitCost: 0,
        }),
      );
      setLines([finLine, ...compLines]);
      ensureItemMeta(res.item.id);
      res.components.forEach((c) => ensureItemMeta(c.itemId));
      message.success(`Đã điền định mức lắp ráp (${res.components.length} thành phần).`);
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const onSelectCommercialSource = async (srcId) => {
    if (!srcId || !commercialSourceKind) return;
    setBusy(true);
    try {
      if (commercialSourceKind === 'DMH') {
        const rem = await purchaseOrderApi.remaining(srcId);
        form.setFieldsValue({ partnerId: rem.supplierId });
        if (rem.lines?.length) {
          setLines(
            rem.lines.map((l) =>
              blankLine({
                itemId: l.itemId,
                unitId: l.unitId,
                qty: l.remainingQty,
                unitCost: l.unitPrice,
                sourceLineId: l.lineId,
              }),
            ),
          );
          rem.lines.forEach((l) => ensureItemMeta(l.itemId));
          message.success(`Đã gợi ý ${rem.lines.length} dòng còn lại từ đơn mua ${rem.docNo}.`);
        } else {
          message.warning(`Đơn mua ${rem.docNo} không còn số lượng chờ nhận.`);
        }
      } else if (commercialSourceKind === 'DBH') {
        const rem = await salesOrderApi.remaining(srcId);
        form.setFieldsValue({ partnerId: rem.customerId });
        if (rem.lines?.length) {
          setLines(
            rem.lines.map((l) =>
              blankLine({
                itemId: l.itemId,
                unitId: l.unitId,
                qty: l.remainingQty,
                unitCost: 0,
                sourceLineId: l.lineId,
              }),
            ),
          );
          rem.lines.forEach((l) => ensureItemMeta(l.itemId));
          message.success(`Đã gợi ý ${rem.lines.length} dòng còn lại từ đơn bán ${rem.docNo}.`);
        } else {
          message.warning(`Đơn bán ${rem.docNo} không còn số lượng chờ giao.`);
        }
      } else if (commercialSourceKind === 'NK' || commercialSourceKind === 'XK') {
        const ret = await inventoryApi.returnable(srcId);
        form.setFieldsValue({
          partnerId: ret.partnerId,
          ...(commercialSourceKind === 'NK' ? { warehouseId: ret.warehouseId } : {}),
        });
        if (ret.lines?.length) {
          setLines(
            ret.lines.map((l) =>
              blankLine({
                itemId: l.itemId,
                unitId: l.unitId,
                qty: l.remainingQty,
                lotId: l.lotId,
                binId: commercialSourceKind === 'NK' ? l.binId : null,
                unitCost: commercialSourceKind === 'XK' ? l.unitCost : 0,
                fromReturnableSource: true,
              }),
            ),
          );
          ret.lines.forEach((l) => ensureItemMeta(l.itemId));
          message.success(`Đã điền ${ret.lines.length} dòng có thể trả từ phiếu ${ret.docNo}.`);
        } else {
          message.warning(`Phiếu ${ret.docNo} không còn số lượng có thể trả.`);
        }
      }
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const onOpenQuickReturn = async () => {
    if (!doc) return;
    setBusy(true);
    try {
      const ret = await inventoryApi.returnable(doc.id);
      if (!ret.lines?.length) {
        message.info(`Phiếu ${doc.docNo} không còn số lượng có thể trả.`);
        return;
      }
      const isSupplierRet = doc.docType === 'NK' && doc.reason === 'purchase';
      setReturnModal({
        open: true,
        docType: isSupplierRet ? 'XK' : 'NK',
        initialValues: {
          reason: isSupplierRet ? 'supplier_return' : 'sales_return',
          warehouseId: isSupplierRet ? doc.warehouseId : undefined,
          partnerId: doc.partnerId,
          sourceType: doc.docType,
          sourceId: doc.id,
          sourceDocNo: doc.docNo,
          note: isSupplierRet ? `Trả hàng NCC theo phiếu ${doc.docNo}` : `Hàng bán bị trả lại theo phiếu ${doc.docNo}`,
          lines: ret.lines.map((l) => ({
            itemId: l.itemId,
            unitId: l.unitId,
            qty: l.remainingQty,
            lotId: l.lotId,
            binId: isSupplierRet ? l.binId : null,
            unitCost: isSupplierRet ? 0 : l.unitCost,
          })),
        },
      });
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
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
        ...(effectiveType === 'LR' ? { lineRole: l.lineRole } : {}),
        unitId: l.unitId,
        qty: Number(l.qty),
        binId: l.binId,
        ...(effectiveType === 'CK' && header.reason === 'relocate' ? { destBinId: l.destBinId } : {}),
        ...(hasUnitCost ? { unitCost: Number(l.unitCost) } : {}),
        keepManualCost: !!l.keepManualCost,
        overBomReason: l.overBomReason ?? '',
        ...(l.sourceLineId ? { sourceLineId: l.sourceLineId } : {}),
        note: l.note ?? '',
      };
      if (item?.lotTracked) {
        if (l.createNewLot && isLineInboundUi(l)) {
          base.newLot = {
            lotNo: l.newLotNo,
            mfgDate: l.newMfgDate ? l.newMfgDate.format('YYYY-MM-DD') : null,
            expDate: l.newExpDate ? l.newExpDate.format('YYYY-MM-DD') : null,
            ...(effectiveType === 'DK' ? { status: l.newLotStatus ?? 'available' } : {}),
          };
        } else if (l.lotId) {
          base.lotId = l.lotId;
        }
      }
      return base;
    });
    let resolvedSourceType = effectiveSourceType;
    let resolvedSourceId = effectiveSourceId;
    if (isDisposalTransfer) {
      const [type, id] = (header.disposalOrigin ?? '').split(':');
      resolvedSourceType = type || null;
      resolvedSourceId = Number(id) || null;
    } else if (commercialSourceKind && header.commercialSourceId) {
      resolvedSourceType = commercialSourceKind;
      resolvedSourceId = header.commercialSourceId;
    } else if (needsProductionOrder && header.lsxSourceId) {
      resolvedSourceType = 'LSX';
      resolvedSourceId = header.lsxSourceId;
    } else if (effectiveType === 'CK' && effectiveSourceType === 'NK') {
      resolvedSourceType = null;
      resolvedSourceId = null;
    }
    return {
      docType: effectiveType,
      docDate: header.docDate.format('YYYY-MM-DD'),
      postingDate: (header.postingDate ?? header.docDate).format('YYYY-MM-DD'),
      reason: header.reason,
      warehouseId: header.warehouseId,
      ...(effectiveType === 'CK' && header.reason === 'transfer' ? { destWarehouseId: header.destWarehouseId } : {}),
      partnerId: header.partnerId ?? null,
      contactPartnerId: header.contactPartnerId ?? null,
      contactName: header.contactName ?? '',
      attachedDocCount: Number(header.attachedDocCount ?? 0),
      externalDocNo: header.externalDocNo ?? '',
      externalDocDate: header.externalDocDate ? header.externalDocDate.format('YYYY-MM-DD') : null,
      adjustedDocumentId: effectiveType !== 'DK' ? header.adjustedDocumentId ?? null : null,
      ...(resolvedSourceType ? { sourceType: resolvedSourceType, sourceId: resolvedSourceId } : {}),
      inspectionResult: header.inspectionResult ?? '',
      note: header.note ?? '',
      lines: payloadLines,
      ...(doc ? { version: doc.version } : {}),
    };
  };

  const notifyAndRefresh = (updated) => {
    if (updated?.id) setActiveId(updated.id);
    if (updated?.warnings) setWarnings(updated.warnings);
    qc.invalidateQueries({ queryKey: ['inv-doc'] });
    qc.invalidateQueries({ queryKey: ['inv-doc-history'] });
    qc.invalidateQueries({ queryKey: ['inv-docs'] });
    qc.invalidateQueries({ queryKey: ['in-transit'] });
    qc.invalidateQueries({ queryKey: ['transfer-discrepancies'] });
    qc.invalidateQueries({ queryKey: ['production-orders'] });
    qc.invalidateQueries({ queryKey: ['production-order'] });
    qc.invalidateQueries({ queryKey: ['purchase-orders'] });
    qc.invalidateQueries({ queryKey: ['purchase-order'] });
    qc.invalidateQueries({ queryKey: ['sales-orders'] });
    qc.invalidateQueries({ queryKey: ['sales-order'] });
    qc.invalidateQueries({ queryKey: ['invoices'] });
    qc.invalidateQueries({ queryKey: ['invoices-unmatched'] });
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
      const withFields = { ...payload, extraFields: documentFields.payload, lineTable: lineTable.payload(lines) };
      const saved = activeId ? await inventoryApi.update(activeId, withFields) : await inventoryApi.create(withFields);
      documentFields.saved();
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
      `Đã duyệt cấp ${doc.pendingLevel}${doc.isFinalApproval ? ' và ghi sổ' : ''} ${doc.docNo}.`,
    );
    setApproveComment('');
  };

  const openReceiveModal = () => {
    setReceiveModal({
      open: true,
      receivedDate: dayjs(),
      note: '',
      rows: (doc?.lines ?? []).map((l) => ({
        lineId: l.id,
        itemId: l.itemId,
        itemCode: l.itemCode,
        itemName: l.itemName,
        lotNo: l.lotNo,
        unitCode: l.unitCode,
        shippedQty: l.qty,
        receivedQty: l.qty,
        destBinId: l.destBinId ?? null,
      })),
    });
  };

  const onConfirmReceive = async () => {
    const missingBin = receiveModal.rows.find((r) => !r.destBinId);
    if (missingBin) {
      message.error(`Vui lòng chọn ô đến cho mặt hàng ${missingBin.itemCode}.`);
      return;
    }
    const res = await runAction(
      () =>
        inventoryApi.receive(doc.id, {
          version: doc.version,
          receivedDate: receiveModal.receivedDate.format('YYYY-MM-DD'),
          note: receiveModal.note,
          lines: receiveModal.rows.map((r) => ({
            lineId: r.lineId,
            destBinId: r.destBinId,
            receivedQty: Number(r.receivedQty ?? 0),
          })),
        }),
      `Đã xác nhận nhận hàng cho ${doc.docNo}.`,
    );
    if (res) setReceiveModal((prev) => ({ ...prev, open: false }));
  };

  const onReceiveQrResolved = (res) => {
    if (!doc) return;
    if (res.type === 'bin' && res.detail?.binId) {
      if (doc.destWarehouseId && res.detail.warehouseId !== doc.destWarehouseId) {
        message.error(`Ô ${res.detail.binCode} thuộc kho ${res.detail.warehouseCode}, không khớp kho đến (${doc.destWarehouseCode}) của phiếu chuyển kho.`);
        return;
      }
      setReceiveModal((p) => {
        const idx =
          receiveQrState.targetIdx != null
            ? receiveQrState.targetIdx
            : Math.max(0, p.rows.findIndex((r) => !r.destBinId));
        return {
          ...p,
          rows: p.rows.map((row, i) => (i === idx ? { ...row, destBinId: res.detail.binId } : row)),
        };
      });
      message.success(`Đã điền ô nhận ${res.detail.binCode} từ mã QR (vẫn kiểm tra POG/sức chứa khi xác nhận).`);
      return;
    }
    message.info('Vui lòng quét mã QR của Ô vị trí (LOC:) thuộc kho đến để điền ô nhận.');
  };

  const openReasonAction = (action) => {
    const map = {
      reject: {
        title: `Từ chối duyệt ${doc.docNo} (BR-D2)`,
        desc: 'Phiếu sẽ quay về trạng thái Nháp. Bắt buộc nhập lý do từ chối:',
      },
      cancel: {
        title: `Hủy chứng từ ${doc.docNo} (TV2)`,
        desc: 'Chứng từ chuyển sang trạng thái Hủy và không thể khôi phục. Bắt buộc nhập lý do hủy:',
      },
      unpost: {
        title: `Bỏ ghi sổ ${doc.docNo} (TV2 / TV3)`,
        desc: 'Hệ thống sẽ lưu bản cũ sổ kho, xóa dòng sổ kho hiện hành, hoàn tồn và đưa phiếu về Nháp. Bắt buộc nhập lý do bỏ ghi sổ:',
      },
    };
    setReasonModal({ open: true, action, ...map[action], text: '' });
  };

  const onConfirmReasonAction = async () => {
    const reason = reasonModal.text.trim();
    if (!reason) {
      message.error('Bắt buộc nhập lý do (BR-D2).');
      return;
    }
    const { action, attachment } = reasonModal;
    let res;
    if (action === 'reject') {
      res = await runAction(() => inventoryApi.reject(doc.id, { version: doc.version, comment: reason }), `Đã từ chối ${doc.docNo} về Nháp.`);
    } else if (action === 'cancel') {
      res = await runAction(() => inventoryApi.cancel(doc.id, { version: doc.version, comment: reason }), `Đã hủy ${doc.docNo}.`);
    } else if (action === 'unpost') {
      res = await runAction(() => inventoryApi.unpost(doc.id, { version: doc.version, comment: reason }), `Đã bỏ ghi sổ ${doc.docNo}.`);
    } else if (action === 'remove_attachment' && attachment) {
      res = await runAction(
        async () => {
          await inventoryApi.deleteAttachment(doc.id, attachment.id, reason);
          return doc;
        },
        `Đã gỡ tệp "${attachment.originalName}" (tệp gốc vẫn lưu trong Lịch sử chứng từ).`,
      );
    }
    if (res) setReasonModal({ open: false, action: null, title: '', desc: '', text: '' });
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

  const onUploadAttachment = async (file) => {
    setBusy(true);
    try {
      await inventoryApi.uploadAttachment(doc.id, file);
      message.success(`Đã đính kèm tệp "${file.name}".`);
      notifyAndRefresh(doc);
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
    return false;
  };

  const onDeleteAttachment = (att) => {
    setReasonModal({
      open: true,
      action: 'remove_attachment',
      attachment: att,
      title: `Gỡ tệp đính kèm "${att.originalName}" (L4)`,
      desc: 'Tệp sẽ được đánh dấu đã gỡ khỏi danh sách hiện hành nhưng vẫn lưu trên máy chủ và hiển thị trong Lịch sử chứng từ. Bắt buộc nhập lý do gỡ tệp:',
      text: '',
    });
  };

  const totalAmount = lines.reduce((sum, l) => sum + Math.round((Number(l.qty) || 0) * (Number(l.unitCost) || 0)), 0);
  const showOverBomCol = effectiveType === 'XK' && selectedReason === 'production_material' && (effectiveSourceType === 'LSX' || !!selectedLsxId);
  const showDestBinCol = effectiveType === 'CK' && (selectedReason === 'relocate' || (!editing && doc?.receivedDate));

  const reasonOptions = Object.entries(effectiveCfg.reasons ?? {})
    .filter(([k]) => !SYSTEM_ONLY_REASONS.has(k) || doc?.reason === k)
    .map(([value, label]) => ({ value, label }));

  const isReceipt = effectiveType === 'NK';
  const reasonLocked = !editing || !!effectiveSourceType || viewMode !== 'warehouse' || reasonOptions.length < 2;
  const canChooseSource = editing && !!sourceKind;
  const showSourceNumber = canChooseSource || !!effectiveSourceType;

  function changeVoucherReason(next) {
    const isSuggestedLine = (line) => line.sourceLineId != null || line.fromReturnableSource;
    const hasSuggestedLines = lines.some(isSuggestedLine);
    const apply = () => {
      const partnerChanged = partnerMeta.role !== partnerRoleForReason(effectiveType, next).role;
      form.setFieldsValue({
        reason: next,
        commercialSourceId: undefined,
        lsxSourceId: undefined,
        ...(effectiveType === 'CK' && next === 'relocate' ? { destWarehouseId: undefined } : {}),
        ...(partnerChanged ? { partnerId: undefined } : {}),
      });
      if (effectiveType === 'CK') setLines((current) => current.map((line) => ({ ...line, destBinId: null })));
      setSelectedSourceOption(null);
      setSourceSearch('');
      setSourceQueryText('');
      setWarnings([]);
      if (hasSuggestedLines) {
        setLines((current) => {
          const manualLines = current.filter((line) => !isSuggestedLine(line));
          return manualLines.length ? manualLines : [blankLine()];
        });
        setLinePage(1);
      }
    };
    if (hasSuggestedLines) {
      modal.confirm({
        title: 'Đổi loại nghiệp vụ?',
        content: 'Các dòng lấy từ chứng từ gốc cùng dữ liệu đã nhập trên các dòng đó sẽ được xóa khỏi bản đang soạn.',
        okText: 'Đổi loại',
        cancelText: 'Giữ nguyên',
        onOk: apply,
      });
    } else {
      apply();
    }
  }

  const receiptLayout = receiptTemplate
    ? receiptEditorLayout(receiptTemplate, receiptTemplate.columns, documentFields.definitions) : null;
  const customSettings = receiptLayout && new Map(receiptLayout.lines.filter((column) => column.source === 'custom')
    .map((column) => [columnNameKey(column.field), column]));
  const defaultLineColumns = [
    { title: '#', width: 42, render: (_, __, i) => i + 1 },
    ...(effectiveType === 'LR'
      ? [
          {
            title: 'Vai trò *',
            width: 135,
            render: (_, r) =>
              editing ? (
                <Select placeholder="Chọn vai trò"
                  style={{ width: '100%' }}
                  value={r.lineRole}
                  options={[
                    { value: 'component', label: 'Thành phần' },
                    { value: 'finished', label: 'Thành phẩm bộ' },
                  ]}
                  onChange={(v) => updateLine(r._key, { lineRole: v })}
                />
              ) : (
                <Tag color={r.lineRole === 'finished' ? 'blue' : 'default'}>
                  {r.lineRole === 'finished' ? 'Thành phẩm bộ' : 'Thành phần'}
                </Tag>
              ),
          },
        ]
      : []),
    {
      title: 'Vật tư hàng hóa *',
      receiptField: 'item',
      receiptSource: 'standard',
      width: 210,
      render: (_, r) =>
        editing ? (
          <CatalogItemSelect status="active"
            placeholder="Chọn mặt hàng"
            style={{ width: '100%' }}
            value={r.itemId}
            onChange={(v, option) => onSelectItem(r._key, v, option.item)}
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
      receiptField: 'unit',
      receiptSource: 'standard',
      width: 110,
      render: (_, r) => {
        const opts = unitOptionsFor(r.itemId);
        return editing ? (
          <Select placeholder="Chọn đVT"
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
      receiptField: 'qty',
      receiptSource: 'standard',
      width: 115,
      render: (_, r) => {
        const ratio = ratioOf(r.itemId, r.unitId);
        const detail = itemDetails[r.itemId] ?? (itemsQ.data ?? []).find((x) => x.id === r.itemId);
        const docLine = doc?.lines.find((x) => `d-${x.id}` === r._key);
        const baseQty = (Number(r.qty) || 0) * ratio;
        return editing ? (
          <div>
            <InputNumber placeholder="Nhập số lượng" min={0.001} step={1} style={{ width: '100%' }} value={r.qty} onChange={(v) => updateLine(r._key, { qty: v })} />
            {ratio !== 1 && detail && (
              <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                = {fmtQty(baseQty)} {detail.baseUnitCode}
              </Typography.Text>
            )}
          </div>
        ) : (
          <div>
            {fmtQty(r.qty)}
            {docLine?.receivedQty !== null && docLine?.receivedQty !== undefined && (
              <div style={{ fontSize: 11, color: docLine.receivedQty === r.qty ? '#389e0d' : '#cf1322' }}>
                Thực nhận: {fmtQty(docLine.receivedQty)}
              </div>
            )}
          </div>
        );
      },
    },
    {
      title: 'Lô (BR-L1)',
      receiptField: 'lot',
      receiptSource: 'standard',
      width: 205,
      render: (_, r) => {
        const item = itemDetails[r.itemId] ?? (itemsQ.data ?? []).find((x) => x.id === r.itemId);
        const docLine = doc?.lines.find((x) => `d-${x.id}` === r._key);
        if (!item?.lotTracked && !docLine?.lotTracked) {
          return <Typography.Text type="secondary">Không theo lô</Typography.Text>;
        }
        const allowNewLot = isLineInboundUi(r);
        const isAutoLsxLot = effectiveSourceType === 'LSX' && effectiveType === 'NK' && selectedReason === 'production_finished';
        if (!editing) {
          return docLine?.lotNo ? (
            <div>
              <Tag>{docLine.lotNo}</Tag>
              {docLine.isPendingNewLot && <Tag color="cyan">Tạo khi ghi sổ</Tag>}
              {docType === 'DK' && docLine.newLot?.status && docLine.newLot.status !== 'available' &&
                <Tag color={docLine.newLot.status === 'quarantine' ? 'gold' : 'orange'}>
                  {{ quarantine: 'Chờ QC', locked: 'Đang khóa' }[docLine.newLot.status]}
                </Tag>}
              {docLine.expDate && <div style={{ fontSize: 11, color: '#888' }}>HSD: {docLine.expDate}</div>}
            </div>
          ) : isAutoLsxLot ? (
            <Tag color="cyan">Tự sinh khi ghi sổ</Tag>
          ) : (
            '—'
          );
        }
        const lots = itemLots[r.itemId] ?? [];
        return (
          <div>
            {allowNewLot && (
              <div style={{ marginBottom: 4 }}>
                <Switch title="Bật hoặc tắt tạo lô mới"
                  size="small"
                  checked={r.createNewLot}
                  onChange={(v) => updateLine(r._key, { createNewLot: v, lotId: null })}
                />{' '}
                <Typography.Text style={{ fontSize: 12 }}>Tạo lô mới</Typography.Text>
              </div>
            )}
            {r.createNewLot && allowNewLot ? (
              <Space direction="vertical" size={4} style={{ width: '100%' }}>
                <Input size="small" placeholder="Số lô *" value={r.newLotNo} onChange={(e) => updateLine(r._key, { newLotNo: e.target.value })} />
                <Space size={4}>
                  <DatePicker size="small" placeholder="NSX" style={{ width: 90 }} value={r.newMfgDate} onChange={(d) => updateLine(r._key, { newMfgDate: d })} />
                  <DatePicker size="small" placeholder="HSD" style={{ width: 90 }} value={r.newExpDate} onChange={(d) => updateLine(r._key, { newExpDate: d })} />
                </Space>
                {effectiveType === 'DK' && <Select size="small" value={r.newLotStatus ?? 'available'} style={{ width: '100%' }}
                  onChange={(status) => updateLine(r._key, { newLotStatus: status })}
                  options={[
                    { value: 'available', label: 'Khả dụng' },
                    { value: 'quarantine', label: 'Chờ kiểm tra chất lượng' },
                    { value: 'locked', label: 'Khóa / chưa cho phép sử dụng' },
                  ]} />}
              </Space>
            ) : (
              <Select
                allowClear={isAutoLsxLot}
                showSearch
                optionFilterProp="label"
                placeholder={isAutoLsxLot ? 'Để trống = tự sinh theo LSX' : 'Chọn lô'}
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
      title: effectiveType === 'CK' ? 'Ô đi *' : 'Ô vị trí *',
      receiptField: 'bin',
      receiptSource: 'standard',
      width: 205,
      render: (_, r) => {
        const docLine = doc?.lines.find((x) => `d-${x.id}` === r._key);
        if (!editing) return docLine ? `${docLine.binCode} (khu ${docLine.zoneCode})` : '—';
        const outbound = isLineOutboundUi(r);
        const openPop = suggestState.key === r._key;
        const popContent = (
          <div style={{ width: 380 }}>
            {suggestState.loading ? (
              <Spin size="small" />
            ) : suggestState.mode === 'putaway' ? (
              suggestState.data?.length ? (
                <Space direction="vertical" style={{ width: '100%' }} size={6}>
                  {suggestState.data.slice(0, 8).map((s) => (
                    <div key={s.binId} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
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
                          <b>{a.binCode}</b> {a.lotNo ? `/ ${a.lotNo}` : ''} {a.expDate ? `(HSD ${a.expDate})` : ''}
                        </span>
                        <span>
                          Tồn {fmtQty(a.availableQty)} → <b>Xuất {fmtQty(a.suggestedQty)}</b>
                          {a.packLabel ? <Tag color="blue" style={{ marginLeft: 6 }}>{a.packLabel}</Tag> : null}
                        </span>
                      </div>
                    ))}
                  </Space>
                  <Button size="small" type="primary" style={{ marginTop: 8 }} onClick={() => applyFefoAllocations(r, suggestState.data.allocations)}>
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
            <PogBinSelect
              warehouseId={selectedWarehouseId}
              itemId={r.itemId}
              mode={outbound ? 'outbound' : 'inbound'}
              placeholder="Chọn ô"
              style={{ width: 'calc(100% - 32px)' }}
              value={r.binId}
              fallbackBins={binsQ.data ?? []}
              disabled={!selectedWarehouseId}
              onChange={(v) => updateLine(r._key, { binId: v })}
            />
            <Popover
              open={openPop}
              onOpenChange={(v) => !v && setSuggestState({ key: null, loading: false, mode: null, data: null })}
              trigger="click"
              title={outbound ? 'Gợi ý FEFO' : 'Gợi ý Putaway (4 bước)'}
              content={popContent}
            >
              <Tooltip title={outbound ? 'Gợi ý lô & ô theo FEFO' : 'Gợi ý ô cất hàng (Putaway)'}>
                <Button icon={<BulbOutlined />} onClick={() => (outbound ? loadPicking(r) : loadPutaway(r))} />
              </Tooltip>
            </Popover>
          </Space.Compact>
        );
      },
    },
    ...(showDestBinCol
      ? [
          {
            title: 'Ô đích *',
            width: 170,
            render: (_, r) => {
              const docLine = doc?.lines.find((x) => `d-${x.id}` === r._key);
              if (!editing) return docLine?.destBinCode ? `${docLine.destBinCode} (khu ${docLine.destZoneCode ?? ''})` : '—';
              return (
                <PogBinSelect
                  warehouseId={selectedWarehouseId}
                  itemId={r.itemId}
                  mode="inbound"
                  placeholder="Chọn ô đích"
                  style={{ width: '100%' }}
                  value={r.destBinId}
                  fallbackBins={binsQ.data ?? []}
                  disabled={!selectedWarehouseId}
                  onChange={(v) => updateLine(r._key, { destBinId: v })}
                />
              );
            },
          },
        ]
      : []),
    ...(showOverBomCol
      ? [
          {
            title: 'Lý do vượt ĐM',
            width: 160,
            render: (_, r) =>
              editing ? (
                <Input
                  size="small"
                  placeholder="Nhập nếu vượt ĐM"
                  value={r.overBomReason}
                  onChange={(e) => updateLine(r._key, { overBomReason: e.target.value })}
                />
              ) : (
                r.overBomReason || ''
              ),
          },
        ]
      : []),
    {
      title: isSalesReturnCostLocked ? 'Đơn giá (theo XK gốc)' : effectiveType === 'NK' || effectiveType === 'DK' ? 'Đơn giá *' : 'Đơn giá (tạm)',
      receiptField: 'cost',
      receiptSource: 'standard',
      width: 135,
      render: (_, r) =>
        editing ? (
          <div>
            <InputNumber
              min={0}
              disabled={isSalesReturnCostLocked}
              style={{ width: '100%' }}
              value={r.unitCost}
              placeholder={
                isSalesReturnCostLocked
                  ? 'Tự lấy giá XK gốc'
                  : effectiveType === 'NK' || effectiveType === 'DK'
                    ? selectedReason === 'production_finished' || selectedReason === 'production_scrap'
                      ? 'Trống = giá KH'
                      : '> 0'
                    : 'Tự lấy giá tạm'
              }
              onChange={(v) => updateLine(r._key, { unitCost: v })}
            />
            {effectiveType === 'XK' && (
              <Checkbox title="Chọn giữ giá tay"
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
    ...(standardReceipt ? [] : renderDocumentLineColumns(lineTable, editing, customSettings ?? undefined, !isReceipt)),
    {
      title: 'Thành tiền',
      receiptField: 'amount',
      receiptSource: 'standard',
      width: 110,
      align: 'right',
      render: (_, r) => fmtMoney(Math.round((Number(r.qty) || 0) * (Number(r.unitCost) || 0))),
    },
    ...(editing
      ? [
          {
            title: '',
            width: 38,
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
  const lineColumns = receiptLayout ? arrangeReceiptColumns(defaultLineColumns, receiptLayout.lines) : defaultLineColumns;

  const isPending = doc && (doc.status === 'pending_l1' || doc.status === 'pending_l2');
  const isDraft = !doc || doc.status === 'draft';
  const isPosted = doc?.status === 'posted';
  const isCreator = !doc || doc.createdBy === user?.id;
  const contactLabel = effectiveType === 'XK' ? 'Người nhận hàng' : 'Người giao hàng';
  const canUnpostDoc = canUnpostInventoryDoc(doc, can);

  const footer = (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
      <div>
        {isPending && doc.cannotApproveReason && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {doc.cannotApproveReason}
          </Typography.Text>
        )}
        {doc?.transferStatus === 'in_transit' && doc.cannotReceiveReason && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {doc.cannotReceiveReason}
          </Typography.Text>
        )}
        {doc && isDraft && !isCreator && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            Chỉ người lập ({doc.createdByName}) mới được sửa, gửi duyệt hoặc hủy phiếu nháp (BR-D7).
          </Typography.Text>
        )}
      </div>
      <Space wrap>
        {isDraft && isCreator && editing && can(effectiveCfg.fn, activeId ? 'update' : 'create') && (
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
          <Button danger icon={<StopOutlined />} onClick={() => openReasonAction('cancel')} loading={busy}>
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
            <Button danger icon={<CloseOutlined />} onClick={() => openReasonAction('reject')} loading={busy}>
              Từ chối
            </Button>
            <Button type="primary" icon={<CheckOutlined />} onClick={onApproveDoc} loading={busy}>
              {`Duyệt cấp ${doc.pendingLevel}${doc.isFinalApproval ? ' & ghi sổ' : ''}`}
            </Button>
          </>
        )}
        {doc?.canReceiveNow && (
          <Button type="primary" icon={<InboxOutlined />} onClick={openReceiveModal} loading={busy}>
            Nhận hàng tại kho đến
          </Button>
        )}
        {isPosted && effectiveType === 'NK' && doc?.reason === 'purchase' && can('INV_ISSUE', 'create') && (
          <Button onClick={onOpenQuickReturn} loading={busy}>
            Trả hàng NCC
          </Button>
        )}
        {isPosted && effectiveType === 'XK' && doc?.reason === 'sales' && can('INV_RECEIPT', 'create') && (
          <Button onClick={onOpenQuickReturn} loading={busy}>
            Hàng bán bị trả lại
          </Button>
        )}
        {isPosted && ['NK', 'DK', 'LR'].includes(effectiveType) && (can('REPORT', 'print') || can(effectiveCfg.fn, 'print')) && (
          <Button
            icon={<PrinterOutlined />}
            onClick={() => reportApi.printVoucher(doc.id, '01-VT', doc.docNo).catch((e) => message.error(e.message))}
          >
            In 01-VT
          </Button>
        )}
        {isPosted && ['XK', 'CK', 'LR'].includes(effectiveType) && (can('REPORT', 'print') || can(effectiveCfg.fn, 'print')) && (
          <Button
            icon={<PrinterOutlined />}
            onClick={() => reportApi.printVoucher(doc.id, '02-VT', doc.docNo).catch((e) => message.error(e.message))}
          >
            In 02-VT
          </Button>
        )}
        {isPosted && (can('REPORT', 'export') || can(effectiveCfg.fn, 'export')) && (
          <Dropdown trigger={['click']} menu={{ items: [
            ...(['NK', 'DK', 'LR'].includes(effectiveType) ? [{ key: '01-VT', label: 'Phiếu nhập 01-VT' }] : []),
            ...(['XK', 'CK', 'LR'].includes(effectiveType) ? [{ key: '02-VT', label: 'Phiếu xuất 02-VT' }] : []),
          ], onClick: ({ key }) => reportApi.exportVoucher(doc.id, key, doc.docNo).catch((e) => message.error(e.message)) }}>
            <Button>Excel theo mẫu</Button>
          </Dropdown>
        )}
        {canUnpostDoc && (
          <Button danger icon={<RollbackOutlined />} onClick={() => openReasonAction('unpost')} loading={busy}>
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
        width={1260}
        destroyOnClose
        modalRender={(content) => <Form form={form} layout="vertical" component={false}>{content}</Form>}
        title={
          <div className="warehouse-voucher-heading">
            <Form.Item name="reason" hidden rules={[{ required: true, message: 'Chọn loại nghiệp vụ.' }]}>
              <Input />
            </Form.Item>
            <Space wrap className="warehouse-voucher-controls">
              <span>
                {effectiveCfg.title}
                {doc ? ` ${doc.docNo}` : ''}
              </span>
              <Select aria-label={isReceipt ? 'Loại nhập kho' : effectiveType === 'XK' ? 'Loại xuất kho' : 'Loại nghiệp vụ'}
                placeholder="Chọn loại nghiệp vụ" className="warehouse-voucher-reason"
                value={selectedReason} options={reasonOptions}
                disabled={reasonLocked || busy} onChange={changeVoucherReason}
                popupRender={['NK', 'XK'].includes(effectiveType) && can('INV_TRANSFER', 'view') ? (menu) => <>
                  {menu}
                  <div style={{ borderTop: '1px solid #f0f0f0', padding: '8px 12px' }}>
                    <Link to={isReceipt ? '/warehouse/transfers?tab=in-transit' : '/warehouse/transfers'} target="_blank" rel="noopener">
                      {isReceipt ? 'Nhận từ kho hoặc chi nhánh khác' : 'Xuất chuyển kho hoặc chi nhánh'}
                    </Link>
                  </div>
                </> : undefined} />
              {editing && isDisposalTransfer ? (
                <Form.Item name="disposalOrigin" className="warehouse-voucher-reference">
                  <Select
                    {...sourceSelectProps}
                    options={disposalOriginOptions}
                    loading={disposalOriginsQ.isFetching}
                    aria-label="Phiếu gốc nhập lô vào Kho xử lý"
                    placeholder="Tìm số phiếu nhập hoặc chuyển kho gốc"
                    disabled={busy}
                    allowClear
                  />
                </Form.Item>
              ) : canChooseSource ? (
                <Form.Item
                  className="warehouse-voucher-reference"
                  name={sourceKind === 'LSX' ? 'lsxSourceId' : 'commercialSourceId'}
                  rules={[{ required: true, message: `Chọn ${SOURCE_LABELS[sourceKind]}.` }]}
                >
                  <Select
                    {...sourceSelectProps}
                    aria-label={`Số ${SOURCE_LABELS[sourceKind]}`}
                    placeholder={`Nhập số ${SOURCE_LABELS[sourceKind]}`}
                    prefix={<SearchOutlined />}
                    disabled={busy || !can(sourceList.permission, 'view')}
                    onChange={sourceKind === 'LSX' ? undefined : onSelectCommercialSource}
                  />
                </Form.Item>
              ) : showSourceNumber ? (
                <Input className="warehouse-voucher-reference" aria-label="Số chứng từ gốc" readOnly
                  value={effectiveSourceDocNo ?? `${effectiveSourceType} #${effectiveSourceId}`} />
              ) : (
                <Form.Item name="externalDocNo" className="warehouse-voucher-reference">
                  <Input aria-label="Số chứng từ tham chiếu" placeholder="Nhập số chứng từ tham chiếu"
                    maxLength={100} disabled={!editing || busy} />
                </Form.Item>
              )}
              {doc && <DocStatusTag status={doc.status} />}
              <ReceiptTemplateMenu key={`${effectiveType}-${doc?.id ?? 'new'}`}
                docType={effectiveType} documentLabel={isReceipt ? 'phiếu nhập' : effectiveType === 'XK' ? 'phiếu xuất' : effectiveCfg.title.toLowerCase()}
                titles={lineTable.table.columns.map((column) => column.title)} definitions={documentFields.definitions}
                standard={standardReceipt}
                canPrint={effectiveType !== 'DK' && isPosted && (can('REPORT', 'print') || can(effectiveCfg.fn, 'print'))}
                printLabel={`In mẫu chuẩn ${isReceipt ? '01-VT' : '02-VT'}`}
                onStandard={() => { setStandardReceipt(true); setReceiptTemplate(null); setActiveTab('detail'); }}
                onDetail={() => { setStandardReceipt(false); setActiveTab('detail'); }}
                onApply={(template) => { setReceiptTemplate(template); setStandardReceipt(false); setActiveTab('detail'); }}
                onPrint={() => reportApi.printVoucher(doc.id, isReceipt ? '01-VT' : '02-VT', doc.docNo).catch((e) => message.error(e.message))} />
              {doc?.transferStatus && <TransferStatusTag status={doc.transferStatus} />}
              {doc && (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  v{doc.version}
                  {doc.postingCount > 0 ? ` · Ghi sổ lần ${doc.postingCount}` : ''}
                </Typography.Text>
              )}
            </Space>
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: 11, color: '#888', fontWeight: 400 }}>
                Tổng tiền
              </div>
              <div style={{ fontSize: 20, fontWeight: 700, color: '#1677ff', lineHeight: 1.1 }}>{fmtMoney(totalAmount)} đ</div>
            </div>
          </div>
        }
        footer={activeId && (docQuery.isLoading || docQuery.isError) ? null : footer}
      >
        {activeId && docQuery.isError ? (
          <Alert type="error" showIcon message={docQuery.error?.message || 'Không tải được chứng từ.'} />
        ) : activeId && docQuery.isLoading ? (
          <div style={{ textAlign: 'center', padding: 48 }}>
            <Spin />
          </div>
        ) : (
          <Tabs
            activeKey={activeTab}
            onChange={setActiveTab}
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
                    {effectiveSourceType && (
                      <Alert
                        type="info"
                        showIcon
                        style={{ marginBottom: 12 }}
                        message={`Liên kết chứng từ gốc: ${effectiveSourceType} ${effectiveSourceDocNo ? `– ${effectiveSourceDocNo}` : `#${effectiveSourceId}`}`}
                      />
                    )}
                    {doc?.receivedDate && (
                      <Alert
                        type={doc.transferStatus === 'discrepancy' ? 'warning' : 'success'}
                        showIcon
                        style={{ marginBottom: 12 }}
                        message={`Đã nhận hàng ngày ${dayjs(doc.receivedDate).format('DD/MM/YYYY')} bởi ${doc.receivedByName ?? ''}`}
                        description={
                          doc.discrepancies?.length ? (
                            <Space direction="vertical" size={4}>
                              {doc.discrepancies.map((d) => (
                                <span key={d.id}>
                                  Biên bản <b>{d.docNo}</b> ({d.itemCode}): Xuất {fmtQty(d.shippedBaseQty)}, Thực nhận {fmtQty(d.receivedBaseQty)}, Chênh lệch{' '}
                                  <b>{fmtQty(d.diffBaseQty)}</b> –{' '}
                                  <Tag color={d.status === 'resolved' ? 'green' : d.status === 'in_progress' ? 'processing' : 'red'}>
                                    {d.status === 'resolved'
                                      ? `Đã xử lý${d.resolutionDocNo ? ` (${d.resolutionDocNo})` : ''}`
                                      : d.status === 'in_progress'
                                        ? `Đang xử lý (${d.resolutionDocNo ?? ''})`
                                        : 'Chờ xử lý'}
                                  </Tag>
                                </span>
                              ))}
                            </Space>
                          ) : null
                        }
                      />
                    )}
                    {doc?.adjustedDocument && (
                      <Alert
                        type="info"
                        showIcon
                        style={{ marginBottom: 12 }}
                        message={
                          <span>
                            Phiếu điều chỉnh cho chứng từ:{' '}
                            <Button type="link" size="small" style={{ padding: 0 }} onClick={() => setActiveId(doc.adjustedDocument.id)}>
                              {doc.adjustedDocument.docNo}
                            </Button>{' '}
                            (Ngày HT: {dayjs(doc.adjustedDocument.postingDate).format('DD/MM/YYYY')})
                          </span>
                        }
                      />
                    )}
                    {doc?.adjustmentDocuments?.length > 0 && (
                      <Alert
                        type="warning"
                        showIcon
                        style={{ marginBottom: 12 }}
                        message={`Chứng từ này có ${doc.adjustmentDocuments.length} phiếu điều chỉnh liên kết`}
                        description={
                          <Space wrap>
                            {doc.adjustmentDocuments.map((a) => (
                              <Button key={a.id} size="small" onClick={() => setActiveId(a.id)}>
                                {a.docNo} ({DOC_STATUS[a.status]?.label ?? a.status})
                              </Button>
                            ))}
                          </Space>
                        }
                      />
                    )}
                    {doc?.importRun && (
                      <Alert
                        type="info"
                        showIcon
                        style={{ marginBottom: 12 }}
                        message={
                          <Space>
                            <span>
                              Sinh từ nhập Excel: <b>{doc.importRun.originalName}</b> ({doc.importRun.totalRows} dòng)
                            </span>
                            <Button
                              size="small"
                              icon={<FileExcelOutlined />}
                              onClick={() => inventoryApi.downloadImportFile(doc.id, doc.importRun.originalName).catch((e) => message.error(e.message))}
                            >
                              Tải file Excel gốc
                            </Button>
                          </Space>
                        }
                      />
                    )}

                    {doc && ['purchase', 'supplier_return'].includes(doc.reason) && (
                      <div
                        style={{
                          background: '#f6faff',
                          border: '1px solid #d6e4ff',
                          borderRadius: 6,
                          padding: '8px 12px',
                          marginBottom: 12,
                          display: 'flex',
                          flexWrap: 'wrap',
                          gap: 18,
                          fontSize: 13,
                        }}
                      >
                        <span>
                          <Typography.Text type="secondary">Nhà cung cấp: </Typography.Text>
                          <b>{doc.partnerCode ? `${doc.partnerCode} – ${doc.partnerName}` : '—'}</b>
                        </span>
                        {doc.partnerAddress && (
                          <span>
                            <Typography.Text type="secondary">Địa chỉ: </Typography.Text>
                            {doc.partnerAddress}
                          </span>
                        )}
                        {doc.purchaserName && (
                          <span>
                            <Typography.Text type="secondary">Nhân viên mua hàng: </Typography.Text>
                            <b>{doc.purchaserName}</b>
                          </span>
                        )}
                        <span>
                          <Typography.Text type="secondary">Số hóa đơn: </Typography.Text>
                          <b>{doc.linkedInvoiceNos?.length ? doc.linkedInvoiceNos.join(', ') : 'Chưa gắn hóa đơn'}</b>
                        </span>
                      </div>
                    )}

                    <ConfigProvider componentDisabled={!editing}>
                      <Row gutter={12}>
                        <Col span={4}>
                          <Form.Item name="docDate" label="Ngày chứng từ" rules={[{ required: true, message: 'Chọn ngày.' }]}>
                            <DatePicker placeholder="Chọn ngày chứng từ (dd/mm/yyyy)"
                              format="DD/MM/YYYY"
                              style={{ width: '100%' }}
                              onChange={(d) => {
                                const curPost = form.getFieldValue('postingDate');
                                if (d && (!curPost || curPost.isBefore(d, 'day'))) {
                                  form.setFieldValue('postingDate', d);
                                }
                              }}
                            />
                          </Form.Item>
                        </Col>
                        <Col span={4}>
                          <Form.Item name="postingDate" label="Ngày hạch toán" rules={[{ required: true, message: 'Chọn ngày.' }]}>
                            <DatePicker placeholder="Chọn ngày hạch toán (dd/mm/yyyy)" format="DD/MM/YYYY" style={{ width: '100%' }} />
                          </Form.Item>
                        </Col>
                        <Col span={5}>
                          <Form.Item
                            name="warehouseId"
                            label={effectiveType === 'CK' && selectedReason === 'transfer' ? 'Kho đi' : 'Kho'}
                            rules={[{ required: true, message: 'Chọn kho.' }]}
                          >
                            <Select
                              showSearch
                              optionFilterProp="label"
                              placeholder="Chọn kho"
                              options={(warehousesMineQ.data ?? [])
                                .filter((w) => w.status === 'active')
                                .map((w) => ({ value: w.id, label: `${w.code} – ${w.name}` }))}
                              onChange={() => {
                                setLines((prev) => prev.map((l) => ({ ...l, binId: null, destBinId: null })));
                                form.setFieldValue('adjustedDocumentId', undefined);
                                form.setFieldValue('disposalOrigin', undefined);
                              }}
                            />
                          </Form.Item>
                        </Col>
                        {effectiveType === 'CK' && selectedReason === 'transfer' && (
                          <Col span={6}>
                            <Form.Item name="destWarehouseId" label="Kho đến" rules={[{ required: true, message: 'Chọn kho đến.' }]}>
                              <Select
                                showSearch
                                optionFilterProp="label"
                                placeholder="Chọn kho đến"
                                onChange={() => form.setFieldValue('disposalOrigin', undefined)}
                                options={(warehousesAllQ.data ?? [])
                                  .filter((w) => w.id !== selectedWarehouseId)
                                  .map((w) => ({ value: w.id, label: `${w.code} – ${w.name}` }))}
                              />
                            </Form.Item>
                          </Col>
                        )}
                        {effectiveType === 'CK' && selectedReason === 'transfer' && (
                          <Col span={24}>
                            <Form.Item
                              name="inspectionResult"
                              label="Kết quả kiểm tra chất lượng (bắt buộc nếu chuyển từ Kho xử lý về kho thường)"
                            >
                              <Input placeholder="VD: Đạt kiểm tra QC theo biên bản số BB-QC-01 (đính kèm biên bản nếu có)" />
                            </Form.Item>
                          </Col>
                        )}
                        {(effectiveType === 'NK' || effectiveType === 'XK') && !(needsProductionOrder && !effectiveSourceType) && (
                          <Col span={6}>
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

                      <Row gutter={12}>
                        {(effectiveType === 'NK' || effectiveType === 'XK' || effectiveType === 'DK') && (
                          <>
                            <Col span={5}>
                              <Form.Item name="contactPartnerId" label={`Mã ${contactLabel.toLowerCase()}`}>
                                <Select
                                  allowClear
                                  showSearch
                                  optionFilterProp="label"
                                  placeholder="Chọn đối tượng (tùy chọn)"
                                  options={allPartnerOptions}
                                  onChange={(val) => {
                                    const found = allPartnerOptions.find((x) => x.value === val);
                                    if (found) form.setFieldValue('contactName', found.rawName);
                                  }}
                                />
                              </Form.Item>
                            </Col>
                            <Col span={5}>
                              <Form.Item name="contactName" label={`Tên ${contactLabel.toLowerCase()}`}>
                                <Input placeholder="Nhập tên hoặc tự điền" />
                              </Form.Item>
                            </Col>
                          </>
                        )}
                        {showSourceNumber && <Col span={4}>
                          <Form.Item name="externalDocNo" label="Theo chứng từ số">
                            <Input placeholder="Số HĐ / phiếu giao" maxLength={100} />
                          </Form.Item>
                        </Col>}
                        <Col span={4}>
                          <Form.Item name="externalDocDate" label="Ngày CT ngoài">
                            <DatePicker placeholder="Chọn ngày CT ngoài (dd/mm/yyyy)" format="DD/MM/YYYY" style={{ width: '100%' }} />
                          </Form.Item>
                        </Col>
                        <Col span={3}>
                          <Form.Item name="attachedDocCount" label="Kèm theo (CT gốc)">
                            <InputNumber placeholder="Nhập kèm theo (CT gốc)" min={0} precision={0} style={{ width: '100%' }} />
                          </Form.Item>
                        </Col>
                        {effectiveType !== 'DK' && (
                          <Col span={3}>
                            <Form.Item name="adjustedDocumentId" label="Điều chỉnh cho">
                              <Select
                                allowClear
                                showSearch
                                optionFilterProp="label"
                                placeholder="Phiếu đã GS"
                                disabled={!editing || !selectedWarehouseId}
                                options={(adjustableDocsQ.data ?? []).map((d) => ({ value: d.id, label: d.docNo }))}
                              />
                            </Form.Item>
                          </Col>
                        )}
                      </Row>

                      <Form.Item
                        name="note"
                        label={effectiveSourceType ? 'Diễn giải' : 'Diễn giải (bắt buộc khi không có chứng từ gốc)'}
                        rules={effectiveSourceType ? [] : [{ required: true, whitespace: true, message: 'Bắt buộc nhập diễn giải.' }]}
                        style={{ marginBottom: 8 }}
                      >
                        <Input placeholder="Nhập diễn giải lý do lập phiếu" />
                      </Form.Item>
                    </ConfigProvider>

                    <DocumentExtraFields fields={documentFields} disabled={!editing || !isDraft || !isCreator}
                      presentation={receiptLayout?.info} />
                    {activeId && (
                      <div
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          alignItems: 'center',
                          gap: 20,
                          padding: '6px 10px',
                          background: '#fafafa',
                          border: '1px solid #f0f0f0',
                          borderRadius: 6,
                          marginBottom: 10,
                          fontSize: 13,
                        }}
                      >
                        <span>
                          <Typography.Text type="secondary">Kèm theo: </Typography.Text>
                          <b>{doc?.attachedDocCount ?? 0}</b> chứng từ gốc
                        </span>
                        <DocumentReferencesBar docType={effectiveType} docId={activeId} />
                      </div>
                    )}

                    {editing && effectiveType === 'LR' && (
                      <div style={{ background: '#f5f9ff', border: '1px solid #d6e4ff', borderRadius: 6, padding: '8px 12px', marginBottom: 10 }}>
                        <Space wrap>
                          <Typography.Text strong>Gợi ý từ định mức lắp ráp:</Typography.Text>
                          <CatalogItemSelect status="active"
                            placeholder="Chọn thành phẩm bộ"
                            style={{ width: 260 }}
                            value={bomPicker.itemId}
                            onChange={(v) => setBomPicker((p) => ({ ...p, itemId: v }))}
                          />
                          <InputNumber placeholder="Nhập gợi ý từ định mức lắp ráp"
                            min={0.001}
                            value={bomPicker.qty}
                            onChange={(v) => setBomPicker((p) => ({ ...p, qty: v }))}
                            addonBefore="SL bộ"
                            style={{ width: 140 }}
                          />
                          <Button icon={<AppstoreAddOutlined />} onClick={onApplyAssemblyBom} loading={busy}>
                            Điền thành phần
                          </Button>
                        </Space>
                      </div>
                    )}

                    {editing && (
                      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8, gap: 12 }}>
                        <Button icon={<QrcodeOutlined />} onClick={() => setQrPickOpen(true)}>
                          Quét QR điền dòng
                        </Button>
                      </div>
                    )}

                    <Table
                      size="small"
                      rowKey="_key"
                      pagination={
                        lines.length > 20
                          ? { current: linePage, pageSize: 20, onChange: setLinePage, showSizeChanger: false, size: 'small' }
                          : false
                      }
                      scroll={{ x: receiptLayout || lineTable.table.columns.length ? 'max-content' : 1100 }}
                      dataSource={lines}
                      columns={lineColumns}
                      summary={() => (
                        <Table.Summary.Row>
                          <Table.Summary.Cell index={0} colSpan={lineColumns.length - (editing ? 2 : 1)}>
                            <b>Tổng cộng ({lines.length} dòng)</b>
                          </Table.Summary.Cell>
                          <Table.Summary.Cell index={1} align="right">
                            <b>{fmtMoney(totalAmount)} đ</b>
                          </Table.Summary.Cell>
                          {editing && <Table.Summary.Cell index={2} />}
                        </Table.Summary.Row>
                      )}
                    />

                    <div
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        marginTop: 8,
                        gap: 8,
                      }}
                    >
                      <Typography.Text type="secondary" style={{ fontSize: 13 }}>
                        Tổng số: <b>{lines.length}</b> bản ghi
                      </Typography.Text>
                      {editing && (
                        <Space>
                          <Button
                            size="small"
                            icon={<PlusOutlined />}
                            onClick={() => setLines((prev) => [...prev, blankLine({ lineRole: effectiveType === 'LR' ? 'component' : null })])}
                          >
                            Thêm dòng
                          </Button>
                          {!isReceipt && <AddDocumentLineColumn controller={lineTable} hideTrigger />}
                          <Button
                            size="small"
                            danger
                            icon={<DeleteOutlined />}
                            disabled={lines.length === 0}
                            onClick={() => {
                              modal.confirm({
                                title: 'Xóa hết các dòng hàng?',
                                content: 'Toàn bộ dòng hàng đang nhập trên phiếu sẽ được xóa để nhập lại từ đầu.',
                                okText: 'Xóa hết',
                                okButtonProps: { danger: true },
                                cancelText: 'Hủy',
                                onOk: () => {
                                  setLines([blankLine({ lineRole: effectiveType === 'LR' ? 'component' : null })]);
                                  setLinePage(1);
                                },
                              });
                            }}
                          >
                            Xóa hết dòng
                          </Button>
                        </Space>
                      )}
                    </div>

                    {doc?.docType === 'XK' && ['sales', 'production_material'].includes(doc.reason) && doc.sourceId && (
                      <PickingPanel key={doc.id} id={doc.id} version={doc.version} />
                    )}
                    {doc && (
                      <>
                        <div ref={attachmentsRef} />
                        <Divider orientation="left" style={{ margin: '16px 0 8px' }}>
                          <Space>
                            <PaperClipOutlined />
                            <span>Đính kèm ({doc.attachments?.length ?? 0})</span>
                          </Space>
                        </Divider>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            Hỗ trợ PDF, JPG, PNG, XLSX, DOCX (tối đa 5 MB/tệp). Phiếu đã ghi sổ chỉ được thêm, không được xóa tệp.
                          </Typography.Text>
                          {canAddInventoryAttachment(doc, user?.id, can) && (
                            <Upload accept=".pdf,.jpg,.jpeg,.png,.xlsx,.docx" showUploadList={false} beforeUpload={onUploadAttachment} disabled={busy}>
                              <Button size="small" icon={<UploadOutlined />} loading={busy}>
                                Thêm tệp đính kèm
                              </Button>
                            </Upload>
                          )}
                        </div>
                        {doc.attachments?.length > 0 && (
                          <List
                            size="small"
                            bordered
                            dataSource={doc.attachments}
                            renderItem={(att) => (
                              <List.Item
                                actions={[
                                  <Button
                                    key="dl"
                                    type="link"
                                    size="small"
                                    icon={<DownloadOutlined />}
                                    onClick={() => inventoryApi.downloadAttachment(doc.id, att.id, att.originalName).catch((e) => message.error(e.message))}
                                  >
                                    Tải về
                                  </Button>,
                                  !isPosted && doc.status !== 'cancelled' && isCreator && can(effectiveCfg.fn, 'update') && (
                                    <Button key="del" type="link" danger size="small" icon={<DeleteOutlined />} onClick={() => onDeleteAttachment(att)}>
                                      Gỡ tệp
                                    </Button>
                                  ),
                                ].filter(Boolean)}
                              >
                                <Space>
                                  <PaperClipOutlined />
                                  <span>{att.originalName}</span>
                                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                                    ({(att.fileSize / 1024).toFixed(1)} KB · {att.uploadedByName} · {dayjs(att.uploadedAt).format('DD/MM/YYYY HH:mm')})
                                  </Typography.Text>
                                </Space>
                              </List.Item>
                            )}
                          />
                        )}
                      </>
                    )}
                  </>
                ),
              },
              {
                key: 'history',
                label: 'Lịch sử chứng từ',
                disabled: !doc,
                children: doc && <DocumentHistoryTab doc={doc} />,
              },
            ]}
          />
        )}
      </Modal>

      {/* Hộp thoại nhận hàng chuyển kho (bước 2) */}
      <Modal
        open={receiveModal.open}
        title={`Nhận hàng chuyển kho ${doc?.docNo ?? ''} tại ${doc?.destWarehouseCode ?? ''}`}
        width={820}
        okText="Xác nhận nhận hàng"
        okButtonProps={{ loading: busy }}
        cancelText="Đóng"
        onCancel={() => setReceiveModal((p) => ({ ...p, open: false }))}
        onOk={onConfirmReceive}
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="Nếu số lượng thực nhận khác số lượng xuất đi, hệ thống sẽ tự tạo Biên bản chênh lệch để xử lý."
        />
        <Row gutter={12} style={{ marginBottom: 12 }}>
          <Col span={8}>
            <Typography.Text strong>Ngày nhận *</Typography.Text>
            <DatePicker placeholder="Chọn ngày nhận (dd/mm/yyyy)"
              format="DD/MM/YYYY"
              style={{ width: '100%', marginTop: 4 }}
              value={receiveModal.receivedDate}
              onChange={(d) => setReceiveModal((p) => ({ ...p, receivedDate: d }))}
            />
          </Col>
          <Col span={16}>
            <Typography.Text strong>Ghi chú nhận hàng</Typography.Text>
            <Input
              style={{ marginTop: 4 }}
              value={receiveModal.note}
              onChange={(e) => setReceiveModal((p) => ({ ...p, note: e.target.value }))}
              placeholder="Ghi chú khi nhận (tùy chọn)"
            />
          </Col>
        </Row>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            Chọn ô kho đến theo POG hoặc bấm quét QR ô vị trí (LOC:) trên kệ nhận:
          </Typography.Text>
          <Button
            size="small"
            type="primary"
            icon={<QrcodeOutlined />}
            onClick={() => setReceiveQrState({ open: true, targetIdx: null })}
          >
            Quét QR chọn ô nhận
          </Button>
        </div>
        <Table
          size="small"
          rowKey="lineId"
          pagination={false}
          dataSource={receiveModal.rows}
          columns={[
            { title: 'Mặt hàng', render: (_, r) => `${r.itemCode} – ${r.itemName}` },
            { title: 'Lô', dataIndex: 'lotNo', width: 110, render: (v) => v ?? '—' },
            { title: 'SL xuất đi', width: 100, align: 'right', render: (_, r) => `${fmtQty(r.shippedQty)} ${r.unitCode}` },
            {
              title: 'SL thực nhận *',
              width: 125,
              render: (_, r, idx) => (
                <InputNumber placeholder="Nhập sL thực nhận"
                  min={0}
                  style={{ width: '100%' }}
                  value={r.receivedQty}
                  onChange={(v) =>
                    setReceiveModal((p) => ({
                      ...p,
                      rows: p.rows.map((row, i) => (i === idx ? { ...row, receivedQty: v } : row)),
                    }))
                  }
                />
              ),
            },
            {
              title: 'Ô đến *',
              width: 270,
              render: (_, r, idx) => (
                <Space.Compact style={{ width: '100%' }}>
                  <PogBinSelect
                    warehouseId={doc?.destWarehouseId}
                    itemId={r.itemId}
                    mode="inbound"
                    placeholder="Chọn ô kho đến"
                    style={{ width: '100%' }}
                    value={r.destBinId}
                    fallbackBins={destBinsQ.data ?? []}
                    onChange={(v) =>
                      setReceiveModal((p) => ({
                        ...p,
                        rows: p.rows.map((row, i) => (i === idx ? { ...row, destBinId: v } : row)),
                      }))
                    }
                  />
                  <Tooltip title="Quét QR chọn ô nhận cho dòng này">
                    <Button
                      icon={<QrcodeOutlined />}
                      onClick={() => setReceiveQrState({ open: true, targetIdx: idx })}
                    />
                  </Tooltip>
                </Space.Compact>
              ),
            },
          ]}
        />
      </Modal>

      <Modal
        open={reasonModal.open}
        title={reasonModal.title}
        okText="Xác nhận"
        okButtonProps={{ danger: true, loading: busy }}
        cancelText="Đóng"
        onCancel={() => setReasonModal({ open: false, action: null, title: '', desc: '', text: '' })}
        onOk={onConfirmReasonAction}
      >
        <Typography.Paragraph>{reasonModal.desc}</Typography.Paragraph>
        <Input.TextArea
          rows={3}
          value={reasonModal.text}
          onChange={(e) => setReasonModal((prev) => ({ ...prev, text: e.target.value }))}
          placeholder="Nhập lý do..."
        />
      </Modal>

      {returnModal.open && (
        <InventoryDocModal
          docType={returnModal.docType}
          docId={null}
          initialValues={returnModal.initialValues}
          open={returnModal.open}
          onClose={() => setReturnModal({ open: false, docType: 'XK', initialValues: null })}
          onChanged={() => notifyAndRefresh(doc)}
        />
      )}

      <QrScannerModal
        open={qrPickOpen}
        onClose={() => setQrPickOpen(false)}
        mode="pick"
        contextType={effectiveType === 'NK' || effectiveType === 'DK' ? 'putaway' : effectiveType === 'CK' ? 'relocate' : 'picking'}
        contextId={doc?.id ?? null}
        title="Quét QR điền nhanh dòng phiếu kho"
        hint="Quét mã Mặt hàng (ITM:), Lô hàng (LOT:) hoặc Ô vị trí (LOC:) bằng Webcam hoặc tệp ảnh QR. Các ràng buộc POG, sức chứa và bảo quản vẫn được kiểm tra chặt khi lưu/ghi sổ."
        onResolved={onQrPickResolved}
      />

      <QrScannerModal
        open={receiveQrState.open}
        onClose={() => setReceiveQrState({ open: false, targetIdx: null })}
        mode="pick"
        contextType="receive"
        contextId={doc?.id ?? null}
        title={`Quét QR chọn ô kho đến (${doc?.destWarehouseCode ?? ''})`}
        hint="Quét mã Ô vị trí (LOC:) thuộc kho đến bằng Webcam hoặc tệp ảnh QR để điền nhanh ô nhận hàng."
        onResolved={onReceiveQrResolved}
      />
    </>
  );
}
