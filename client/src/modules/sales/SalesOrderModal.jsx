import { approvalSummary } from '../../components/approvalSummary.js';
import { DocumentExtraFields, useDocumentExtraFields } from '../../components/DocumentExtraFields.jsx';
import { AddDocumentLineColumn, renderDocumentLineColumns, useDocumentLineColumns } from '../../components/DocumentLineColumns.jsx';
import ReceiptTemplateMenu from '../warehouse/ReceiptTemplateMenu.jsx';
import useVoucherTemplate from '../warehouse/useVoucherTemplate.js';
import { arrangeReceiptColumns } from '../warehouse/receiptLayout.js';
import CatalogItemSelect from '../../components/CatalogItemSelect.jsx';
import DeliveryPaymentPanel from './DeliveryPaymentPanel.jsx';
import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Col,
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
  CheckOutlined,
  CloseOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  ExportOutlined,
  PaperClipOutlined,
  PlusOutlined,
  SendOutlined,
  StopOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { catalogApi } from '../../api/catalog.js';
import {
  APPROVAL_ACTION_LABELS,
  AUDIT_ACTION_LABELS,
  DELIVERY_STATUS,
  DOC_CONFIG,
  fmtMoney,
  salesOrderApi,
} from '../../api/inventory.js';
import { fmtQty } from '../../components/catalog.jsx';
import { useAuth } from '../../auth/AuthContext.jsx';
import { useCan } from '../../auth/usePermission.js';
import { DocumentReferencesBar } from '../../components/ReferenceLinks.jsx';
import { Link } from 'react-router-dom';
import InventoryDocModal, { DocStatusTag } from '../warehouse/InventoryDocModal.jsx';

let lineSeq = 1;
const blankLine = (o = {}) => ({
  _key: `so-${lineSeq++}`,
  itemId: null,
  unitId: null,
  qty: 1,
  unitPrice: 0,
  taxRate: 10,
  note: '',
  ...o,
});

export function DeliveryStatusTag({ status }) {
  const s = DELIVERY_STATUS[status] ?? { label: status, color: 'default' };
  return <Tag color={s.color}>{s.label}</Tag>;
}

export function CustomerReceiptTag({ status }) {
  const labels = { pending: ['default', 'Chưa xác nhận thực nhận'], departed: ['processing', 'Đã rời kho'],
    partial: ['orange', 'Khách xác nhận nhận thiếu'], received: ['green', 'Khách đã nhận đủ'] };
  const [color, label] = labels[status] ?? labels.pending;
  return <Tag color={color}>{label}</Tag>;
}

