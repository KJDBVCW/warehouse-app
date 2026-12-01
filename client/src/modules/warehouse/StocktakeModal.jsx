import { approvalSummary } from '../../components/approvalSummary.js';
import { DocumentExtraFields, useDocumentExtraFields } from '../../components/DocumentExtraFields.jsx';
import ReceiptTemplateMenu from './ReceiptTemplateMenu.jsx';
import useVoucherTemplate from './useVoucherTemplate.js';
import { arrangeVoucherDetails } from './receiptLayout.js';
import CatalogItemSelect from '../../components/CatalogItemSelect.jsx';
import { useEffect, useMemo, useRef, useState } from 'react';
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
  Row,
  Select,
  Space,
  Spin,
  Table,
  Tabs,
  Tag,
  Typography,
  Upload,
} from 'antd';
import {
  CheckOutlined,
  CloseOutlined,
  DownloadOutlined,
  FileExcelOutlined,
  PlusOutlined,
  QrcodeOutlined,
  SaveOutlined,
  SendOutlined,
  StopOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { catalogApi } from '../../api/catalog.js';
import { layoutApi } from '../../api/layout.js';
import { AUDIT_ACTION_LABELS, STOCKTAKE_SCOPES, fmtMoney, inventoryApi, stocktakeApi } from '../../api/inventory.js';
import { fmtQty } from '../../components/catalog.jsx';
import QrScannerModal from '../../components/QrScannerModal.jsx';
import { useAuth } from '../../auth/AuthContext.jsx';
import { useCan } from '../../auth/usePermission.js';
import { DocumentReferencesBar } from '../../components/ReferenceLinks.jsx';
import StocktakeRoundsPanel from './StocktakeRoundsPanel.jsx';
import InventoryDocModal, { DocStatusTag } from './InventoryDocModal.jsx';

export default function StocktakeModal({ stocktakeId, open, onClose, onChanged }) {
  const { message } = App.useApp();
  const { user } = useAuth();
  const { can } = useCan();
  const qc = useQueryClient();
  const [form] = Form.useForm();

  const [activeId, setActiveId] = useState(stocktakeId);
  const documentFields = useDocumentExtraFields('KK', activeId, open);
  const voucher = useVoucherTemplate({ docType: 'KK', documentId: activeId, open, definitions: documentFields.definitions });
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState([]);
  const [approveComment, setApproveComment] = useState('');
  const [reasonModal, setReasonModal] = useState({ open: false, action: null, title: '', desc: '', text: '' });
  const [addRowModal, setAddRowModal] = useState({ open: false, binId: null, itemId: null, lotId: null, countedQty: 0 });
  const [addRowLots, setAddRowLots] = useState([]);
  const [importModal, setImportModal] = useState({ open: false, file: null, result: null });
  const [adjDocModal, setAdjDocModal] = useState({ open: false, docType: 'NK', docId: null });
  const [qrCountOpen, setQrCountOpen] = useState(false);
  const [qrFilterBin, setQrFilterBin] = useState(null); // { id, code }
  const [highlightedRowKey, setHighlightedRowKey] = useState(null);
  const countInputRefs = useRef({});

  useEffect(() => {
    setActiveId(stocktakeId);
    setApproveComment('');
    setQrFilterBin(null);
    setHighlightedRowKey(null);
    if (!stocktakeId && open) {
      const now = dayjs();
      form.setFieldsValue({
        docDate: now,
        postingDate: now,
        warehouseId: undefined,
        scopeType: 'warehouse',
        scopeId: undefined,
        twoRounds: false,
        note: '',
      });
      setRows([]);
    }
  }, [stocktakeId, open, form]);

  const stQ = useQuery({
    queryKey: ['stocktake', activeId],
    queryFn: () => stocktakeApi.get(activeId),
    enabled: open && !!activeId,
  });
  const st = activeId ? stQ.data : null;

  const histQ = useQuery({
    queryKey: ['stocktake-history', activeId, st?.version],
    queryFn: () => stocktakeApi.history(activeId),
    enabled: open && !!activeId,
  });

  const warehousesQ = useQuery({
    queryKey: ['warehouses-mine'],
    queryFn: () => catalogApi.warehouses({ mine: true }),
    enabled: open,
  });
  const selectedWhId = Form.useWatch('warehouseId', form) ?? st?.warehouseId;
  const selectedScopeType = Form.useWatch('scopeType', form) ?? st?.scopeType ?? 'warehouse';

  const groupsQ = useQuery({
    queryKey: ['item-groups'],
    queryFn: catalogApi.groups,
    enabled: open && selectedScopeType === 'item_group',
  });
  const whTreeQ = useQuery({
    queryKey: ['wh-tree', selectedWhId],
    queryFn: () => catalogApi.warehouseTree(selectedWhId),
    enabled: open && !!selectedWhId && selectedScopeType === 'zone',
  });
  const binsQ = useQuery({
    queryKey: ['bins-wh', selectedWhId],
    queryFn: () => catalogApi.bins({ warehouseId: selectedWhId, status: 'active' }),
    enabled: open && !!selectedWhId,
  });

  useEffect(() => {
    if (!open || !st) return;
    form.setFieldsValue({
      docDate: dayjs(st.docDate),
      postingDate: dayjs(st.postingDate),
      warehouseId: st.warehouseId,
      scopeType: st.scopeType,
      scopeId: st.scopeId ?? undefined,
      twoRounds: st.twoRounds,
      note: st.note,
    });
    setRows(
      (st.lines ?? []).map((l) => ({
        ...l,
        _key: `${l.binId}|${l.itemId}|${l.lotId ?? 0}`,
      })),
    );
  }, [st, open, form]);

  const scopeOptions = useMemo(() => {
    if (selectedScopeType === 'item_group') {
      return (groupsQ.data ?? []).filter((g) => g.status === 'active').map((g) => ({ value: g.id, label: `${g.code} – ${g.name}` }));
    }
    if (selectedScopeType === 'zone') {
      return (whTreeQ.data?.zones ?? []).filter((z) => z.status === 'active').map((z) => ({ value: z.id, label: `${z.code} – ${z.name}` }));
    }
    if (selectedScopeType === 'bin') {
      return (binsQ.data ?? []).map((b) => ({ value: b.id, label: `${b.code} (khu ${b.zoneCode})` }));
    }
    return [];
  }, [selectedScopeType, groupsQ.data, whTreeQ.data, binsQ.data]);

  const notifyAndRefresh = (updated) => {
    if (updated?.id) setActiveId(updated.id);
    qc.invalidateQueries({ queryKey: ['stocktake'] });
    qc.invalidateQueries({ queryKey: ['stocktakes'] });
    qc.invalidateQueries({ queryKey: ['stocktake-history'] });
    qc.invalidateQueries({ queryKey: ['pending-approvals'] });
    onChanged?.(updated);
  };

  const saveHeader = async () => {
    let vals;
    try {
      vals = await form.validateFields();
    } catch {
      return null;
    }
    const payload = {
      docDate: vals.docDate.format('YYYY-MM-DD'),
      postingDate: (vals.postingDate ?? vals.docDate).format('YYYY-MM-DD'),
      warehouseId: vals.warehouseId,
      scopeType: vals.scopeType,
      scopeId: vals.scopeType === 'warehouse' ? null : vals.scopeId,
      twoRounds: !!vals.twoRounds,
      note: vals.note,
      ...(st ? { version: st.version } : {}),
    };
    setBusy(true);
    try {
      const withFields = { ...payload, extraFields: documentFields.payload };
      const saved = activeId ? await stocktakeApi.update(activeId, withFields) : await stocktakeApi.create(withFields);
      documentFields.saved();
      message.success(activeId ? `Đã cập nhật ${saved.docNo}.` : `Đã tạo phiếu kiểm kê ${saved.docNo}.`);
      notifyAndRefresh(saved);
      return saved;
    } catch (err) {
      message.error(err.details?.length ? err.details.map((d) => d.message).join(' | ') : err.message);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const runAction = async (fn, okMsg) => {
    setBusy(true);
    try {
      const updated = await fn();
      message.success(okMsg);
      notifyAndRefresh(updated);
      return updated;
    } catch (err) {
      message.error(err.details?.length ? err.details.map((d) => d.message).join(' | ') : err.message);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const onSnapshot = async () => {
    let cur = st;
    if (!cur) {
      cur = await saveHeader();
      if (!cur) return;
    }
    await runAction(() => stocktakeApi.snapshot(cur.id, { version: cur.version }), `Đã chụp tồn sổ sách cho ${cur.docNo}.`);
  };

  const onSaveCounts = async () => {
    if (!rows.length) {
      message.warning('Chưa có dòng số đếm nào để lưu.');
      return null;
    }
    return runAction(
      () =>
        stocktakeApi.updateCounts(st.id, {
          version: st.version,
          lines: rows.map((r) => ({
            lineId: r.id ?? null,
            binId: r.binId,
            itemId: r.itemId,
            lotId: r.lotId ?? null,
            countedQty: Number(r.countedQty ?? 0),
            reason: r.reason ?? '',
            resolution: r.resolution ?? '',
          })),
        }),
      `Đã lưu số đếm thực tế cho ${st.docNo}.`,
    );
  };

  const onSubmit = async () => {
    const saved = await onSaveCounts();
    if (!saved) return;
    await runAction(() => stocktakeApi.submit(saved.id, { version: saved.version }), `Đã gửi duyệt phiếu kiểm kê ${saved.docNo}.`);
  };

  const onApprove = async () => {
    await runAction(
      () => stocktakeApi.approve(st.id, { version: st.version, comment: approveComment }),
      `Đã duyệt cấp ${st.pendingLevel}${st.isFinalApproval ? ' và ghi sổ điều chỉnh' : ''} ${st.docNo}.`,
    );
    setApproveComment('');
  };

  const onQrCountResolved = async (res) => {
    if (!st) return;
    if (res.type === 'bin' && res.detail?.binId) {
      if (res.detail.warehouseId !== st.warehouseId) {
        message.error(`Ô ${res.detail.binCode} thuộc kho ${res.detail.warehouseCode}, không khớp kho đang kiểm kê.`);
        return;
      }
      setQrFilterBin({ id: res.detail.binId, code: res.detail.binCode });
      setHighlightedRowKey(null);
      const inBin = rows.filter((r) => r.binId === res.detail.binId);
      if (inBin.length) {
        message.success(`Đã lọc ô ${res.detail.binCode} (${inBin.length} dòng cần đếm).`);
      } else {
        message.info(`Ô ${res.detail.binCode} không có tồn sổ sách — bạn có thể bấm "Thêm dòng phát hiện" nếu thấy hàng thực tế.`);
      }
      return;
    }

    if ((res.type === 'item' || res.type === 'lot') && res.detail?.itemId) {
      const targetItemId = res.detail.itemId;
      const targetLotId = res.type === 'lot' ? res.detail.lotId : null;
      const pool = qrFilterBin ? rows.filter((r) => r.binId === qrFilterBin.id) : rows;
      const matched =
        pool.find((r) => r.itemId === targetItemId && (targetLotId == null || r.lotId === targetLotId)) ??
        rows.find((r) => r.itemId === targetItemId && (targetLotId == null || r.lotId === targetLotId));

      if (matched) {
        if (qrFilterBin && matched.binId !== qrFilterBin.id) {
          setQrFilterBin({ id: matched.binId, code: matched.binCode });
        }
        setHighlightedRowKey(matched._key);
        setTimeout(() => {
          const inputEl = countInputRefs.current[matched._key];
          if (inputEl?.focus) inputEl.focus();
        }, 80);
        message.success(`Đã nhảy tới dòng: Ô ${matched.binCode} · ${matched.itemCode}${matched.lotNo ? ` (lô ${matched.lotNo})` : ''}. Nhập SL thực tế!`);
      } else {
        // Không có trong sổ sách → mở sẵn hộp thoại Thêm dòng phát hiện ngoài sổ
        setAddRowModal({
          open: true,
          binId: qrFilterBin?.id ?? null,
          itemId: targetItemId,
          lotId: targetLotId,
          countedQty: 1,
        });
        if (targetItemId) {
          inventoryApi.lotsForSelect(targetItemId).then(setAddRowLots).catch(() => setAddRowLots([]));
        }
        message.info(`Không có dòng ${res.detail.itemCode} trong sổ sách — đã mở sẵn biểu mẫu "Thêm dòng phát hiện".`);
      }
      return;
    }

    message.info(`Quét kiểm kê hỗ trợ mã Ô (LOC:), Mặt hàng (ITM:) hoặc Lô (LOT:).`);
  };

  const visibleRows = useMemo(
    () => (qrFilterBin ? rows.filter((r) => r.binId === qrFilterBin.id) : rows),
    [rows, qrFilterBin],
  );

  const onConfirmReason = async () => {
    const txt = reasonModal.text.trim();
    if (!txt) {
      message.error('Bắt buộc nhập lý do.');
      return;
    }
    let res;
    if (reasonModal.action === 'reject') {
      res = await runAction(() => stocktakeApi.reject(st.id, { version: st.version, comment: txt }), `Đã từ chối ${st.docNo} về Đang kiểm kê.`);
    } else if (reasonModal.action === 'cancel') {
      res = await runAction(() => stocktakeApi.cancel(st.id, { version: st.version, comment: txt }), `Đã hủy ${st.docNo}.`);
    }
    if (res) setReasonModal({ open: false, action: null, title: '', desc: '', text: '' });
  };

  const onAddExtraRow = () => {
    if (!addRowModal.binId || !addRowModal.itemId) {
      message.error('Chọn ô và mặt hàng.');
      return;
    }
    const bin = (binsQ.data ?? []).find((b) => b.id === addRowModal.binId);
    const item = addRowModal.item;
    const lot = addRowLots.find((l) => l.id === addRowModal.lotId);
    const key = `${addRowModal.binId}|${addRowModal.itemId}|${addRowModal.lotId ?? 0}`;
    if (rows.some((r) => r._key === key)) {
      message.warning('Dòng (Ô + Hàng + Lô) này đã có trong bảng.');
      return;
    }
    setRows((prev) => [
      ...prev,
      {
        _key: key,
        binId: bin.id,
        binCode: bin.code,
        zoneCode: bin.zoneCode,
        itemId: item.id,
        itemCode: item.code,
        itemName: item.name,
        baseUnitCode: item.baseUnitCode,
        lotId: lot?.id ?? null,
        lotNo: lot?.lotNo ?? null,
        bookQty: 0,
        countedQty: Number(addRowModal.countedQty ?? 0),
        diffQty: Number(addRowModal.countedQty ?? 0),
        unitCost: item.plannedCost ?? 0,
        diffValue: Math.round(Number(addRowModal.countedQty ?? 0) * (item.plannedCost ?? 0)),
        reason: '',
        resolution: '',
      },
    ]);
    setAddRowModal({ open: false, binId: null, itemId: null, lotId: null, countedQty: 0 });
  };

  const onValidateExcel = async (file) => {
    setBusy(true);
    try {
      const res = await stocktakeApi.validateCountsImport(st.id, file);
      setImportModal({ open: true, file, result: res });
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
    return false;
  };

  const onCommitExcel = async () => {
    if (!importModal.file) return;
    setBusy(true);
    try {
      await stocktakeApi.commitCountsImport(st.id, importModal.file);
      message.success('Đã nhập số đếm kiểm kê từ Excel.');
      setImportModal({ open: false, file: null, result: null });
      notifyAndRefresh(st);
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const isDraft = !st || st.status === 'draft';
  const isCounting = st?.status === 'counting';
  const isPending = st && (st.status === 'pending_l1' || st.status === 'pending_l2');
  const isCreator = !st || st.createdBy === user?.id;
  const canEditCounts = isCounting && !st.twoRounds && isCreator && (can('STOCKTAKE', 'update') || can('STOCKTAKE', 'create'));

  const updateRow = (key, patch) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r._key !== key) return r;
        const next = { ...r, ...patch };
        if ('countedQty' in patch) {
          const c = next.countedQty === null || next.countedQty === undefined ? null : Number(next.countedQty);
          next.diffQty = c === null ? 0 : Number((c - next.bookQty).toFixed(3));
          next.diffValue = Math.round(next.diffQty * (next.unitCost ?? 0));
        }
        return next;
      }),
    );
  };

  const footer = (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
      <div>
        {isPending && st.cannotApproveReason && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {st.cannotApproveReason}
          </Typography.Text>
        )}
      </div>
      <Space wrap>
        {isDraft && isCreator && can('STOCKTAKE', activeId ? 'update' : 'create') && (
          <>
            <Button onClick={saveHeader} loading={busy}>
              Lưu Nháp
            </Button>
            <Button type="primary" icon={<SaveOutlined />} onClick={onSnapshot} loading={busy}>
              Chụp tồn sổ sách
            </Button>
          </>
        )}
        {canEditCounts && (
          <>
            <Button icon={<SaveOutlined />} onClick={onSaveCounts} loading={busy}>
              Lưu số đếm
            </Button>
            <Button type="primary" icon={<SendOutlined />} onClick={onSubmit} loading={busy}>
              Gửi duyệt kiểm kê
            </Button>
          </>
        )}
        {(st?.status === 'draft' || st?.status === 'counting') && isCreator && can('STOCKTAKE', 'cancel') && (
          <Button
            danger
            icon={<StopOutlined />}
            onClick={() =>
              setReasonModal({
                open: true,
                action: 'cancel',
                title: `Hủy phiếu kiểm kê ${st.docNo}`,
                desc: 'Hủy phiếu kiểm kê sẽ gỡ khóa ghi sổ (nếu đang kiểm kê). Bắt buộc nhập lý do hủy:',
                text: '',
              })
            }
          >
            Hủy phiếu
          </Button>
        )}
        {isPending && st.canApproveNow && (
          <>
            <Input
              placeholder="Ý kiến duyệt (tùy chọn)"
              value={approveComment}
              onChange={(e) => setApproveComment(e.target.value)}
              style={{ width: 200 }}
            />
            <Button
              danger
              icon={<CloseOutlined />}
              onClick={() =>
                setReasonModal({
                  open: true,
                  action: 'reject',
                  title: `Từ chối duyệt ${st.docNo}`,
                  desc: 'Phiếu sẽ quay về trạng thái Đang kiểm kê để đếm/chỉnh lại. Bắt buộc nhập lý do:',
                  text: '',
                })
              }
            >
              Từ chối
            </Button>
            <Button type="primary" icon={<CheckOutlined />} onClick={onApprove} loading={busy}>
              {`Duyệt cấp ${st.pendingLevel}${st.isFinalApproval ? ' & tự ghi sổ điều chỉnh' : ''}`}
            </Button>
          </>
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
        width={1220}
        destroyOnClose
        title={
          <Space wrap className="warehouse-voucher-controls">
            <span>Phiếu kiểm kê kho</span>
            {st && <Tag color="blue">{st.docNo}</Tag>}
            {st && <DocStatusTag status={st.status} />}
            <ReceiptTemplateMenu key={activeId ?? 'new'} {...voucher.menu} documentLabel="phiếu kiểm kê" />
            {st && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                v{st.version}
              </Typography.Text>
            )}
          </Space>
        }
        footer={activeId && (stQ.isLoading || stQ.isError) ? null : footer}
      >
        {activeId && stQ.isError ? (
          <Alert type="error" showIcon message={stQ.error?.message || 'Không tải được chứng từ.'} />
        ) : activeId && stQ.isLoading ? (
          <div style={{ textAlign: 'center', padding: 48 }}>
            <Spin />
          </div>
        ) : (
          <Tabs
            activeKey={voucher.activeTab}
            onChange={voucher.setActiveTab}
            items={[
              {
                key: 'detail',
                label: 'Nội dung & Số đếm kiểm kê',
                children: (
                  <>
                    {(isCounting || isPending) && (
                      <Alert
                        type="warning"
                        showIcon
                        style={{ marginBottom: 12 }}
                        message={`Đang khóa ghi sổ trong phạm vi "${st.scopeLabel}" với mọi phiếu có ngày hạch toán ≤ ${dayjs(st.postingDate).format('DD/MM/YYYY')} (BR-K1).`}
                      />
                    )}
                    {st?.status === 'posted' && (st.surplusDocId || st.shortageDocId) && (
                      <Alert
                        type="success"
                        showIcon
                        style={{ marginBottom: 12 }}
                        message="Đã tự sinh và ghi sổ chứng từ điều chỉnh kiểm kê:"
                        description={
                          <Space>
                            {st.surplusDocId && (
                              <Button
                                size="small"
                                onClick={() => setAdjDocModal({ open: true, docType: 'NK', docId: st.surplusDocId })}
                              >
                                Nhập thừa: {st.surplusDocNo}
                              </Button>
                            )}
                            {st.shortageDocId && (
                              <Button
                                size="small"
                                onClick={() => setAdjDocModal({ open: true, docType: 'XK', docId: st.shortageDocId })}
                              >
                                Xuất thiếu: {st.shortageDocNo}
                              </Button>
                            )}
                          </Space>
                        }
                      />
                    )}

                    <Form form={form} layout="vertical" disabled={!isDraft}>
                      <Row gutter={12}>
                        <Col span={4}>
                          <Form.Item name="docDate" label="Ngày chứng từ" rules={[{ required: true }]}>
                            <DatePicker placeholder="Chọn ngày chứng từ (dd/mm/yyyy)"
                              format="DD/MM/YYYY"
                              style={{ width: '100%' }}
                              onChange={(d) => {
                                const cur = form.getFieldValue('postingDate');
                                if (d && (!cur || cur.isBefore(d, 'day'))) form.setFieldValue('postingDate', d);
                              }}
                            />
                          </Form.Item>
                        </Col>
                        <Col span={4}>
                          <Form.Item name="postingDate" label="Thời điểm chốt" rules={[{ required: true }]}>
                            <DatePicker placeholder="Chọn thời điểm chốt (dd/mm/yyyy)" format="DD/MM/YYYY" style={{ width: '100%' }} />
                          </Form.Item>
                        </Col>
                        <Col span={5}>
                          <Form.Item name="warehouseId" label="Kho kiểm kê" rules={[{ required: true, message: 'Chọn kho.' }]}>
                            <Select placeholder="Chọn kho kiểm kê"
                              disabled={!!st?.cyclePlanId}
                              showSearch
                              optionFilterProp="label"
                              options={(warehousesQ.data ?? [])
                                .filter((w) => w.status === 'active')
                                .map((w) => ({ value: w.id, label: `${w.code} – ${w.name}` }))}
                              onChange={() => form.setFieldValue('scopeId', undefined)}
                            />
                          </Form.Item>
                        </Col>
                        <Col span={5}>
                          <Form.Item name="scopeType" label="Phạm vi kiểm kê" rules={[{ required: true }]}>
                            <Select placeholder="Chọn phạm vi kiểm kê"
                              disabled={!!st?.cyclePlanId}
                              options={Object.entries(STOCKTAKE_SCOPES).map(([value, label]) => ({ value, label }))}
                              onChange={() => form.setFieldValue('scopeId', undefined)}
                            />
                          </Form.Item>
                        </Col>
                        {selectedScopeType !== 'warehouse' && (
                          <Col span={6}>
                            <Form.Item name="scopeId" label="Đối tượng phạm vi *" rules={[{ required: true, message: 'Chọn phạm vi.' }]}>
                              <Select placeholder="Chọn đối tượng phạm vi" disabled={!!st?.cyclePlanId} showSearch optionFilterProp="label" options={scopeOptions} />
                            </Form.Item>
                          </Col>
                        )}
                      </Row>
                      <Form.Item name="note" label="Diễn giải *" rules={[{ required: true, whitespace: true, message: 'Bắt buộc nhập diễn giải.' }]}>
                        <Input placeholder="VD: Kiểm kê cuối tháng 06/2026" />
                      </Form.Item>
                      <Form.Item name="twoRounds" valuePropName="checked">
                        <Checkbox title="Chọn áp dụng kiểm kê hai vòng" disabled={!!st?.cyclePlanId}>Áp dụng kiểm kê hai vòng</Checkbox>
                      </Form.Item>
                    </Form>

                    <DocumentExtraFields fields={documentFields} disabled={!isDraft || !isCreator || !can('STOCKTAKE', activeId ? 'update' : 'create')}
                      presentation={voucher.layout?.info} />
                    {activeId && (
                      <div style={{ padding: '6px 10px', background: '#fafafa', border: '1px solid #f0f0f0', borderRadius: 6, marginBottom: 10 }}>
                        <DocumentReferencesBar docType="KK" docId={activeId} />
                      </div>
                    )}

                    {canEditCounts && (
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
                        <Space wrap>
                          <Button type="primary" size="small" icon={<QrcodeOutlined />} onClick={() => setQrCountOpen(true)}>
                            Quét QR đếm nhanh
                          </Button>
                          {qrFilterBin && (
                            <Tag color="blue" closable onClose={() => setQrFilterBin(null)} style={{ margin: 0 }}>
                              Đang lọc ô: <b>{qrFilterBin.code}</b> ({visibleRows.length} dòng)
                            </Tag>
                          )}
                        </Space>
                        <Space wrap>
                          <Button
                            size="small"
                            onClick={() =>
                              setRows((prev) =>
                                prev.map((r) => (r.countedQty === null ? { ...r, countedQty: r.bookQty, diffQty: 0, diffValue: 0 } : r)),
                              )
                            }
                          >
                            Điền SL thực = Sổ sách (dòng trống)
                          </Button>
                          <Button
                            size="small"
                            icon={<PlusOutlined />}
                            onClick={() => setAddRowModal({ open: true, binId: qrFilterBin?.id ?? null, itemId: null, lotId: null, countedQty: 0 })}
                          >
                            Thêm dòng phát hiện
                          </Button>
                          {can('STOCKTAKE', 'import') && (
                            <Button
                              size="small"
                              icon={<FileExcelOutlined />}
                              onClick={() => setImportModal({ open: true, file: null, result: null })}
                            >
                              Nhập Excel số đếm
                            </Button>
                          )}
                          {st?.id && (
                            <>
                              <Button
                                size="small"
                                onClick={() =>
                                  layoutApi.stocktakeSheetExport({ stocktakeId: st.id, includeBookQty: 'false' }, 'pdf').catch((e) => message.error(e.message))
                                }
                              >
                                In DS kiểm kê (PDF)
                              </Button>
                              <Button
                                size="small"
                                onClick={() =>
                                  layoutApi.stocktakeSheetExport({ stocktakeId: st.id, includeBookQty: 'false' }, 'xlsx').catch((e) => message.error(e.message))
                                }
                              >
                                Xuất DS kiểm kê (Excel)
                              </Button>
                            </>
                          )}
                        </Space>
                      </div>
                    )}

                    {st?.twoRounds && st.status !== 'draft' && <StocktakeRoundsPanel stocktake={st} bins={binsQ.data ?? []} />}
                    {st && !st.twoRounds && st.status !== 'draft' && (
                      <Table
                        size="small"
                        rowKey="_key"
                        pagination={false}
                        scroll={{ x: 1120 }}
                        dataSource={visibleRows}
                        onRow={(r) => ({
                          style: r._key === highlightedRowKey ? { background: '#e6f4ff' } : undefined,
                        })}
                        columns={arrangeVoucherDetails([
                          { title: 'Ô', dataIndex: 'binCode', width: 105 },
                          { key: 'item', title: 'Mặt hàng', width: 200, render: (_, r) => `${r.itemCode} – ${r.itemName}` },
                          { title: 'Lô', dataIndex: 'lotNo', width: 105, render: (v) => v ?? '—' },
                          { title: 'ĐVT', dataIndex: 'baseUnitCode', width: 65 },
                          { title: 'Tồn sổ sách', dataIndex: 'bookQty', width: 95, align: 'right', render: fmtQty },
                          {
                            title: 'Thực tế *',
                            key: 'countedQty',
                            width: 150,
                            render: (_, r) => {
                              const livePacks = r.packQty && r.countedQty != null ? Math.ceil(Number(r.countedQty) / Number(r.packQty)) : r.countedPacks;
                              const overCap = r.maxPacks && livePacks != null && livePacks > r.maxPacks;
                              return (
                                <div>
                                  {canEditCounts ? (
                                    <InputNumber placeholder="Nhập thực tế"
                                      ref={(el) => {
                                        if (el) countInputRefs.current[r._key] = el;
                                      }}
                                      min={0}
                                      size="small"
                                      style={{ width: '100%' }}
                                      value={r.countedQty}
                                      onChange={(v) => updateRow(r._key, { countedQty: v })}
                                    />
                                  ) : r.countedQty !== null ? (
                                    fmtQty(r.countedQty)
                                  ) : (
                                    '—'
                                  )}
                                  {livePacks != null && (
                                    <div style={{ fontSize: 11, color: overCap ? '#cf1322' : '#595959', marginTop: 2 }}>
                                      {livePacks} {r.packTypeLabel ?? 'kiện'}
                                      {overCap ? ` (vượt tối đa ${r.maxPacks} – kiểm tra nhập nhầm!)` : ''}
                                    </div>
                                  )}
                                </div>
                              );
                            },
                          },
                          {
                            title: 'Chênh lệch SL',
                            dataIndex: 'diffQty',
                            width: 100,
                            align: 'right',
                            render: (v) => (
                              <Tag color={v > 0 ? 'blue' : v < 0 ? 'red' : 'default'}>{v > 0 ? `+${fmtQty(v)}` : fmtQty(v)}</Tag>
                            ),
                          },
                          {
                            title: 'GT chênh lệch',
                            dataIndex: 'diffValue',
                            width: 115,
                            align: 'right',
                            render: (v) => fmtMoney(v),
                          },
                          {
                            title: 'Nguyên nhân *',
                            key: 'reason',
                            width: 160,
                            render: (_, r) =>
                              canEditCounts ? (
                                <Input
                                  size="small"
                                  placeholder={r.diffQty !== 0 ? 'Bắt buộc khi lệch' : ''}
                                  value={r.reason}
                                  onChange={(e) => updateRow(r._key, { reason: e.target.value })}
                                />
                              ) : (
                                r.reason
                              ),
                          },
                          {
                            title: 'Hướng xử lý *',
                            key: 'resolution',
                            width: 160,
                            render: (_, r) =>
                              canEditCounts ? (
                                <Input
                                  size="small"
                                  placeholder={r.diffQty !== 0 ? 'Bắt buộc khi lệch' : ''}
                                  value={r.resolution}
                                  onChange={(e) => updateRow(r._key, { resolution: e.target.value })}
                                />
                              ) : (
                                r.resolution
                              ),
                          },
                        ], voucher.layout)}
                      />
                    )}
                  </>
                ),
              },
              {
                key: 'history',
                label: 'Lịch sử kiểm kê',
                disabled: !st,
                children: (
                  <>
                    <Alert
                      type="info"
                      showIcon
                      style={{ marginBottom: 12 }}
                      message={st?.twoRounds ? 'Kiểm kê hai vòng duyệt xử lý trên biên bản chênh lệch.' :
                        `Cấu hình duyệt kiểm kê: ${approvalSummary(st?.approvalConfig)}`}
                    />
                    <Table
                      size="small"
                      rowKey="id"
                      loading={histQ.isLoading}
                      pagination={{ pageSize: 15 }}
                      dataSource={histQ.data?.timeline ?? []}
                      columns={[
                        { title: 'Thời điểm', dataIndex: 'occurredAt', width: 155, render: (v) => dayjs(v).format('DD/MM/YYYY HH:mm:ss') },
                        {
                          title: 'Hành động',
                          dataIndex: 'action',
                          width: 165,
                          render: (a) => {
                            const m = AUDIT_ACTION_LABELS[a] ?? { label: a, color: 'default' };
                            return <Tag color={m.color}>{m.label}</Tag>;
                          },
                        },
                        { title: 'Người thực hiện', dataIndex: 'userName', width: 150 },
                        { title: 'IP', dataIndex: 'ip', width: 110 },
                        { title: 'Lý do / Ghi chú', dataIndex: 'comment' },
                      ]}
                    />
                  </>
                ),
              },
            ]}
          />
        )}
      </Modal>

      {/* Thêm dòng phát hiện ngoài sổ */}
      <Modal
        open={addRowModal.open}
        title="Thêm dòng hàng phát hiện khi kiểm kê (tồn sổ = 0)"
        okText="Thêm dòng"
        onCancel={() => setAddRowModal({ open: false, binId: null, itemId: null, lotId: null, countedQty: 0 })}
        onOk={onAddExtraRow}
      >
        <Space direction="vertical" style={{ width: '100%' }} size={10}>
          <CatalogItemSelect status="active"
            placeholder="Chọn mặt hàng *"
            style={{ width: '100%' }}
            value={addRowModal.itemId}
            onChange={async (v, option) => {
              setAddRowModal((p) => ({ ...p, itemId: v, item: option.item, binId: null, lotId: null }));
              const lots = await inventoryApi.lotsForItem(v).catch(() => []);
              setAddRowLots(lots);
            }}
          />
          <Select showSearch optionFilterProp="label"
            placeholder="Chọn ô thực tế tìm thấy hàng *"
            style={{ width: '100%' }}
            disabled={!addRowModal.itemId}
            options={(binsQ.data ?? []).filter((bin) => (
              (st?.scopeType !== 'zone' || bin.zoneId === st.scopeId) && (st?.scopeType !== 'bin' || bin.id === st.scopeId)
            )).map((bin) => ({ value: bin.id, label: `${bin.zoneCode} · ${bin.code}` }))}
            value={addRowModal.binId}
            fallbackBins={binsQ.data ?? []}
            onChange={(v) => setAddRowModal((p) => ({ ...p, binId: v }))}
          />
          {addRowLots.length > 0 && (
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder="Chọn lô (nếu quản lý lô)"
              style={{ width: '100%' }}
              value={addRowModal.lotId}
              options={addRowLots.map((l) => ({ value: l.id, label: l.lotNo }))}
              onChange={(v) => setAddRowModal((p) => ({ ...p, lotId: v }))}
            />
          )}
          <InputNumber placeholder="Nhập số lượng thực đếm"
            min={0}
            style={{ width: '100%' }}
            addonBefore="SL thực tế"
            value={addRowModal.countedQty}
            onChange={(v) => setAddRowModal((p) => ({ ...p, countedQty: v }))}
          />
        </Space>
      </Modal>

      {/* Import Excel số đếm kiểm kê */}
      <Modal
        open={importModal.open}
        title="Nhập số đếm kiểm kê từ Excel (stocktake-counts)"
        width={680}
        onCancel={() => setImportModal({ open: false, file: null, result: null })}
        footer={
          <Space>
            <Button onClick={() => setImportModal({ open: false, file: null, result: null })}>Đóng</Button>
            <Button
              type="primary"
              disabled={!importModal.file || (importModal.result?.errorCount ?? 1) > 0}
              loading={busy}
              onClick={onCommitExcel}
            >
              Xác nhận ghi số đếm
            </Button>
          </Space>
        }
      >
        <Space direction="vertical" style={{ width: '100%' }} size={12}>
          <Space>
            <Button icon={<DownloadOutlined />} onClick={() => stocktakeApi.downloadCountsSample().catch((e) => message.error(e.message))}>
              Tải file mẫu Excel
            </Button>
            <Upload accept=".xlsx" showUploadList={false} beforeUpload={onValidateExcel}>
              <Button icon={<UploadOutlined />} loading={busy}>
                Chọn file .xlsx để kiểm tra
              </Button>
            </Upload>
          </Space>
          {importModal.result && (
            <>
              <Alert
                type={importModal.result.errorCount === 0 ? 'success' : 'error'}
                showIcon
                message={
                  importModal.result.errorCount === 0
                    ? `Hợp lệ ${importModal.result.totalRows} dòng. Bấm "Xác nhận ghi số đếm" để cập nhật.`
                    : `Phát hiện ${importModal.result.errorCount} lỗi trong ${importModal.result.totalRows} dòng.`
                }
              />
              {importModal.result.errors?.length > 0 && (
                <Table
                  size="small"
                  rowKey={(_, i) => i}
                  pagination={{ pageSize: 8 }}
                  dataSource={importModal.result.errors}
                  columns={[
                    { title: 'Dòng', dataIndex: 'row', width: 70 },
                    { title: 'Cột', dataIndex: 'field', width: 150 },
                    { title: 'Lỗi', dataIndex: 'message' },
                  ]}
                />
              )}
            </>
          )}
        </Space>
      </Modal>

      {adjDocModal.open && (
        <InventoryDocModal
          docType={adjDocModal.docType}
          docId={adjDocModal.docId}
          open={adjDocModal.open}
          onClose={() => setAdjDocModal((p) => ({ ...p, open: false }))}
        />
      )}

      <Modal
        open={reasonModal.open}
        title={reasonModal.title}
        okText="Xác nhận"
        okButtonProps={{ danger: true, loading: busy }}
        cancelText="Đóng"
        onCancel={() => setReasonModal({ open: false, action: null, title: '', desc: '', text: '' })}
        onOk={onConfirmReason}
      >
        <Typography.Paragraph>{reasonModal.desc}</Typography.Paragraph>
        <Input.TextArea placeholder="Nhập nội dung chi tiết" rows={3} value={reasonModal.text} onChange={(e) => setReasonModal((p) => ({ ...p, text: e.target.value }))} />
      </Modal>

      <QrScannerModal
        open={qrCountOpen}
        onClose={() => setQrCountOpen(false)}
        mode="pick"
        contextType="stocktake"
        contextId={st?.id ?? null}
        title={`Quét QR đếm nhanh – ${st?.docNo ?? 'Kiểm kê'}`}
        hint="Quét mã Ô (LOC:) để lọc đúng các dòng thuộc ô đó; quét mã Mặt hàng (ITM:) hoặc Lô (LOT:) để nhảy thẳng tới ô nhập SL thực tế."
        onResolved={onQrCountResolved}
      />
    </>
  );
}
