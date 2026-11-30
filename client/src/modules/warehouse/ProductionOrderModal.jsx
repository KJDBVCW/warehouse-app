import { approvalSummary } from '../../components/approvalSummary.js';
import { DocumentExtraFields, useDocumentExtraFields } from '../../components/DocumentExtraFields.jsx';
import ReceiptTemplateMenu from './ReceiptTemplateMenu.jsx';
import useVoucherTemplate from './useVoucherTemplate.js';
import { arrangeVoucherDetails } from './receiptLayout.js';
import CatalogItemSelect from '../../components/CatalogItemSelect.jsx';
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
  Modal,
  Row,
  Select,
  Space,
  Spin,
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import {
  CheckOutlined,
  CloseOutlined,
  EditOutlined,
  ExportOutlined,
  ImportOutlined,
  LockOutlined,
  SendOutlined,
  StopOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { catalogApi } from '../../api/catalog.js';
import { AUDIT_ACTION_LABELS, DOC_CONFIG, fmtMoney, productionApi } from '../../api/inventory.js';
import { fmtQty } from '../../components/catalog.jsx';
import { useAuth } from '../../auth/AuthContext.jsx';
import { useCan } from '../../auth/usePermission.js';
import { DocumentReferencesBar } from '../../components/ReferenceLinks.jsx';
import InventoryDocModal, { DocStatusTag } from './InventoryDocModal.jsx';

export default function ProductionOrderModal({ orderId, open, onClose, onChanged }) {
  const { message, modal } = App.useApp();
  const { user } = useAuth();
  const { can } = useCan();
  const qc = useQueryClient();
  const [form] = Form.useForm();

  const [activeId, setActiveId] = useState(orderId);
  const documentFields = useDocumentExtraFields('LSX', activeId, open);
  const voucher = useVoucherTemplate({ docType: 'LSX', documentId: activeId, open, definitions: documentFields.definitions });
  const [editing, setEditing] = useState(!orderId);
  const [busy, setBusy] = useState(false);
  const [approveComment, setApproveComment] = useState('');
  const [reasonModal, setReasonModal] = useState({ open: false, action: null, title: '', desc: '', text: '' });
  const [linkedModal, setLinkedModal] = useState({ open: false, docType: 'XK', docId: null, initialValues: null });

  useEffect(() => {
    setActiveId(orderId);
    setEditing(!orderId);
    setApproveComment('');
    if (!orderId && open) {
      const now = dayjs();
      form.setFieldsValue({
        docDate: now,
        postingDate: now,
        itemId: undefined,
        plannedQty: 1,
        materialWarehouseId: undefined,
        finishedWarehouseId: undefined,
        note: '',
      });
    }
  }, [orderId, open, form]);

  const orderQ = useQuery({
    queryKey: ['production-order', activeId],
    queryFn: () => productionApi.get(activeId),
    enabled: open && !!activeId,
  });
  const order = activeId ? orderQ.data : null;

  const varianceQ = useQuery({
    queryKey: ['production-order-variance', activeId, order?.version],
    queryFn: () => productionApi.variance(activeId),
    enabled: open && !!activeId,
  });

  const historyQ = useQuery({
    queryKey: ['production-order-history', activeId, order?.version],
    queryFn: () => productionApi.history(activeId),
    enabled: open && !!activeId,
  });

  const warehousesQ = useQuery({
    queryKey: ['warehouses-mine'],
    queryFn: () => catalogApi.warehouses({ mine: true }),
    enabled: open,
  });

  useEffect(() => {
    if (!open || !order) return;
    form.setFieldsValue({
      docDate: dayjs(order.docDate),
      postingDate: dayjs(order.postingDate ?? order.docDate),
      itemId: order.itemId,
      plannedQty: order.plannedQty,
      materialWarehouseId: order.materialWarehouseId,
      finishedWarehouseId: order.finishedWarehouseId,
      note: order.note,
    });
    setEditing(order.status === 'draft' && order.createdBy === user?.id && can('PRODUCTION_ORDER', 'update'));
  }, [order, open, form, user?.id, can]);

  const activeWarehouses = useMemo(() => (warehousesQ.data ?? []).filter((w) => w.status === 'active'), [warehousesQ.data]);
  const scrapWarehouse = useMemo(() => activeWarehouses.find((w) => w.type === 'scrap'), [activeWarehouses]);

  const notifyAndRefresh = (updated) => {
    if (updated?.id) setActiveId(updated.id);
    qc.invalidateQueries({ queryKey: ['production-order'] });
    qc.invalidateQueries({ queryKey: ['production-orders'] });
    qc.invalidateQueries({ queryKey: ['production-order-variance'] });
    qc.invalidateQueries({ queryKey: ['production-order-history'] });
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
    const payload = {
      docDate: vals.docDate.format('YYYY-MM-DD'),
      postingDate: (vals.postingDate ?? vals.docDate).format('YYYY-MM-DD'),
      itemId: vals.itemId,
      plannedQty: Number(vals.plannedQty),
      materialWarehouseId: vals.materialWarehouseId,
      finishedWarehouseId: vals.finishedWarehouseId,
      note: vals.note,
      ...(order ? { version: order.version } : {}),
    };
    setBusy(true);
    try {
      const withFields = { ...payload, extraFields: documentFields.payload };
      const saved = activeId ? await productionApi.update(activeId, withFields) : await productionApi.create(withFields);
      documentFields.saved();
      message.success(activeId ? `Đã cập nhật ${saved.docNo}.` : `Đã tạo lệnh sản xuất ${saved.docNo}.`);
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
      message.error(err.message);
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
    await runAction(() => productionApi.submit(cur.id, { version: cur.version }), `Đã gửi duyệt ${cur.docNo}.`);
  };

  const onApprove = async () => {
    await runAction(
      () => productionApi.approve(order.id, { version: order.version, comment: approveComment }),
      order.pendingLevel === 2 ? `Đã duyệt cấp 2 lệnh ${order.docNo}.` : `Đã duyệt cấp 1 lệnh ${order.docNo}.`,
    );
    setApproveComment('');
  };

  const openReasonAction = (action) => {
    const map = {
      reject: { title: `Từ chối duyệt ${order.docNo}`, desc: 'Lệnh sẽ về trạng thái Nháp. Bắt buộc nhập lý do từ chối:' },
      cancel: { title: `Hủy lệnh sản xuất ${order.docNo}`, desc: 'Lệnh sẽ bị hủy vĩnh viễn. Bắt buộc nhập lý do hủy:' },
      close: {
        title: `Đóng lệnh sản xuất ${order.docNo} (BR16)`,
        desc: 'Sau khi đóng sẽ không thể lập thêm phiếu xuất NVL, nhập thành phẩm, nhập phế liệu hay trả NVL cho lệnh này. Ghi chú đóng lệnh (tùy chọn):',
      },
    };
    setReasonModal({ open: true, action, ...map[action], text: '' });
  };

  const onConfirmReason = async () => {
    const txt = reasonModal.text.trim();
    if (reasonModal.action !== 'close' && !txt) {
      message.error('Bắt buộc nhập lý do.');
      return;
    }
    let res;
    if (reasonModal.action === 'reject') {
      res = await runAction(() => productionApi.reject(order.id, { version: order.version, comment: txt }), `Đã từ chối ${order.docNo}.`);
    } else if (reasonModal.action === 'cancel') {
      res = await runAction(() => productionApi.cancel(order.id, { version: order.version, comment: txt }), `Đã hủy ${order.docNo}.`);
    } else if (reasonModal.action === 'close') {
      res = await runAction(() => productionApi.close(order.id, { version: order.version, comment: txt }), `Đã đóng lệnh sản xuất ${order.docNo}.`);
    }
    if (res) setReasonModal({ open: false, action: null, title: '', desc: '', text: '' });
  };

  const openQuickDoc = (kind) => {
    if (!order) return;
    if (kind === 'issue_material') {
      setLinkedModal({
        open: true,
        docType: 'XK',
        docId: null,
        initialValues: {
          reason: 'production_material',
          warehouseId: order.materialWarehouseId,
          sourceType: 'LSX',
          sourceId: order.id,
          sourceDocNo: order.docNo,
          note: `Xuất NVL cho lệnh sản xuất ${order.docNo}`,
          lines: (order.materials ?? []).map((m) => ({
            itemId: m.itemId,
            unitId: m.unitId,
            qty: Math.max(0.001, Number((m.bomQty - m.issuedQty / (m.ratio || 1)).toFixed(3)) || m.bomQty),
            unitCost: 0,
          })),
        },
      });
    } else if (kind === 'receive_finished') {
      setLinkedModal({
        open: true,
        docType: 'NK',
        docId: null,
        initialValues: {
          reason: 'production_finished',
          warehouseId: order.finishedWarehouseId,
          sourceType: 'LSX',
          sourceId: order.id,
          sourceDocNo: order.docNo,
          note: `Nhập thành phẩm từ lệnh sản xuất ${order.docNo}`,
          lines: [
            {
              itemId: order.itemId,
              unitId: order.baseUnitId,
              qty: Math.max(0.001, Number((order.plannedQty - order.finishedQty).toFixed(3)) || order.plannedQty),
              unitCost: order.itemPlannedCost > 0 ? order.itemPlannedCost : undefined,
            },
          ],
        },
      });
    } else if (kind === 'receive_scrap') {
      setLinkedModal({
        open: true,
        docType: 'NK',
        docId: null,
        initialValues: {
          reason: 'production_scrap',
          warehouseId: scrapWarehouse?.id,
          sourceType: 'LSX',
          sourceId: order.id,
          sourceDocNo: order.docNo,
          note: `Nhập phế liệu sản xuất từ lệnh ${order.docNo}`,
        },
      });
    } else if (kind === 'return_material') {
      setLinkedModal({
        open: true,
        docType: 'NK',
        docId: null,
        initialValues: {
          reason: 'material_return',
          warehouseId: order.materialWarehouseId,
          sourceType: 'LSX',
          sourceId: order.id,
          sourceDocNo: order.docNo,
          note: `Trả NVL thừa từ lệnh sản xuất ${order.docNo}`,
        },
      });
    }
  };

  const isPending = order && (order.status === 'pending_l1' || order.status === 'pending_l2');
  const isDraft = !order || order.status === 'draft';
  const isApproved = order?.status === 'approved';
  const isCreator = !order || order.createdBy === user?.id;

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
        {isDraft && isCreator && editing && can('PRODUCTION_ORDER', activeId ? 'update' : 'create') && (
          <>
            <Button onClick={save} loading={busy}>
              Lưu Nháp
            </Button>
            <Button type="primary" icon={<SendOutlined />} onClick={onSubmit} loading={busy}>
              Gửi duyệt
            </Button>
          </>
        )}
        {order?.status === 'draft' && isCreator && can('PRODUCTION_ORDER', 'cancel') && (
          <Button danger icon={<StopOutlined />} onClick={() => openReasonAction('cancel')} loading={busy}>
            Hủy lệnh
          </Button>
        )}
        {isPending && isCreator && !editing && can('PRODUCTION_ORDER', 'update') && (
          <Button
            icon={<EditOutlined />}
            onClick={() =>
              modal.confirm({
                title: 'Sửa lệnh đang chờ duyệt?',
                content: 'Lưu sửa sẽ đưa lệnh về Nháp và mất các lượt duyệt đã có (BR-D3).',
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
        {isApproved && can('PRODUCTION_ORDER', 'run') && (
          <Button danger icon={<LockOutlined />} onClick={() => openReasonAction('close')} loading={busy}>
            Đóng lệnh SX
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
        width={1120}
        destroyOnClose
        title={
          <Space wrap className="warehouse-voucher-controls">
            <span>Lệnh sản xuất</span>
            {order && <Tag color="blue">{order.docNo}</Tag>}
            {order && <DocStatusTag status={order.status} />}
            <ReceiptTemplateMenu key={activeId ?? 'new'} {...voucher.menu} documentLabel="lệnh sản xuất" />
            {order && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                v{order.version}
              </Typography.Text>
            )}
          </Space>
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
                label: 'Nội dung & Phiếu kho liên kết',
                children: (
                  <>
                    {isApproved && (
                      <Alert
                        type="success"
                        showIcon
                        style={{ marginBottom: 12 }}
                        message="Lệnh sản xuất đã được duyệt — lập các phiếu kho liên kết trực tiếp:"
                        description={
                          <Space wrap style={{ marginTop: 6 }}>
                            {can('INV_ISSUE', 'create') && (
                              <Button size="small" type="primary" icon={<ExportOutlined />} onClick={() => openQuickDoc('issue_material')}>
                                Xuất NVL
                              </Button>
                            )}
                            {can('INV_RECEIPT', 'create') && (
                              <>
                                <Button size="small" icon={<ImportOutlined />} onClick={() => openQuickDoc('receive_finished')}>
                                  Nhập thành phẩm (tự sinh lô)
                                </Button>
                                <Button size="small" icon={<ImportOutlined />} onClick={() => openQuickDoc('receive_scrap')}>
                                  Nhập phế liệu
                                </Button>
                                <Button size="small" icon={<ImportOutlined />} onClick={() => openQuickDoc('return_material')}>
                                  Trả NVL thừa
                                </Button>
                              </>
                            )}
                          </Space>
                        }
                      />
                    )}

                    <Form form={form} layout="vertical" disabled={!editing}>
                      <Row gutter={12}>
                        <Col span={4}>
                          <Form.Item name="docDate" label="Ngày lệnh" rules={[{ required: true }]}>
                            <DatePicker placeholder="Chọn ngày lệnh (dd/mm/yyyy)"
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
                        <Col span={8}>
                          <Form.Item name="itemId" label="Thành phẩm (có định mức SX hiệu lực)" rules={[{ required: true, message: 'Chọn thành phẩm.' }]}>
                            <CatalogItemSelect status="active"
                              placeholder="Chọn thành phẩm"
                            />
                          </Form.Item>
                        </Col>
                        <Col span={4}>
                          <Form.Item name="plannedQty" label="SL kế hoạch" rules={[{ required: true, message: 'Nhập số lượng.' }]}>
                            <InputNumber placeholder="Nhập sL kế hoạch" min={0.001} style={{ width: '100%' }} />
                          </Form.Item>
                        </Col>
                        <Col span={4}>
                          <Form.Item label="Đã nhập TP / Phế liệu">
                            <Input readOnly value={order ? `${fmtQty(order.finishedQty)} / ${fmtQty(order.scrapQty)}` : '0 / 0'} />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Row gutter={12}>
                        <Col span={8}>
                          <Form.Item name="materialWarehouseId" label="Kho NVL" rules={[{ required: true, message: 'Chọn kho NVL.' }]}>
                            <Select placeholder="Chọn kho NVL"
                              showSearch
                              optionFilterProp="label"
                              options={activeWarehouses.map((w) => ({ value: w.id, label: `${w.code} – ${w.name}` }))}
                            />
                          </Form.Item>
                        </Col>
                        <Col span={8}>
                          <Form.Item name="finishedWarehouseId" label="Kho thành phẩm" rules={[{ required: true, message: 'Chọn kho TP.' }]}>
                            <Select placeholder="Chọn kho thành phẩm"
                              showSearch
                              optionFilterProp="label"
                              options={activeWarehouses.map((w) => ({ value: w.id, label: `${w.code} – ${w.name}` }))}
                            />
                          </Form.Item>
                        </Col>
                        <Col span={8}>
                          <Form.Item name="note" label="Diễn giải *" rules={[{ required: true, whitespace: true, message: 'Bắt buộc nhập diễn giải.' }]}>
                            <Input placeholder="Mô tả lô / kế hoạch sản xuất" />
                          </Form.Item>
                        </Col>
                      </Row>
                    </Form>

                    <DocumentExtraFields fields={documentFields} disabled={!editing || !isDraft || !isCreator} presentation={voucher.layout?.info} />
                    {activeId && (
                      <div style={{ padding: '6px 10px', background: '#fafafa', border: '1px solid #f0f0f0', borderRadius: 6, marginBottom: 10 }}>
                        <DocumentReferencesBar docType="LSX" docId={activeId} />
                      </div>
                    )}

                    {order && (
                      <>
                        <Divider orientation="left" style={{ margin: '10px 0' }}>
                          Nguyên vật liệu theo định mức ({order.materials?.length ?? 0})
                        </Divider>
                        <Table
                          size="small"
                          rowKey="id"
                          pagination={false}
                          dataSource={order.materials ?? []}
                          columns={arrangeVoucherDetails([
                            { title: 'Mã NVL', dataIndex: 'itemCode', width: 120 },
                            { title: 'Tên NVL', dataIndex: 'itemName' },
                            { title: 'ĐVT chính', dataIndex: 'baseUnitCode', width: 85 },
                            { title: 'Định mức', dataIndex: 'bomBaseQty', width: 100, align: 'right', render: fmtQty },
                            { title: 'Đã xuất', dataIndex: 'issuedQty', width: 100, align: 'right', render: fmtQty },
                            { title: 'Đã trả', dataIndex: 'returnedQty', width: 95, align: 'right', render: fmtQty },
                            { title: 'Thực dùng', dataIndex: 'netUsedQty', width: 100, align: 'right', render: fmtQty },
                            {
                              title: 'Chênh lệch',
                              dataIndex: 'varianceQty',
                              width: 110,
                              align: 'right',
                              render: (v) => <Tag color={v > 0 ? 'red' : v < 0 ? 'green' : 'default'}>{v > 0 ? `+${fmtQty(v)}` : fmtQty(v)}</Tag>,
                            },
                          ], voucher.layout)}
                        />

                        <Divider orientation="left" style={{ margin: '14px 0 10px' }}>
                          Phiếu nhập / xuất kho của lệnh ({order.linkedDocuments?.length ?? 0})
                        </Divider>
                        <Table
                          size="small"
                          rowKey="id"
                          pagination={false}
                          dataSource={order.linkedDocuments ?? []}
                          columns={[
                            {
                              title: 'Số phiếu',
                              dataIndex: 'docNo',
                              width: 140,
                              render: (v, r) => (
                                <Button
                                  type="link"
                                  style={{ padding: 0 }}
                                  onClick={() => setLinkedModal({ open: true, docType: r.docType, docId: r.id, initialValues: null })}
                                >
                                  {v}
                                </Button>
                              ),
                            },
                            { title: 'Loại', dataIndex: 'docType', width: 70 },
                            { title: 'Lý do', render: (_, r) => DOC_CONFIG[r.docType]?.reasons[r.reason] ?? r.reason },
                            { title: 'Kho', dataIndex: 'warehouseCode', width: 95 },
                            { title: 'Ngày HT', dataIndex: 'postingDate', width: 100, render: (v) => dayjs(v).format('DD/MM/YYYY') },
                            { title: 'Trạng thái', dataIndex: 'status', width: 130, render: (s) => <DocStatusTag status={s} /> },
                            { title: 'Tổng tiền', dataIndex: 'totalAmount', width: 120, align: 'right', render: fmtMoney },
                          ]}
                        />
                      </>
                    )}
                  </>
                ),
              },
              {
                key: 'variance',
                label: 'Định mức – Thực tế',
                disabled: !order,
                children: (
                  <Table
                    size="small"
                    rowKey="itemId"
                    loading={varianceQ.isLoading}
                    pagination={false}
                    dataSource={varianceQ.data?.materials ?? []}
                    columns={[
                      { title: 'NVL', render: (_, r) => `${r.itemCode} – ${r.itemName}` },
                      { title: 'ĐVT', dataIndex: 'baseUnitCode', width: 75 },
                      { title: 'Định mức', dataIndex: 'bomBaseQty', width: 95, align: 'right', render: fmtQty },
                      { title: 'Đã xuất', dataIndex: 'issuedQty', width: 95, align: 'right', render: fmtQty },
                      { title: 'Đã trả', dataIndex: 'returnedQty', width: 90, align: 'right', render: fmtQty },
                      { title: 'Thực dùng', dataIndex: 'netUsedQty', width: 95, align: 'right', render: fmtQty },
                      {
                        title: 'Chênh lệch',
                        width: 120,
                        align: 'right',
                        render: (_, r) => (
                          <Tag color={r.varianceQty > 0 ? 'red' : r.varianceQty < 0 ? 'green' : 'default'}>
                            {r.varianceQty > 0 ? `+${fmtQty(r.varianceQty)}` : fmtQty(r.varianceQty)}
                            {r.variancePct !== null ? ` (${r.variancePct}%)` : ''}
                          </Tag>
                        ),
                      },
                      {
                        title: 'Lý do vượt định mức',
                        render: (_, r) =>
                          r.overBomReasons?.length
                            ? r.overBomReasons.map((x, i) => (
                                <div key={i} style={{ fontSize: 12 }}>
                                  <b>{x.docNo}:</b> {x.reason}
                                </div>
                              ))
                            : '',
                      },
                    ]}
                  />
                ),
              },
              {
                key: 'history',
                label: 'Lịch sử lệnh',
                disabled: !order,
                children: (
                  <>
                    <Alert
                      type="info"
                      showIcon
                      style={{ marginBottom: 12 }}
                      message={`Cấu hình duyệt LSX: ${approvalSummary(order?.approvalConfig)}`}
                    />
                    <Table
                      size="small"
                      rowKey="id"
                      loading={historyQ.isLoading}
                      pagination={{ pageSize: 15 }}
                      dataSource={historyQ.data?.timeline ?? []}
                      columns={[
                        { title: 'Thời điểm', dataIndex: 'occurredAt', width: 155, render: (v) => dayjs(v).format('DD/MM/YYYY HH:mm:ss') },
                        {
                          title: 'Hành động',
                          dataIndex: 'action',
                          width: 160,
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

      {linkedModal.open && (
        <InventoryDocModal
          docType={linkedModal.docType}
          docId={linkedModal.docId}
          initialValues={linkedModal.initialValues}
          open={linkedModal.open}
          onClose={() => setLinkedModal((p) => ({ ...p, open: false }))}
          onChanged={() => notifyAndRefresh(order)}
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
    </>
  );
}
