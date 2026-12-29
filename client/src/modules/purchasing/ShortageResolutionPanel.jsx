import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Col, DatePicker, Form, Input, InputNumber, Modal, Row, Select, Space, Table, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { purchaseOrderApi } from '../../api/inventory.js';
import { fmtQty } from '../../components/catalog.jsx';
import { useCan } from '../../auth/usePermission.js';
import './ShortageResolutionPanel.css';

const TYPE = {
  supplier_backorder: 'Chờ nhà cung cấp giao bù',
  driver_purchase_invoice: 'Lái xe mua trực tiếp, duyệt hóa đơn',
  close_shortage: 'Đóng phần thiếu (hồ sơ cũ)',
  emergency_purchase: 'Mua bù theo đơn riêng (hồ sơ cũ)',
};
const RESOLUTION_OPTIONS = [
  { value: 'supplier_backorder', description: 'Nhà cung cấp xác nhận sẽ giao tiếp phần còn thiếu; lưu ngày cam kết và chứng từ trao đổi.' },
  { value: 'driver_purchase_invoice', description: 'Lái xe thanh toán trực tiếp để mua đúng lượng thiếu, gửi hóa đơn cho người được công ty phân quyền duyệt; không lập đơn mua mới.' },
];
const STATE = {
  waiting_supplier: ['Chờ giao bù', 'processing'], awaiting_approval: ['Chờ duyệt', 'warning'],
  approved: ['Đã duyệt', 'success'], rejected: ['Từ chối', 'error'], completed: ['Hoàn tất', 'default'],
};

