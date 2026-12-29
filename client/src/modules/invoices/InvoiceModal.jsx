import { DocumentExtraFields, useDocumentExtraFields } from '../../components/DocumentExtraFields.jsx';
import { AddDocumentLineColumn, renderDocumentLineColumns, useDocumentLineColumns } from '../../components/DocumentLineColumns.jsx';
import ReceiptTemplateMenu from '../warehouse/ReceiptTemplateMenu.jsx';
import useVoucherTemplate from '../warehouse/useVoucherTemplate.js';
import { arrangeReceiptColumns } from '../warehouse/receiptLayout.js';
import CatalogItemSelect from '../../components/CatalogItemSelect.jsx';
import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Col,
  ConfigProvider,
  DatePicker,
  Divider,
  Form,
  Input,
  InputNumber,
  List,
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
  DeleteOutlined,
  DownloadOutlined,
  LinkOutlined,
  PaperClipOutlined,
  PlusOutlined,
  SaveOutlined,
  StopOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { catalogApi } from '../../api/catalog.js';
import {
  AUDIT_ACTION_LABELS,
  DOC_CONFIG,
  INVOICE_STATUS,
  PAYMENT_STATUS,
  RECONCILIATION_STATUS,
  fmtMoney,
  invoiceApi,
} from '../../api/inventory.js';
import { fmtQty } from '../../components/catalog.jsx';
import { useAuth } from '../../auth/AuthContext.jsx';
import { useCan } from '../../auth/usePermission.js';
import { DocumentReferencesBar } from '../../components/ReferenceLinks.jsx';

let lineSeq = 1;
const blankLine = (o = {}) => ({
  _key: `inv-${lineSeq++}`,
  itemId: null,
  unitId: null,
  qty: 1,
  unitPrice: 0,
  taxRate: 10,
  note: '',
  ...o,
});

export function InvoiceStatusTag({ status }) {
  const s = INVOICE_STATUS[status] ?? { label: status, color: 'default' };
  return <Tag color={s.color}>{s.label}</Tag>;
}

export function ReconciliationTag({ status }) {
  const s = RECONCILIATION_STATUS[status] ?? { label: status, color: 'default' };
  return <Tag color={s.color}>{s.label}</Tag>;
}

export function PaymentStatusTag({ status }) {
  const s = PAYMENT_STATUS[status] ?? { label: status, color: 'default' };
  return <Tag color={s.color}>{s.label}</Tag>;
}