export default function SalesOrderModal({ orderId, open, onClose, onChanged }) {
  const { message, modal } = App.useApp();
  const { user } = useAuth();
  const { can } = useCan();
  const qc = useQueryClient();
  const [form] = Form.useForm();

  const [activeId, setActiveId] = useState(orderId);
  const documentFields = useDocumentExtraFields('DBH', activeId, open);
  const [editing, setEditing] = useState(!orderId);
  const [lines, setLines] = useState([blankLine()]);
  const [warnings, setWarnings] = useState([]);
  const [itemDetails, setItemDetails] = useState({});
  const [busy, setBusy] = useState(false);
  const [approveComment, setApproveComment] = useState('');
  const [reasonModal, setReasonModal] = useState({ open: false, action: null, attachment: null, title: '', desc: '', text: '' });
  const [linkedModal, setLinkedModal] = useState({ open: false, docId: null, initialValues: null });

  const itemsQ = useQuery({
    queryKey: ['items-select'],
    queryFn: () => catalogApi.items({ status: 'active', pageSize: 200 }).then((r) => r.data),
    enabled: open,
  });
  const customersQ = useQuery({
    queryKey: ['partners-customers'],
    queryFn: () => catalogApi.partners({ role: 'customer', status: 'active', pageSize: 200 }).then((r) => r.data),
    enabled: open,
  });

  const orderQ = useQuery({
    queryKey: ['sales-order', activeId],
    queryFn: () => salesOrderApi.get(activeId),
    enabled: open && !!activeId,
  });
  const order = activeId ? orderQ.data : null;
  const lineTable = useDocumentLineColumns(order, open);
  const voucher = useVoucherTemplate({ docType: 'DBH', documentId: activeId, open, definitions: documentFields.definitions, editing, lineTable });

  const historyQ = useQuery({
    queryKey: ['sales-order-history', activeId, order?.version],
    queryFn: () => salesOrderApi.history(activeId),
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
    setActiveId(orderId);
    setEditing(!orderId);
    setWarnings([]);
    setApproveComment('');
    if (!orderId && open) {
      const now = dayjs();
      form.setFieldsValue({
        docDate: now,
        postingDate: now,
        expectedDate: null,
        customerId: undefined,
        note: '',
      });
      setLines([blankLine()]);
    }
  }, [orderId, open, form]);

  useEffect(() => {
    if (!open || !order) return;
    form.setFieldsValue({
      docDate: dayjs(order.docDate),
      postingDate: dayjs(order.postingDate ?? order.docDate),
      expectedDate: order.expectedDate ? dayjs(order.expectedDate) : null,
      customerId: order.customerId,
      note: order.note,
    });
    setLines(
      (order.lines ?? []).map((l) => ({
        _key: `d-${l.id}`,
        id: l.id,
        itemId: l.itemId,
        unitId: l.unitId,
        qty: l.qty,
        unitPrice: l.unitPrice,
        taxRate: l.taxRate,
        deliveredBaseQty: l.deliveredBaseQty,
        baseQty: l.baseQty,
        baseUnitCode: l.baseUnitCode,
        note: l.note,
      })),
    );
    setWarnings(order.warnings ?? []);
    setEditing(order.status === 'draft' && order.createdBy === user?.id && can('SALES_ORDER', 'update'));
    (order.lines ?? []).forEach((l) => ensureItemMeta(l.itemId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order?.id, order?.version, open]);

  const customerOptions = useMemo(
    () => (customersQ.data ?? []).map((p) => ({ value: p.id, label: `${p.code} – ${p.name}` })),
    [customersQ.data],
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
    if (updated?.warnings) setWarnings(updated.warnings);
    qc.invalidateQueries({ queryKey: ['sales-order'] });
    qc.invalidateQueries({ queryKey: ['sales-orders'] });
    qc.invalidateQueries({ queryKey: ['sales-order-history'] });
    qc.invalidateQueries({ queryKey: ['pending-approvals'] });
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
      message.error('Đơn bán hàng phải có ít nhất 1 dòng hàng.');
      return null;
    }
    const payload = {
      docDate: vals.docDate.format('YYYY-MM-DD'),
      postingDate: (vals.postingDate ?? vals.docDate).format('YYYY-MM-DD'),
      expectedDate: vals.expectedDate ? vals.expectedDate.format('YYYY-MM-DD') : null,
      customerId: vals.customerId,
      note: vals.note ?? '',
      lines: lines.map((l) => ({
        itemId: l.itemId,
        unitId: l.unitId,
        qty: Number(l.qty),
        unitPrice: Number(l.unitPrice ?? 0),
        taxRate: Number(l.taxRate ?? 0),
        note: l.note ?? '',
      })),
      ...(order ? { version: order.version } : {}),
    };
    setBusy(true);
    try {
      const withFields = { ...payload, extraFields: documentFields.payload, lineTable: lineTable.payload(lines) };
      const saved = activeId ? await salesOrderApi.update(activeId, withFields) : await salesOrderApi.create(withFields);
      documentFields.saved();
      message.success(activeId ? `Đã cập nhật ${saved.docNo}.` : `Đã tạo đơn bán hàng ${saved.docNo}.`);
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

  const onSubmit = async () => {
    let cur = order;
    if (editing || !activeId) {
      cur = await save();
      if (!cur) return;
    }
    await runAction(() => salesOrderApi.submit(cur.id, { version: cur.version }), `Đã gửi duyệt ${cur.docNo}.`);
  };

  const onApprove = async () => {
    await runAction(
      () => salesOrderApi.approve(order.id, { version: order.version, comment: approveComment }),
      order.pendingLevel === 2 ? `Đã duyệt cấp 2 đơn bán ${order.docNo}.` : `Đã duyệt cấp 1 đơn bán ${order.docNo}.`,
    );
    setApproveComment('');
  };

  const openReasonAction = (action, attachment = null) => {
    const map = {
      reject: { title: `Từ chối duyệt ${order.docNo}`, desc: 'Đơn sẽ quay về Nháp. Bắt buộc nhập lý do từ chối:' },
      cancel: { title: `Hủy đơn bán hàng ${order.docNo}`, desc: 'Đơn sẽ chuyển sang trạng thái Hủy. Bắt buộc nhập lý do hủy:' },
      remove_attachment: {
        title: `Gỡ tệp "${attachment?.originalName}"`,
        desc: 'Tệp vẫn được lưu vết trong Lịch sử chứng từ. Bắt buộc nhập lý do gỡ tệp:',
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
    let res;
    if (reasonModal.action === 'reject') {
      res = await runAction(() => salesOrderApi.reject(order.id, { version: order.version, comment: txt }), `Đã từ chối ${order.docNo}.`);
    } else if (reasonModal.action === 'cancel') {
      res = await runAction(() => salesOrderApi.cancel(order.id, { version: order.version, comment: txt }), `Đã hủy ${order.docNo}.`);
    } else if (reasonModal.action === 'remove_attachment' && reasonModal.attachment) {
      res = await runAction(async () => {
        await salesOrderApi.deleteAttachment(order.id, reasonModal.attachment.id, txt);
        return order;
      }, `Đã gỡ tệp "${reasonModal.attachment.originalName}".`);
    }
    if (res) setReasonModal({ open: false, action: null, attachment: null, title: '', desc: '', text: '' });
  };

  const onCreateIssueFromSo = async () => {
    setBusy(true);
    try {
      const rem = await salesOrderApi.remaining(order.id);
      if (!rem.lines?.length) {
        message.info('Đơn bán này không còn số lượng chờ giao (kể cả các phiếu nháp/chờ duyệt).');
        return;
      }
      setLinkedModal({
        open: true,
        docId: null,
        initialValues: {
          reason: 'sales',
          partnerId: order.customerId,
          sourceType: 'DBH',
          sourceId: order.id,
          sourceDocNo: order.docNo,
          note: `Xuất bán hàng theo đơn ${order.docNo}`,
          lines: rem.lines.map((l) => ({
            itemId: l.itemId,
            unitId: l.unitId,
            qty: l.remainingQty,
            unitCost: 0,
            sourceLineId: l.lineId,
          })),
        },
      });
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const onUploadAttachment = async (file) => {
    setBusy(true);
    try {
      await salesOrderApi.uploadAttachment(order.id, file);
      message.success(`Đã đính kèm tệp "${file.name}".`);
      notifyAndRefresh(order);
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

  const isPending = order && (order.status === 'pending_l1' || order.status === 'pending_l2');
  const isDraft = !order || order.status === 'draft';
  const isApproved = order?.status === 'approved';
  const isCreator = !order || order.createdBy === user?.id;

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
            <b>{order?.lines?.find((x) => `d-${x.id}` === r._key)?.itemCode}</b> –{' '}
            {order?.lines?.find((x) => `d-${x.id}` === r._key)?.itemName}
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
          order?.lines?.find((x) => `d-${x.id}` === r._key)?.unitCode
        ),
    },
    {
      title: 'SL bán *',
      receiptField: 'qty', receiptSource: 'standard',
      width: 105,
      align: 'right',
      render: (_, r) =>
        editing ? (
          <InputNumber placeholder="Nhập sL bán" min={0.001} style={{ width: '100%' }} value={r.qty} onChange={(v) => updateLine(r._key, { qty: v })} />
        ) : (
          fmtQty(r.qty)
        ),
    },
    ...(order && !editing
      ? [
          {
            title: 'Ghi sổ xuất / khách nhận (ĐVT chính)',
            receiptField: 'progress', receiptSource: 'standard',
            width: 145,
            align: 'right',
            render: (_, r) => {
              const dl = order.lines?.find((x) => `d-${x.id}` === r._key);
              const actual = order?.shipping?.lines.find((row) => row.id === dl?.id);
              return dl ? `${fmtQty(dl.deliveredBaseQty)} / ${actual?.receivedQty == null ? 'Chưa xác nhận' : fmtQty(actual.receivedQty)} ${dl.baseUnitCode}` : '—';
            },
          },
        ]
      : []),
    {
      title: 'Đơn giá bán',
      receiptField: 'cost', receiptSource: 'standard',
      width: 120,
      align: 'right',
      render: (_, r) =>
        editing ? (
          <InputNumber placeholder="Nhập đơn giá bán" min={0} style={{ width: '100%' }} value={r.unitPrice} onChange={(v) => updateLine(r._key, { unitPrice: v })} />
        ) : (
          fmtMoney(r.unitPrice)
        ),
    },
    {
      title: 'VAT (%)',
      receiptField: 'vat', receiptSource: 'standard',
      width: 85,
      align: 'right',
      render: (_, r) =>
        editing ? (
          <InputNumber placeholder="Nhập vAT (%)" min={0} max={100} style={{ width: '100%' }} value={r.taxRate} onChange={(v) => updateLine(r._key, { taxRate: v })} />
        ) : (
          `${r.taxRate}%`
        ),
    },
    ...(voucher.standard ? [] : renderDocumentLineColumns(lineTable, editing, voucher.customSettings)),
    {
      title: 'Tiền hàng',
      receiptField: 'amount', receiptSource: 'standard',
      width: 115,
      align: 'right',
      render: (_, r) => fmtMoney(Math.round((Number(r.qty) || 0) * (Number(r.unitPrice) || 0))),
    },
    {
      title: 'Tiền thuế',
      receiptField: 'taxAmount', receiptSource: 'standard',
      width: 105,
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
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
      <div>
        {isPending && order.cannotApproveReason && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {order.cannotApproveReason}
          </Typography.Text>
        )}
      </div>
      <Space wrap>
        {isDraft && isCreator && editing && can('SALES_ORDER', activeId ? 'update' : 'create') && (
          <>
            <Button onClick={save} loading={busy}>
              Lưu Nháp
            </Button>
            <Button type="primary" icon={<SendOutlined />} onClick={onSubmit} loading={busy}>
              Gửi duyệt
            </Button>
          </>
        )}
        {order?.status === 'draft' && isCreator && can('SALES_ORDER', 'cancel') && (
          <Button danger icon={<StopOutlined />} onClick={() => openReasonAction('cancel')} loading={busy}>
            Hủy đơn
          </Button>
        )}
        {isPending && isCreator && !editing && can('SALES_ORDER', 'update') && (
          <Button
            icon={<EditOutlined />}
            onClick={() =>
              modal.confirm({
                title: 'Sửa đơn đang chờ duyệt?',
                content: 'Lưu sửa sẽ đưa đơn về Nháp và mất các lượt duyệt đã có (BR-D3).',
                onOk: () => setEditing(true),
              })
            }
          >
            Sửa (về Nháp)
          </Button>
        )}
        {isPending && isCreator && editing && (
          <Button type="primary" onClick={save} loading={busy}>
            Lưu sửa (về Nháp)
          </Button>
        )}
        {isPending && !editing && order.canApproveNow && (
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
            <Button type="primary" icon={<CheckOutlined />} onClick={onApprove} loading={busy}>
              {order.pendingLevel === 2 ? 'Duyệt cấp 2' : 'Duyệt cấp 1'}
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
        width={1180}
        destroyOnClose
        title={
          <div className="warehouse-voucher-heading">
            <Space wrap className="warehouse-voucher-controls">
              <span>Đơn bán hàng</span>
              {order && <Tag color="blue">{order.docNo}</Tag>}
              {order && <DocStatusTag status={order.status} />}
              {order && <DeliveryStatusTag status={order.deliveryStatus} />}
              {order && <CustomerReceiptTag status={order.receivedStatus} />}
              <ReceiptTemplateMenu key={activeId ?? 'new'} {...voucher.menu} documentLabel="đơn bán hàng" />
              {order && (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  v{order.version}
                </Typography.Text>
              )}
            </Space>
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: 11, color: '#888', fontWeight: 400 }}>Tổng thanh toán (gồm VAT)</div>
              <div style={{ fontSize: 20, fontWeight: 700, color: '#1677ff', lineHeight: 1.1 }}>{fmtMoney(totals.grandTotal)} đ</div>
            </div>
          </div>
        }
        footer={activeId && (orderQ.isLoading || orderQ.isError) ? null : footer}
      >
        {activeId && orderQ.isError ? (
          <Alert type="error" showIcon message={orderQ.error?.message || 'Không tải được chứng từ.'} />
        ) : activeId && orderQ.isLoading ? (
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
                label: 'Nội dung đơn bán',
                children: (
                  <>
                    {warnings.length > 0 && (
                      <Alert
                        type="warning"
                        showIcon
                        style={{ marginBottom: 12 }}
                        message="Cảnh báo tồn kho khả dụng (đơn bán không tự động giữ hàng; nếu cần giữ hàng, thao tác tại Kho → Giữ hàng)"
                        description={
                          <ul style={{ margin: 0, paddingLeft: 18 }}>
                            {warnings.map((w, idx) => (
                              <li key={idx}>{w.message}</li>
                            ))}
                          </ul>
                        }
                      />
                    )}
                    {isApproved && order.deliveryStatus !== 'delivered' && can('INV_ISSUE', 'create') && (
                      <Alert
                        type="success"
                        showIcon
                        style={{ marginBottom: 12 }}
                        message="Đơn bán đã duyệt — lập phiếu xuất kho theo số lượng còn lại (hỗ trợ gợi ý FEFO):"
                        action={
                          <Button type="primary" size="small" icon={<ExportOutlined />} onClick={onCreateIssueFromSo} loading={busy}>
                            Lập phiếu xuất kho
                          </Button>
                        }
                      />
                    )}
                    <Form form={form} layout="vertical" disabled={!editing}>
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
                          <Form.Item name="postingDate" label="Ngày hạch toán" rules={[{ required: true }]}>
                            <DatePicker placeholder="Chọn ngày hạch toán (dd/mm/yyyy)" format="DD/MM/YYYY" style={{ width: '100%' }} />
                          </Form.Item>
                        </Col>
                        <Col span={4}>
                          <Form.Item name="expectedDate" label="Ngày giao dự kiến">
                            <DatePicker placeholder="Chọn ngày giao dự kiến (dd/mm/yyyy)" format="DD/MM/YYYY" style={{ width: '100%' }} />
                          </Form.Item>
                        </Col>
                        <Col span={12}>
                          <Form.Item name="customerId" label="Khách hàng *" rules={[{ required: true, message: 'Chọn khách hàng.' }]}>
                            <Select showSearch optionFilterProp="label" placeholder="Chọn khách hàng" options={customerOptions} />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Form.Item name="note" label="Diễn giải">
                        <Input placeholder="Ghi chú đơn bán hàng" />
                      </Form.Item>
                    </Form>

                    <DocumentExtraFields fields={documentFields} disabled={!editing || !isDraft || !isCreator} presentation={voucher.layout?.info} />
                    {order && <DeliveryPaymentPanel key={order.id} orderId={order.id} />}
                    {order?.shipping?.trips.length > 0 && can('INV_ISSUE', 'view') && (
                      <Space wrap style={{ marginBottom: 12 }}>
                        <Typography.Text strong>Chuyến giao</Typography.Text>
                        {order.shipping.trips.map((trip) => <Link key={trip.id} to={`/warehouse/delivery?open=${trip.id}`}>{trip.docNo}</Link>)}
                      </Space>
                    )}
                    {activeId && (
                      <div style={{ padding: '6px 10px', background: '#fafafa', border: '1px solid #f0f0f0', borderRadius: 6, marginBottom: 10 }}>
                        <DocumentReferencesBar docType="DBH" docId={activeId} />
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
                            <b>Tổng cộng ({lines.length} dòng)</b>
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

                    {order && (
                      <>
                        <Divider orientation="left" style={{ margin: '14px 0 8px' }}>
                          Phiếu xuất kho liên kết ({order.linkedIssues?.length ?? 0})
                        </Divider>
                        <Table
                          size="small"
                          rowKey="id"
                          pagination={false}
                          dataSource={order.linkedIssues ?? []}
                          columns={[
                            {
                              title: 'Số phiếu',
                              dataIndex: 'docNo',
                              width: 145,
                              render: (v, r) => (
                                <Button
                                  type="link"
                                  style={{ padding: 0 }}
                                  onClick={() => setLinkedModal({ open: true, docId: r.id, initialValues: null })}
                                >
                                  {v}
                                </Button>
                              ),
                            },
                            { title: 'Kho', dataIndex: 'warehouseCode', width: 95 },
                            { title: 'Ngày HT', dataIndex: 'postingDate', width: 105, render: (v) => dayjs(v).format('DD/MM/YYYY') },
                            { title: 'Lý do', render: (_, r) => DOC_CONFIG[r.docType]?.reasons?.[r.reason] ?? r.reason },
                            { title: 'Trạng thái', dataIndex: 'status', width: 135, render: (s) => <DocStatusTag status={s} /> },
                            { title: 'Tổng giá vốn (tạm)', dataIndex: 'totalAmount', width: 140, align: 'right', render: fmtMoney },
                          ]}
                        />

                        <Divider orientation="left" style={{ margin: '14px 0 8px' }}>
                          <Space>
                            <PaperClipOutlined />
                            <span>Đính kèm ({order.attachments?.length ?? 0})</span>
                          </Space>
                        </Divider>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            PDF, JPG, PNG, XLSX, DOCX (tối đa 5 MB). Đơn đã duyệt chỉ được thêm, không được gỡ tệp.
                          </Typography.Text>
                          {((isApproved && (can('SALES_ORDER', 'update') || can('SALES_ORDER', 'approve'))) ||
                            (!isApproved && order.status !== 'cancelled' && isCreator && (can('SALES_ORDER', 'create') || can('SALES_ORDER', 'update')))) && (
                            <Upload accept=".pdf,.jpg,.jpeg,.png,.xlsx,.docx" showUploadList={false} beforeUpload={onUploadAttachment} disabled={busy}>
                              <Button size="small" icon={<UploadOutlined />} loading={busy}>
                                Thêm tệp đính kèm
                              </Button>
                            </Upload>
                          )}
                        </div>
                        {order.attachments?.length > 0 && (
                          <List
                            size="small"
                            bordered
                            dataSource={order.attachments}
                            renderItem={(att) => (
                              <List.Item
                                actions={[
                                  <Button
                                    key="dl"
                                    type="link"
                                    size="small"
                                    icon={<DownloadOutlined />}
                                    onClick={() => salesOrderApi.downloadAttachment(order.id, att.id, att.originalName).catch((e) => message.error(e.message))}
                                  >
                                    Tải về
                                  </Button>,
                                  !isApproved && order.status !== 'cancelled' && isCreator && can('SALES_ORDER', 'update') && (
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
                key: 'history',
                label: 'Lịch sử chứng từ',
                disabled: !order,
                children: (
                  <>
                    <Alert
                      type="info"
                      showIcon
                      style={{ marginBottom: 12 }}
                      message={`Cấu hình duyệt DBH: ${approvalSummary(order?.approvalConfig)}`}
                    />
                    <Typography.Title level={5} style={{ marginTop: 0 }}>
                      Nhật ký thay đổi (chỉ xem)
                    </Typography.Title>
                    <Table
                      size="small"
                      rowKey="id"
                      loading={historyQ.isLoading}
                      pagination={{ pageSize: 12 }}
                      dataSource={historyQ.data?.timeline ?? []}
                      columns={[
                        { title: 'Thời điểm', dataIndex: 'occurredAt', width: 155, render: (v) => dayjs(v).format('DD/MM/YYYY HH:mm:ss') },
                        {
                          title: 'Hành động',
                          dataIndex: 'action',
                          width: 155,
                          render: (a) => {
                            const m = AUDIT_ACTION_LABELS[a] ?? { label: a, color: 'default' };
                            return <Tag color={m.color}>{m.label}</Tag>;
                          },
                        },
                        { title: 'Người thực hiện', dataIndex: 'userName', width: 150 },
                        { title: 'IP', dataIndex: 'ip', width: 110 },
                        { title: 'Ghi chú / Lý do', dataIndex: 'comment' },
                      ]}
                    />
                    {(historyQ.data?.approvalHistories?.length ?? 0) > 0 && (
                      <>
                        <Divider orientation="left">Lịch sử duyệt</Divider>
                        <Table
                          size="small"
                          rowKey="id"
                          pagination={false}
                          dataSource={historyQ.data?.approvalHistories ?? []}
                          columns={[
                            { title: 'Thời điểm', dataIndex: 'actedAt', width: 155, render: (v) => dayjs(v).format('DD/MM/YYYY HH:mm:ss') },
                            { title: 'Cấp', dataIndex: 'level', width: 65, render: (v) => (v ? `Cấp ${v}` : '—') },
                            { title: 'Thao tác', dataIndex: 'action', width: 120, render: (a) => APPROVAL_ACTION_LABELS[a] ?? a },
                            { title: 'Người thực hiện', dataIndex: 'actorName', width: 160 },
                            { title: 'Ý kiến / Lý do', dataIndex: 'comment' },
                          ]}
                        />
                      </>
                    )}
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

      {linkedModal.open && (
        <InventoryDocModal
          docType="XK"
          docId={linkedModal.docId}
          initialValues={linkedModal.initialValues}
          open={linkedModal.open}
          onClose={() => setLinkedModal({ open: false, docId: null, initialValues: null })}
          onChanged={() => notifyAndRefresh(order)}
        />
      )}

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