export default function ShortageResolutionPanel({ order, user }) {
  const { message } = App.useApp();
  const { can } = useCan();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [open, setOpen] = useState(false);
  const [review, setReview] = useState(null);
  const [receiptTarget, setReceiptTarget] = useState(null);
  const [receiptDocNo, setReceiptDocNo] = useState('');
  const [receiptNote, setReceiptNote] = useState('');
  const [lineQty, setLineQty] = useState({});
  const [busy, setBusy] = useState(false);
  const canCreate = can('INV_RECEIPT', 'create') || can('PURCHASE_ORDER', 'update') || can('PURCHASE_ORDER', 'create');
  const canApprove = can('PURCHASE_ORDER', 'approve');
  const casesQ = useQuery({ queryKey: ['purchase-shortages', order.id], queryFn: () => purchaseOrderApi.shortageCases(order.id), enabled: !!order.id });
  const remainingQ = useQuery({ queryKey: ['purchase-order-remaining', order.id], queryFn: () => purchaseOrderApi.remaining(order.id), enabled: !!order.id && order.status === 'approved' });
  const activeCases = (casesQ.data ?? []).filter((record) => ['waiting_supplier', 'awaiting_approval'].includes(record.status));
  const reservedQtyByLine = new Map();
  activeCases.forEach((record) => record.lines.forEach((line) => {
    reservedQtyByLine.set(line.lineId, (reservedQtyByLine.get(line.lineId) ?? 0) + Number(line.qty));
  }));
  const availableShortageLines = (remainingQ.data?.lines ?? []).map((line) => ({
    ...line,
    remainingBaseQty: Math.max(0, Number((line.remainingBaseQty - (reservedQtyByLine.get(line.sourceLineId) ?? 0)).toFixed(3))),
  })).filter((line) => line.remainingBaseQty > 0);
  const orderEligible = canCreate && order.status === 'approved' && order.receiptStatus === 'partial';
  const canStart = orderEligible && !casesQ.isLoading && !remainingQ.isLoading && availableShortageLines.length > 0;
  const startBlockedReason = !canCreate
    ? 'Bạn không có quyền ghi nhận hướng xử lý hàng giao thiếu.'
    : order.status !== 'approved'
      ? 'Chỉ có thể ghi nhận thiếu trên đơn mua đã duyệt.'
      : ['received', 'closed_short'].includes(order.receiptStatus)
        ? 'Đơn mua đã kết thúc nhận hàng; xem các phương án và lịch sử xử lý bên dưới.'
        : order.receiptStatus !== 'partial'
          ? 'Hãy ghi sổ phiếu nhập với đúng số lượng thực nhận; đơn phải ở trạng thái nhận một phần.'
          : casesQ.isLoading || remainingQ.isLoading
            ? 'Đang kiểm tra số lượng còn có thể xử lý.'
            : 'Phần số lượng thiếu còn lại đã được gắn với phương án đang chờ xử lý.';

  const refresh = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['purchase-shortages', order.id] }),
      qc.invalidateQueries({ queryKey: ['purchase-order-remaining', order.id] }),
      qc.invalidateQueries({ queryKey: ['purchase-order', order.id] }),
      qc.invalidateQueries({ queryKey: ['purchase-orders'] }),
    ]);
  };

  const chooseResolution = (resolutionType) => {
    if (!canStart) return;
    form.resetFields();
    form.setFieldsValue({ resolutionType, dueDate: dayjs(), invoiceDate: dayjs(), responsibleName: user?.fullName ?? '' });
    setLineQty({});
    setOpen(true);
  };

  const submit = async (values) => {
    const lines = Object.entries(lineQty).filter(([, qty]) => Number(qty) > 0)
      .map(([lineId, qty]) => ({ lineId: Number(lineId), qty: Number(qty) }));
    if (!lines.length) return message.warning('Nhập số lượng cần xử lý cho ít nhất một dòng hàng.');
    setBusy(true);
    try {
      await purchaseOrderApi.createShortageCase(order.id, {
        ...values,
        resolutionType: values.resolutionType,
        dueDate: values.dueDate.format('YYYY-MM-DD'),
        supplierCommitmentDate: values.supplierCommitmentDate?.format('YYYY-MM-DD'),
        invoiceDate: values.invoiceDate?.format('YYYY-MM-DD'),
        lines,
      });
      message.success('Đã lưu phương án xử lý phần hàng thiếu.'); setOpen(false); setLineQty({}); form.resetFields(); await refresh();
    } catch (err) { message.error(err.message); } finally { setBusy(false); }
  };

  const submitReview = async () => {
    if (!review?.note?.trim()) return message.warning('Nhập lý do duyệt hoặc từ chối.');
    setBusy(true);
    try {
      await purchaseOrderApi.reviewShortageCase(order.id, review.caseId, { decision: review.decision, decisionNote: review.note.trim() });
      message.success(review.decision === 'approve' ? 'Đã duyệt phương án.' : 'Đã từ chối phương án.'); setReview(null); await refresh();
    } catch (err) { message.error(err.message); } finally { setBusy(false); }
  };

  const finishBackorder = (record) => {
    Modal.confirm({ title: 'Xác nhận đã nhận đủ hàng giao bù?', content: 'Hệ thống chỉ hoàn tất khi lượng giao bù đã có trên phiếu nhập kho ghi sổ.', okText: 'Kiểm tra và hoàn tất', cancelText: 'Hủy',
      onOk: async () => {
        setBusy(true);
        try { await purchaseOrderApi.completeShortageCase(order.id, record.id, { note: 'Đã đối chiếu phiếu nhập giao bù.' }); message.success('Đã hoàn tất yêu cầu giao bù.'); await refresh(); }
        catch (err) { message.error(err.message); }
        finally { setBusy(false); }
      } });
  };

  const linkDirectReceipt = async () => {
    if (!receiptDocNo.trim()) return message.warning('Nhập số phiếu nhập kho đã ghi sổ.');
    if (!receiptNote.trim()) return message.warning('Ghi căn cứ đối chiếu phiếu nhập với hóa đơn.');
    setBusy(true);
    try {
      await purchaseOrderApi.completeShortageCase(order.id, receiptTarget.id, {
        receiptDocNo: receiptDocNo.trim(), note: receiptNote.trim(),
      });
      message.success('Đã liên kết phiếu nhập và hoàn tất hồ sơ mua trực tiếp.');
      setReceiptTarget(null); setReceiptDocNo(''); setReceiptNote(''); await refresh();
    } catch (err) { message.error(err.message); } finally { setBusy(false); }
  };

  const columns = [
    { title: 'Phương án', dataIndex: 'resolutionType', width: 185, render: (v) => TYPE[v] },
    { title: 'Trạng thái', dataIndex: 'status', width: 150, render: (v, row) => <Tag color={STATE[v]?.[1]}>{v === 'approved' && row.resolutionType === 'close_shortage' ? 'Đã duyệt đóng thiếu' : STATE[v]?.[0] ?? v}</Tag> },
    { title: 'Mặt hàng / SL', render: (_, row) => row.lines.map((l) => `${l.itemCode} · ${fmtQty(l.qty)} ${l.unitCode}`).join('\n') },
    { title: 'Phụ trách / hạn', width: 170, render: (_, row) => <>{row.responsibleName}<br />{dayjs(row.dueDate).format('DD/MM/YYYY')}</> },
    { title: 'Lý do / tham chiếu', render: (_, row) => <>{row.reason?.includes('?') && row.resolutionType === 'supplier_backorder' ? 'Nhà cung cấp giao thiếu; hai bên thống nhất chờ giao bù.' : row.reason}<br /><Typography.Text type="secondary">{row.evidenceReference}</Typography.Text>
      {row.decisionNote && <><br /><Typography.Text type="secondary">Kết quả: {row.decisionNote}</Typography.Text></>}
      {row.supplierCommitmentDate && <><br /><Typography.Text type="secondary">Nhà cung cấp hẹn: {dayjs(row.supplierCommitmentDate).format('DD/MM/YYYY')}</Typography.Text></>}
      {row.driverName && <><br /><Typography.Text type="secondary">Lái xe: {row.driverName}</Typography.Text></>}
      {row.invoiceNumber && <><br /><Typography.Text type="secondary">Hóa đơn {row.invoiceNumber}{row.invoiceDate ? ` · ${dayjs(row.invoiceDate).format('DD/MM/YYYY')}` : ''}</Typography.Text></>}
      {row.estimatedTotal != null && <><br /><Typography.Text strong>{row.resolutionType === 'driver_purchase_invoice' ? 'Tổng tiền hóa đơn:' : 'Dự kiến:'} {Number(row.estimatedTotal).toLocaleString('vi-VN')} đ</Typography.Text></>}
      {row.replacementOrderNo && <><br /><Typography.Text type="secondary">Đơn mua bù: {row.replacementOrderNo}</Typography.Text></>}</> },
    { title: 'Thao tác', width: 210, render: (_, row) => <Space wrap>
      {row.status === 'awaiting_approval' && canApprove && <><Button size="small" type="primary" onClick={() => setReview({ caseId: row.id, decision: 'approve', note: '' })}>Duyệt</Button><Button size="small" danger onClick={() => setReview({ caseId: row.id, decision: 'reject', note: '' })}>Từ chối</Button></>}
      {row.status === 'waiting_supplier' && canCreate && <Button size="small" onClick={() => finishBackorder(row)}>Hoàn tất giao bù</Button>}
      {row.status === 'approved' && row.resolutionType === 'driver_purchase_invoice' && canCreate && <Button size="small" onClick={() => { setReceiptTarget(row); setReceiptDocNo(''); setReceiptNote(''); }}>Liên kết phiếu nhập</Button>}
      {row.receiptDocumentNo && <Typography.Text type="secondary">{row.receiptDocumentNo}</Typography.Text>}
    </Space> },
  ];

  return <>
    <Card size="small" title="Theo dõi hàng nhà cung cấp giao thiếu" style={{ marginBottom: 12 }}>
      <Alert type={canStart ? 'info' : 'warning'} showIcon message={canStart
        ? 'Lượng trên phiếu nhập vẫn là số thực nhận. Chọn chờ nhà cung cấp giao bù hoặc lái xe mua trực tiếp và trình duyệt hóa đơn.'
        : startBlockedReason} description="Lịch sử các đề nghị, quyết định và hoàn tất được giữ lại tại đây. Không xóa hoặc sửa mất dấu vết xử lý." style={{ marginBottom: 10 }} />
      <Row gutter={[8, 8]} style={{ marginBottom: 12 }}>
        {RESOLUTION_OPTIONS.map((option) => (
          <Col xs={24} md={12} key={option.value}>
            <Card
              size="small"
              type="inner"
              title={TYPE[option.value]}
              className={`shortage-resolution-option${canStart ? '' : ' shortage-resolution-option-disabled'}`}
              style={{ height: '100%' }}
              aria-disabled={!canStart}
              role={canStart ? 'button' : undefined}
              tabIndex={canStart ? 0 : -1}
              onClick={() => chooseResolution(option.value)}
              onKeyDown={(event) => {
                if (canStart && (event.key === 'Enter' || event.key === ' ')) {
                  event.preventDefault();
                  chooseResolution(option.value);
                }
              }}
            >
              <Typography.Paragraph style={{ minHeight: 66 }}>{option.description}</Typography.Paragraph>
              {!canStart && <Typography.Text type="secondary">Chưa đủ điều kiện: {startBlockedReason}</Typography.Text>}
            </Card>
          </Col>
        ))}
      </Row>
      <Table size="small" rowKey="id" loading={casesQ.isLoading} pagination={false} dataSource={casesQ.data ?? []} columns={columns} locale={{ emptyText: 'Chưa có phương án xử lý hàng giao thiếu.' }} />
    </Card>

    <Modal open={open} title={`Ghi nhận hướng xử lý thiếu · ${order.docNo}`} width={850} onCancel={() => setOpen(false)} onOk={() => form.submit()} confirmLoading={busy} okText="Lưu phương án" destroyOnClose>
      <Form form={form} layout="vertical" onFinish={submit} initialValues={{ resolutionType: 'supplier_backorder', dueDate: dayjs(), responsibleName: user?.fullName ?? '' }}>
        <Form.Item name="resolutionType" label="Hướng xử lý" rules={[{ required: true }]}>
          <Select options={RESOLUTION_OPTIONS.map(({ value }) => ({ value, label: TYPE[value] }))} />
        </Form.Item>
        <Table size="small" rowKey="sourceLineId" pagination={false} dataSource={availableShortageLines} columns={[
          { title: 'Mã / mặt hàng', render: (_, r) => <>{r.itemCode} · {r.itemName}</> },
          { title: 'Còn chờ nhận', render: (_, r) => `${fmtQty(r.remainingBaseQty)} ${r.baseUnitCode}` },
          { title: 'Số lượng xử lý', width: 165, render: (_, r) => <InputNumber min={0} max={r.remainingBaseQty} precision={3} value={lineQty[r.sourceLineId] ?? 0} onChange={(v) => setLineQty((prev) => ({ ...prev, [r.sourceLineId]: v ?? 0 }))} /> },
        ]} />
        <Space style={{ display: 'flex', marginTop: 12 }} align="start">
          <Form.Item name="responsibleName" label="Người phụ trách" rules={[{ required: true }]}><Input maxLength={160} placeholder="Họ tên người theo dõi" /></Form.Item>
          <Form.Item name="dueDate" label="Hạn xử lý" rules={[{ required: true }]}><DatePicker format="DD/MM/YYYY" /></Form.Item>
        </Space>
        <Form.Item noStyle shouldUpdate>{({ getFieldValue }) => getFieldValue('resolutionType') === 'supplier_backorder' && <Form.Item name="supplierCommitmentDate" label="Ngày nhà cung cấp cam kết giao bù" rules={[{ required: true }]}><DatePicker format="DD/MM/YYYY" /></Form.Item>}</Form.Item>
        <Form.Item noStyle shouldUpdate>{({ getFieldValue }) => getFieldValue('resolutionType') === 'driver_purchase_invoice' && <>
          <Alert type="info" showIcon style={{ marginBottom: 12 }} message="Không lập đơn mua mới. Người duyệt được chọn theo quyền PURCHASE_ORDER:approve do công ty phân quyền." description="Sau khi duyệt, lập phiếu nhập kho lý do Khác theo hàng thực nhận; ghi số hóa đơn trong diễn giải và dùng đơn giá trên hóa đơn." />
          <Row gutter={12}>
            <Col span={12}><Form.Item name="driverName" label="Họ tên lái xe mua hàng" rules={[{ required: true }]}><Input maxLength={160} /></Form.Item></Col>
            <Col span={12}><Form.Item name="invoiceNumber" label="Số hóa đơn" rules={[{ required: true }]}><Input maxLength={120} /></Form.Item></Col>
            <Col span={12}><Form.Item name="invoiceDate" label="Ngày hóa đơn" rules={[{ required: true }]}><DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={12}><Form.Item name="invoiceTotal" label="Tổng tiền đã thanh toán trên hóa đơn (đ)" rules={[{ required: true, type: 'number', min: 1 }]}><InputNumber min={1} precision={0} style={{ width: '100%' }} /></Form.Item></Col>
          </Row>
        </>}</Form.Item>
        <Form.Item name="reason" label="Lý do và thỏa thuận" rules={[{ required: true, min: 3 }]}><Input.TextArea rows={2} maxLength={800} /></Form.Item>
        <Form.Item noStyle shouldUpdate>{({ getFieldValue }) => getFieldValue('resolutionType') === 'supplier_backorder' &&
          <Form.Item name="evidenceReference" label="Mã cam kết giao bù / chứng từ trao đổi" rules={[{ required: true, min: 1 }]}><Input maxLength={250} placeholder="Nhập mã cam kết của nhà cung cấp" /></Form.Item>}
        </Form.Item>
      </Form>
    </Modal>

    <Modal open={!!review} title={review?.decision === 'approve' ? 'Duyệt phương án xử lý thiếu' : 'Từ chối phương án xử lý thiếu'} onCancel={() => setReview(null)} onOk={submitReview} confirmLoading={busy} okText={review?.decision === 'approve' ? 'Duyệt' : 'Từ chối'} okButtonProps={{ danger: review?.decision === 'reject' }}>
      <Typography.Paragraph>{review?.decision === 'approve' ? 'Duyệt hồ sơ mua trực tiếp sẽ khóa lượng thiếu trên đơn mua gốc để tránh nhận trùng. Lượng lái xe mua phải được ghi nhận bằng phiếu nhập kho riêng, có số hóa đơn và giá thực tế.' : 'Ghi rõ lý do để người phụ trách biết hướng xử lý tiếp.'}</Typography.Paragraph>
      <Input.TextArea rows={3} maxLength={500} value={review?.note} onChange={(e) => setReview((old) => ({ ...old, note: e.target.value }))} placeholder="Lý do / căn cứ phê duyệt" />
    </Modal>

    <Modal open={!!receiptTarget} title="Ghi nhận phiếu nhập hàng lái xe mua" onCancel={() => setReceiptTarget(null)} onOk={linkDirectReceipt} confirmLoading={busy} okText="Liên kết phiếu nhập">
      <Typography.Paragraph>Không cần đơn mua mới. Tạo phiếu nhập kho lý do Khác, ghi số hóa đơn <strong>{receiptTarget?.invoiceNumber}</strong> trong diễn giải; mặt hàng và số lượng phải khớp hồ sơ đã duyệt. Tổng tiền hóa đơn được lưu riêng để không nhầm với giá trị nhập kho trước xử lý thuế.</Typography.Paragraph>
      <Form layout="vertical">
        <Form.Item label="Số phiếu nhập kho đã ghi sổ" required><Input value={receiptDocNo} onChange={(e) => setReceiptDocNo(e.target.value)} maxLength={40} /></Form.Item>
        <Form.Item label="Căn cứ đối chiếu" required><Input.TextArea rows={2} value={receiptNote} onChange={(e) => setReceiptNote(e.target.value)} maxLength={500} /></Form.Item>
      </Form>
    </Modal>
  </>;
}