export default function InvoiceModal({ invoiceId, open, onClose, onChanged, initialValues = null, fixedDirection }) {
  const { message } = App.useApp();
  const { user } = useAuth();
  const { can } = useCan();
  const qc = useQueryClient();
  const [form] = Form.useForm();

  const [activeId, setActiveId] = useState(invoiceId);
  const documentFields = useDocumentExtraFields('HD', activeId, open);
  const [editing, setEditing] = useState(!invoiceId);
  const [lines, setLines] = useState([blankLine()]);
  const [itemDetails, setItemDetails] = useState({});
  const [selectedDocIds, setSelectedDocIds] = useState([]);
  const [busy, setBusy] = useState(false);
  const [reasonModal, setReasonModal] = useState({ open: false, action: null, attachment: null, title: '', desc: '', text: '' });

  const direction = Form.useWatch('direction', form) ?? 'purchase';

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

  const invQ = useQuery({
    queryKey: ['invoice', activeId],
    queryFn: () => invoiceApi.get(activeId),
    enabled: open && !!activeId,
  });
  const inv = activeId ? invQ.data : null;
  const lineTable = useDocumentLineColumns(inv, open);
  const voucher = useVoucherTemplate({ docType: 'HD', documentId: activeId, open, definitions: documentFields.definitions, editing, lineTable });

  const linkableQ = useQuery({
    queryKey: ['invoice-linkable', activeId, inv?.version],
    queryFn: () => invoiceApi.linkableDocuments(activeId),
    enabled: open && !!activeId && inv?.status === 'active',
  });

  const historyQ = useQuery({
    queryKey: ['invoice-history', activeId, inv?.version],
    queryFn: () => invoiceApi.history(activeId),
    enabled: open && !!activeId,
  });

  const ensureItemMeta = async (itemId) => {
    if (!itemId || itemDetails[itemId]) return itemDetails[itemId] ?? null;
    try {
      const d = await catalogApi.getItem(itemId);
      setItemDetails((prev) => ({ ...prev, [itemId]: d }));
      return d;
    } catch {
      return null;
    }
  };

  useEffect(() => {
    setActiveId(invoiceId);
    setEditing(!invoiceId);
    setSelectedDocIds([]);
    if (!invoiceId && open) {
      const now = dayjs();
      form.setFieldsValue({
        direction: initialValues?.direction ?? 'purchase',
        serialNo: '',
        invoiceNo: '',
        invoiceDate: now,
        postingDate: now,
        partnerId: initialValues?.partnerId ?? undefined,
        paymentStatus: 'unpaid',
        note: initialValues?.note ?? '',
      });
      setLines([blankLine()]);
    }
  }, [invoiceId, open, initialValues, form]);

  useEffect(() => {
    if (!open || !inv) return;
    form.setFieldsValue({
      direction: inv.direction,
      serialNo: inv.serialNo,
      invoiceNo: inv.invoiceNo,
      invoiceDate: dayjs(inv.invoiceDate),
      postingDate: dayjs(inv.postingDate ?? inv.invoiceDate),
      partnerId: inv.partnerId,
      paymentStatus: inv.paymentStatus,
      note: inv.note,
    });
    setLines(
      (inv.lines ?? []).map((l) => ({
        _key: `d-${l.id}`,
        itemId: l.itemId,
        unitId: l.unitId,
        qty: l.qty,
        unitPrice: l.unitPrice,
        taxRate: l.taxRate,
        note: l.note,
      })),
    );
    setSelectedDocIds((inv.linkedDocuments ?? []).map((d) => d.id));
    setEditing(inv.status === 'active' && inv.createdBy === user?.id && can('INVOICE', 'update'));
    (inv.lines ?? []).forEach((l) => ensureItemMeta(l.itemId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inv?.id, inv?.version, open]);

  const partnerOptions = useMemo(() => {
    const rows = partnersQ.data ?? [];
    return rows
      .filter((p) => (direction === 'purchase' ? p.isSupplier : p.isCustomer))
      .map((p) => ({ value: p.id, label: `${p.code} – ${p.name}` }));
  }, [partnersQ.data, direction]);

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

  const updateLine = (key, patch) => setLines((prev) => prev.map((l) => (l._key === key ? { ...l, ...patch } : l)));

  const onSelectItem = async (key, itemId, basic) => {
    const detail = await ensureItemMeta(itemId);
    updateLine(key, {
      itemId,
      unitId: detail?.baseUnitId ?? basic?.baseUnitId ?? null,
      unitPrice: detail?.plannedCost ?? basic?.plannedCost ?? 0,
    });
  };

  const notifyAndRefresh = (updated) => {
    if (updated?.id) setActiveId(updated.id);
    qc.invalidateQueries({ queryKey: ['invoice'] });
    qc.invalidateQueries({ queryKey: ['invoices'] });
    qc.invalidateQueries({ queryKey: ['invoices-unmatched'] });
    qc.invalidateQueries({ queryKey: ['invoice-linkable'] });
    qc.invalidateQueries({ queryKey: ['invoice-history'] });
    onChanged?.(updated);
  };

  const save = async () => {
    let vals;
    try {
      vals = await form.validateFields();
    } catch {
      return null;
    }
    if (!lines.length) {
      message.error('Hóa đơn phải có ít nhất 1 dòng hàng.');
      return null;
    }
    const payload = {
      direction: vals.direction,
      serialNo: vals.serialNo,
      invoiceNo: vals.invoiceNo,
      invoiceDate: vals.invoiceDate.format('YYYY-MM-DD'),
      postingDate: (vals.postingDate ?? vals.invoiceDate).format('YYYY-MM-DD'),
      partnerId: vals.partnerId,
      paymentStatus: vals.paymentStatus ?? 'unpaid',
      note: vals.note ?? '',
      lines: lines.map((l) => ({
        itemId: l.itemId,
        unitId: l.unitId,
        qty: Number(l.qty),
        unitPrice: Number(l.unitPrice ?? 0),
        taxRate: Number(l.taxRate ?? 0),
        note: l.note ?? '',
      })),
      ...(inv ? { version: inv.version } : {}),
    };
    setBusy(true);
    try {
      const withFields = { ...payload, extraFields: documentFields.payload, lineTable: lineTable.payload(lines) };
      const saved = activeId ? await invoiceApi.update(activeId, withFields) : await invoiceApi.create(withFields);
      documentFields.saved();
      message.success(activeId ? `Đã cập nhật hóa đơn ${saved.serialNo}/${saved.invoiceNo}.` : `Đã tạo hóa đơn ${saved.serialNo}/${saved.invoiceNo}.`);
      notifyAndRefresh(saved);
      return saved;
    } catch (err) {
      message.error(err.details?.length ? err.details.map((d) => d.message).join(' | ') : err.message);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const onSaveLinks = async () => {
    setBusy(true);
    try {
      const updated = await invoiceApi.linkDocuments(inv.id, {
        version: inv.version,
        documentIds: selectedDocIds,
      });
      message.success('Đã cập nhật liên kết phiếu kho & đối chiếu.');
      notifyAndRefresh(updated);
    } catch (err) {
      message.error(err.details?.length ? err.details.map((d) => d.message).join(' | ') : err.message);
    } finally {
      setBusy(false);
    }
  };

  const openReasonAction = (action, attachment = null) => {
    const map = {
      cancel: {
        title: `Hủy hóa đơn ${inv.serialNo}/${inv.invoiceNo}`,
        desc: 'Hóa đơn sẽ chuyển sang trạng thái Đã hủy và không thể sửa. Bắt buộc nhập lý do hủy:',
      },
      remove_attachment: {
        title: `Gỡ tệp "${attachment?.originalName}"`,
        desc: 'Tệp vẫn được lưu vết trong Lịch sử hóa đơn. Bắt buộc nhập lý do gỡ tệp:',
      },
    };
    setReasonModal({ open: true, action, attachment, ...map[action], text: '' });
  };

  const onConfirmReason = async () => {
    const txt = reasonModal.text.trim();
    if (!txt) {
      message.error('Bắt buộc nhập lý do.');
      return;
    }
    setBusy(true);
    try {
      if (reasonModal.action === 'cancel') {
        const updated = await invoiceApi.cancel(inv.id, { version: inv.version, comment: txt });
        message.success(`Đã hủy hóa đơn ${inv.serialNo}/${inv.invoiceNo}.`);
        notifyAndRefresh(updated);
      } else if (reasonModal.action === 'remove_attachment' && reasonModal.attachment) {
        await invoiceApi.deleteAttachment(inv.id, reasonModal.attachment.id, txt);
        message.success(`Đã gỡ tệp "${reasonModal.attachment.originalName}".`);
        notifyAndRefresh(inv);
      }
      setReasonModal({ open: false, action: null, attachment: null, title: '', desc: '', text: '' });
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const onUploadAttachment = async (file) => {
    setBusy(true);
    try {
      await invoiceApi.uploadAttachment(inv.id, file);
      message.success(`Đã đính kèm tệp "${file.name}".`);
      notifyAndRefresh(inv);
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
    return false;
  };

  const totals = useMemo(() => {
    let subtotal = 0;
    let taxTotal = 0;
    for (const l of lines) {
      const amt = Math.round((Number(l.qty) || 0) * (Number(l.unitPrice) || 0));
      const tax = Math.round((amt * (Number(l.taxRate) || 0)) / 100);
      subtotal += amt;
      taxTotal += tax;
    }
    return { subtotal, taxTotal, grandTotal: subtotal + taxTotal };
  }, [lines]);

  const isCreator = !inv || inv.createdBy === user?.id;
  const isActive = !inv || inv.status === 'active';

  const baseLineColumns = [
    { title: '#', width: 42, render: (_, __, i) => i + 1 },
    {
      title: 'Mặt hàng *',
      receiptField: 'item', receiptSource: 'standard',
      width: 240,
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
            <b>{inv?.lines?.find((x) => `d-${x.id}` === r._key)?.itemCode}</b> –{' '}
            {inv?.lines?.find((x) => `d-${x.id}` === r._key)?.itemName}
          </span>
        ),
    },
    {
      title: 'ĐVT *',
      receiptField: 'unit', receiptSource: 'standard',
      width: 115,
      render: (_, r) =>
        editing ? (
          <Select placeholder="Chọn đVT"
            style={{ width: '100%' }}
            value={r.unitId}
            options={unitOptionsFor(r.itemId)}
            disabled={!r.itemId}
            onChange={(v) => updateLine(r._key, { unitId: v })}
          />
        ) : (
          inv?.lines?.find((x) => `d-${x.id}` === r._key)?.unitCode
        ),
    },
    {
      title: 'Số lượng *',
      receiptField: 'qty', receiptSource: 'standard',
      width: 105,
      align: 'right',
      render: (_, r) =>
        editing ? (
          <InputNumber placeholder="Nhập số lượng" min={0.001} style={{ width: '100%' }} value={r.qty} onChange={(v) => updateLine(r._key, { qty: v })} />
        ) : (
          fmtQty(r.qty)
        ),
    },
    {
      title: 'Đơn giá',
      receiptField: 'cost', receiptSource: 'standard',
      width: 120,
      align: 'right',
      render: (_, r) =>
        editing ? (
          <InputNumber placeholder="Nhập đơn giá" min={0} style={{ width: '100%' }} value={r.unitPrice} onChange={(v) => updateLine(r._key, { unitPrice: v })} />
        ) : (
          fmtMoney(r.unitPrice)
        ),
    },
    {
      title: 'Thuế suất (%)',
      receiptField: 'vat', receiptSource: 'standard',
      width: 95,
      align: 'right',
      render: (_, r) =>
        editing ? (
          <InputNumber placeholder="Nhập thuế suất (%)" min={0} max={100} style={{ width: '100%' }} value={r.taxRate} onChange={(v) => updateLine(r._key, { taxRate: v })} />
        ) : (
          `${r.taxRate}%`
        ),
    },
    ...(voucher.standard ? [] : renderDocumentLineColumns(lineTable, editing, voucher.customSettings)),
    {
      title: 'Tiền hàng (tự tính)',
      receiptField: 'amount', receiptSource: 'standard',
      width: 125,
      align: 'right',
      render: (_, r) => fmtMoney(Math.round((Number(r.qty) || 0) * (Number(r.unitPrice) || 0))),
    },
    {
      title: 'Tiền thuế (tự tính)',
      receiptField: 'taxAmount', receiptSource: 'standard',
      width: 125,
      align: 'right',
      render: (_, r) => {
        const amt = Math.round((Number(r.qty) || 0) * (Number(r.unitPrice) || 0));
        return fmtMoney(Math.round((amt * (Number(r.taxRate) || 0)) / 100));
      },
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
  const lineColumns = voucher.layout ? arrangeReceiptColumns(baseLineColumns, voucher.layout.lines) : baseLineColumns;

  const footer = (
    <Space>
      {isActive && isCreator && editing && can('INVOICE', activeId ? 'update' : 'create') && (
        <Button type="primary" icon={<SaveOutlined />} onClick={save} loading={busy}>
          {activeId ? 'Lưu cập nhật' : 'Lưu hóa đơn'}
        </Button>
      )}
      {inv && isActive && isCreator && can('INVOICE', 'cancel') && (
        <Button danger icon={<StopOutlined />} onClick={() => openReasonAction('cancel')} loading={busy}>
          Hủy hóa đơn
        </Button>
      )}
      <Button onClick={onClose}>Đóng</Button>
    </Space>
  );

  return (
    <>
      <Modal
        open={open}
        onCancel={onClose}
        width={1180}
        destroyOnClose
        modalRender={(content) => <Form form={form} layout="vertical" component={false}>{content}</Form>}
        title={
          <div className="warehouse-voucher-heading">
            <Space wrap className="warehouse-voucher-controls">
              <span>Hóa đơn</span>
              <Form.Item name="direction" className="warehouse-voucher-reference"
                rules={[{ required: true, message: 'Chọn loại hóa đơn.' }]}>
                <Select aria-label="Loại hóa đơn" placeholder="Chọn loại hóa đơn"
                  disabled={!!fixedDirection || !editing || (inv?.linkedDocuments?.length ?? 0) > 0}
                  onChange={() => form.setFieldValue('partnerId', undefined)}
                  options={[
                    { value: 'purchase', label: 'Hóa đơn mua vào' },
                    { value: 'sales', label: 'Hóa đơn bán ra' },
                  ]} />
              </Form.Item>
              <Form.Item name="invoiceNo" className="warehouse-voucher-reference"
                rules={[{ required: true, whitespace: true, message: 'Nhập số hóa đơn.' }]}>
                <Input aria-label="Số hóa đơn" placeholder="Nhập số hóa đơn" readOnly={!editing} />
              </Form.Item>
              {inv && <InvoiceStatusTag status={inv.status} />}
              {inv && <ReconciliationTag status={inv.reconciliationStatus} />}
              <ReceiptTemplateMenu key={activeId ?? 'new'} {...voucher.menu} documentLabel="hóa đơn" />
              {inv && (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  v{inv.version}
                </Typography.Text>
              )}
            </Space>
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: 11, color: '#888', fontWeight: 400 }}>Tổng thanh toán (tự tính)</div>
              <div style={{ fontSize: 20, fontWeight: 700, color: '#1677ff', lineHeight: 1.1 }}>{fmtMoney(totals.grandTotal)} đ</div>
            </div>
          </div>
        }
        footer={activeId && (invQ.isLoading || invQ.isError) ? null : footer}
      >
        {activeId && invQ.isError ? (
          <Alert type="error" showIcon message={invQ.error?.message || 'Không tải được chứng từ.'} />
        ) : activeId && invQ.isLoading ? (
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
                label: 'Thông tin hóa đơn',
                children: (
                  <>
                    <ConfigProvider componentDisabled={!editing}>
                      <Row gutter={12}>
                        <Col span={4}>
                          <Form.Item name="serialNo" label="Ký hiệu *" rules={[{ required: true, whitespace: true, message: 'Nhập ký hiệu.' }]}>
                            <Input placeholder="VD: 1C26TAA" />
                          </Form.Item>
                        </Col>
                        <Col span={4}>
                          <Form.Item name="invoiceDate" label="Ngày hóa đơn *" rules={[{ required: true }]}>
                            <DatePicker placeholder="Chọn ngày hóa đơn (dd/mm/yyyy)"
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
                          <Form.Item name="postingDate" label="Ngày hạch toán *" rules={[{ required: true }]}>
                            <DatePicker placeholder="Chọn ngày hạch toán (dd/mm/yyyy)" format="DD/MM/YYYY" style={{ width: '100%' }} />
                          </Form.Item>
                        </Col>
                        <Col span={4}>
                          <Form.Item name="paymentStatus" label="Thanh toán (tham khảo)">
                            <Select placeholder="Chọn thanh toán (tham khảo)"
                              options={Object.entries(PAYMENT_STATUS).map(([value, m]) => ({ value, label: m.label }))}
                            />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Row gutter={12}>
                        <Col span={12}>
                          <Form.Item
                            name="partnerId"
                            label={direction === 'purchase' ? 'Nhà cung cấp *' : 'Khách hàng *'}
                            rules={[{ required: true, message: 'Chọn đối tác.' }]}
                          >
                            <Select
                              showSearch
                              optionFilterProp="label"
                              disabled={!editing || (inv?.linkedDocuments?.length ?? 0) > 0}
                              placeholder="Chọn đối tác"
                              options={partnerOptions}
                            />
                          </Form.Item>
                        </Col>
                        <Col span={12}>
                          <Form.Item name="note" label="Ghi chú">
                            <Input placeholder="Ghi chú hóa đơn" />
                          </Form.Item>
                        </Col>
                      </Row>
                    </ConfigProvider>

                    <DocumentExtraFields fields={documentFields} disabled={!editing || !isCreator} presentation={voucher.layout?.info} />
                    {activeId && (
                      <div style={{ padding: '6px 10px', background: '#fafafa', border: '1px solid #f0f0f0', borderRadius: 6, marginBottom: 10 }}>
                        <DocumentReferencesBar docType="HD" docId={activeId} />
                      </div>
                    )}

                    {editing && (
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginBottom: 8 }}>
                        <Button icon={<PlusOutlined />} onClick={() => setLines((p) => [...p, blankLine()])}>
                          Thêm dòng
                        </Button>
                        <AddDocumentLineColumn controller={lineTable} hideTrigger />
                      </div>
                    )}

                    <Table
                      size="small"
                      rowKey="_key"
                      pagination={false}
                      dataSource={lines}
                      columns={lineColumns}
                      scroll={voucher.layout || lineTable.table.columns.length ? { x: 'max-content' } : undefined}
                      summary={() => (
                        <Table.Summary.Row>
                          <Table.Summary.Cell index={0} colSpan={lineColumns.length - (editing ? 3 : 2)}>
                            <b>Tổng cộng ({lines.length} dòng) · Tổng tiền: {fmtMoney(totals.grandTotal)} đ</b>
                          </Table.Summary.Cell>
                          <Table.Summary.Cell index={1} align="right">
                            <b>{fmtMoney(totals.subtotal)}</b>
                          </Table.Summary.Cell>
                          <Table.Summary.Cell index={2} align="right">
                            <b>{fmtMoney(totals.taxTotal)}</b>
                          </Table.Summary.Cell>
                          {editing && <Table.Summary.Cell index={3} />}
                        </Table.Summary.Row>
                      )}
                    />

                    {inv && (
                      <>
                        <Divider orientation="left" style={{ margin: '14px 0 8px' }}>
                          <Space>
                            <PaperClipOutlined />
                            <span>Đính kèm ({inv.attachments?.length ?? 0})</span>
                          </Space>
                        </Divider>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            Hỗ trợ PDF, JPG, PNG, XLSX, DOCX (tối đa 5 MB).
                          </Typography.Text>
                          {isActive && isCreator && (can('INVOICE', 'create') || can('INVOICE', 'update')) && (
                            <Upload accept=".pdf,.jpg,.jpeg,.png,.xlsx,.docx" showUploadList={false} beforeUpload={onUploadAttachment} disabled={busy}>
                              <Button size="small" icon={<UploadOutlined />} loading={busy}>
                                Thêm tệp đính kèm
                              </Button>
                            </Upload>
                          )}
                        </div>
                        {inv.attachments?.length > 0 && (
                          <List
                            size="small"
                            bordered
                            dataSource={inv.attachments}
                            renderItem={(att) => (
                              <List.Item
                                actions={[
                                  <Button
                                    key="dl"
                                    type="link"
                                    size="small"
                                    icon={<DownloadOutlined />}
                                    onClick={() => invoiceApi.downloadAttachment(inv.id, att.id, att.originalName).catch((e) => message.error(e.message))}
                                  >
                                    Tải về
                                  </Button>,
                                  isActive && isCreator && can('INVOICE', 'update') && (
                                    <Button key="del" type="link" danger size="small" icon={<DeleteOutlined />} onClick={() => openReasonAction('remove_attachment', att)}>
                                      Gỡ tệp
                                    </Button>
                                  ),
                                ].filter(Boolean)}
                              >
                                <Space>
                                  <PaperClipOutlined />
                                  <span>{att.originalName}</span>
                                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                                    ({(att.fileSize / 1024).toFixed(1)} KB · {att.uploadedByName})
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
                key: 'reconcile',
                label: (
                  <Space size={6}>
                    <span>Liên kết & Đối chiếu</span>
                    {inv && <ReconciliationTag status={inv.reconciliationStatus} />}
                  </Space>
                ),
                disabled: !inv,
                children: inv && (
                  <>
                    <Alert
                      type={inv.reconciliation?.status === 'matched' ? 'success' : inv.reconciliation?.status === 'mismatched' ? 'warning' : 'info'}
                      showIcon
                      style={{ marginBottom: 12 }}
                      message={
                        inv.reconciliation?.status === 'matched'
                          ? 'Hóa đơn khớp hoàn toàn số lượng với các phiếu kho đã liên kết.'
                          : inv.reconciliation?.status === 'mismatched'
                            ? 'Phát hiện chênh lệch số lượng giữa hóa đơn và các phiếu kho đã liên kết.'
                            : 'Chưa liên kết phiếu kho nào. Chọn các phiếu kho đã ghi sổ cùng đối tác và đúng chiều bên dưới.'
                      }
                    />
                    {isActive && isCreator && can('INVOICE', 'update') && (
                      <Space.Compact style={{ width: '100%', marginBottom: 14 }}>
                        <Select
                          mode="multiple"
                          style={{ width: 'calc(100% - 170px)' }}
                          placeholder="Chọn phiếu kho đã ghi sổ để liên kết (cùng đối tác, đúng chiều)"
                          value={selectedDocIds}
                          onChange={setSelectedDocIds}
                          loading={linkableQ.isLoading}
                          options={(linkableQ.data ?? []).map((d) => ({
                            value: d.id,
                            label: `${d.docNo} (${DOC_CONFIG[d.docType]?.reasons?.[d.reason] ?? d.reason} · ${dayjs(d.postingDate).format('DD/MM/YYYY')} · ${d.warehouseCode})`,
                          }))}
                        />
                        <Button type="primary" icon={<LinkOutlined />} onClick={onSaveLinks} loading={busy} style={{ width: 170 }}>
                          Lưu liên kết
                        </Button>
                      </Space.Compact>
                    )}

                    <Divider orientation="left" style={{ margin: '10px 0' }}>
                      Bảng đối chiếu số lượng theo mặt hàng (trả hàng tính âm)
                    </Divider>
                    <Table
                      size="small"
                      rowKey="itemId"
                      pagination={false}
                      dataSource={inv.reconciliation?.items ?? []}
                      columns={[
                        { title: 'Mã hàng', dataIndex: 'itemCode', width: 125 },
                        { title: 'Tên hàng', dataIndex: 'itemName' },
                        { title: 'ĐVT chính', dataIndex: 'baseUnitCode', width: 90 },
                        { title: 'SL hóa đơn', dataIndex: 'invoiceBaseQty', width: 115, align: 'right', render: fmtQty },
                        { title: 'SL phiếu kho', dataIndex: 'warehouseBaseQty', width: 120, align: 'right', render: fmtQty },
                        {
                          title: 'Chênh lệch',
                          dataIndex: 'diffBaseQty',
                          width: 115,
                          align: 'right',
                          render: (v) => (
                            <Tag color={v === 0 ? 'green' : 'red'}>{v > 0 ? `+${fmtQty(v)}` : fmtQty(v)}</Tag>
                          ),
                        },
                        {
                          title: 'Kết quả',
                          dataIndex: 'matched',
                          width: 95,
                          render: (m) => <Tag color={m ? 'green' : 'red'}>{m ? 'Khớp' : 'Lệch'}</Tag>,
                        },
                      ]}
                    />

                    <Divider orientation="left" style={{ margin: '14px 0 10px' }}>
                      Phiếu kho đang liên kết ({inv.linkedDocuments?.length ?? 0})
                    </Divider>
                    <Table
                      size="small"
                      rowKey="id"
                      pagination={false}
                      dataSource={inv.linkedDocuments ?? []}
                      columns={[
                        { title: 'Số phiếu', dataIndex: 'docNo', width: 145 },
                        { title: 'Loại', dataIndex: 'docType', width: 70 },
                        { title: 'Lý do', render: (_, r) => DOC_CONFIG[r.docType]?.reasons?.[r.reason] ?? r.reason },
                        { title: 'Kho', dataIndex: 'warehouseCode', width: 100 },
                        { title: 'Ngày HT', dataIndex: 'postingDate', width: 105, render: (v) => dayjs(v).format('DD/MM/YYYY') },
                        { title: 'Giá trị kho', dataIndex: 'totalAmount', width: 130, align: 'right', render: fmtMoney },
                      ]}
                    />
                  </>
                ),
              },
              {
                key: 'history',
                label: 'Lịch sử hóa đơn',
                disabled: !inv,
                children: (
                  <>
                    <Table
                      size="small"
                      rowKey="id"
                      loading={historyQ.isLoading}
                      pagination={{ pageSize: 12 }}
                      dataSource={historyQ.data?.auditLogs ?? []}
                      columns={[
                        { title: 'Thời điểm', dataIndex: 'createdAt', width: 155, render: (v) => dayjs(v).format('DD/MM/YYYY HH:mm:ss') },
                        {
                          title: 'Hành động',
                          dataIndex: 'action',
                          width: 165,
                          render: (a) => {
                            const m = AUDIT_ACTION_LABELS[a] ?? { label: a, color: 'default' };
                            return <Tag color={m.color}>{m.label}</Tag>;
                          },
                        },
                        { title: 'Người thực hiện', dataIndex: 'fullName', width: 150 },
                        { title: 'IP', dataIndex: 'ip', width: 110 },
                        { title: 'Ghi chú / Lý do', render: (_, r) => r.after?.comment ?? '' },
                      ]}
                    />
                    {(historyQ.data?.removedAttachments?.length ?? 0) > 0 && (
                      <>
                        <Divider orientation="left">Tệp đính kèm đã gỡ (L4)</Divider>
                        <Table
                          size="small"
                          rowKey="id"
                          pagination={false}
                          dataSource={historyQ.data?.removedAttachments ?? []}
                          columns={[
                            { title: 'Tên tệp', dataIndex: 'originalName' },
                            { title: 'Người gỡ', dataIndex: 'removedByName', width: 150 },
                            { title: 'Thời điểm gỡ', dataIndex: 'removedAt', width: 155, render: (v) => dayjs(v).format('DD/MM/YYYY HH:mm:ss') },
                            { title: 'Lý do gỡ', dataIndex: 'removeReason' },
                          ]}
                        />
                      </>
                    )}
                  </>
                ),
              },
            ]}
          />
        )}
      </Modal>

      <Modal
        open={reasonModal.open}
        title={reasonModal.title}
        okText="Xác nhận"
        okButtonProps={{ danger: true, loading: busy }}
        cancelText="Đóng"
        onCancel={() => setReasonModal({ open: false, action: null, attachment: null, title: '', desc: '', text: '' })}
        onOk={onConfirmReason}
      >
        <Typography.Paragraph>{reasonModal.desc}</Typography.Paragraph>
        <Input.TextArea placeholder="Nhập nội dung chi tiết" rows={3} value={reasonModal.text} onChange={(e) => setReasonModal((p) => ({ ...p, text: e.target.value }))} />
      </Modal>
    </>
  );
}
