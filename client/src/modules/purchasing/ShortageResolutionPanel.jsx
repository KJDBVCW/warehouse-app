import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, DatePicker, Form, Input, InputNumber, Modal, Select, Space, Table, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { purchaseOrderApi } from '../../api/inventory.js';
import { fmtQty } from '../../components/catalog.jsx';
import { useCan } from '../../auth/usePermission.js';

const TYPE = {
  supplier_backorder: 'Chờ nhà cung cấp giao bù',
  close_shortage: 'Đề nghị đóng phần còn thiếu',
  emergency_purchase: 'Mua bù khẩn cấp',
};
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
  const [linkTarget, setLinkTarget] = useState(null);
  const [replacementOrderNo, setReplacementOrderNo] = useState('');
  const [lineQty, setLineQty] = useState({});
  const [busy, setBusy] = useState(false);
  const canCreate = can('INV_RECEIPT', 'create') || can('PURCHASE_ORDER', 'update') || can('PURCHASE_ORDER', 'create');
  const canStart = canCreate && order.status === 'approved' && order.receiptStatus === 'partial';
  const startBlockedReason = order.status !== 'approved'
    ? 'Chỉ có thể ghi nhận thiếu trên đơn mua đã duyệt.'
    : ['received', 'closed_short'].includes(order.receiptStatus)
      ? 'Đơn mua đã kết thúc nhận hàng; xem các phương án và lịch sử xử lý bên dưới.'
    : order.receiptStatus !== 'partial'
      ? 'Hãy ghi sổ phiếu nhập với đúng số lượng thực nhận; khi đơn ở trạng thái nhận một phần, nút ghi nhận sẽ được mở.'
      : 'Bạn không có quyền ghi nhận hướng xử lý hàng giao thiếu.';
  const canApprove = can('PURCHASE_ORDER', 'approve');
  const casesQ = useQuery({ queryKey: ['purchase-shortages', order.id], queryFn: () => purchaseOrderApi.shortageCases(order.id), enabled: !!order.id });
  const remainingQ = useQuery({ queryKey: ['purchase-order-remaining', order.id], queryFn: () => purchaseOrderApi.remaining(order.id), enabled: !!order.id && order.status === 'approved' });

  const refresh = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['purchase-shortages', order.id] }),
      qc.invalidateQueries({ queryKey: ['purchase-order-remaining', order.id] }),
      qc.invalidateQueries({ queryKey: ['purchase-order', order.id] }),
      qc.invalidateQueries({ queryKey: ['purchase-orders'] }),
    ]);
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

  const columns = [
    { title: 'Phương án', dataIndex: 'resolutionType', width: 185, render: (v) => TYPE[v] },
    { title: 'Trạng thái', dataIndex: 'status', width: 150, render: (v, row) => <Tag color={STATE[v]?.[1]}>{v === 'approved' && row.resolutionType === 'close_shortage' ? 'Đã duyệt đóng thiếu' : STATE[v]?.[0] ?? v}</Tag> },
    { title: 'Mặt hàng / SL', render: (_, row) => row.lines.map((l) => `${l.itemCode} · ${fmtQty(l.qty)} ${l.unitCode}`).join('\n') },
    { title: 'Phụ trách / hạn', width: 170, render: (_, row) => <>{row.responsibleName}<br />{dayjs(row.dueDate).format('DD/MM/YYYY')}</> },
    { title: 'Lý do / tham chiếu', render: (_, row) => <>{row.reason}<br /><Typography.Text type="secondary">{row.evidenceReference}</Typography.Text>
      {row.supplierCommitmentDate && <><br /><Typography.Text type="secondary">Nhà cung cấp hẹn: {dayjs(row.supplierCommitmentDate).format('DD/MM/YYYY')}</Typography.Text></>}
      {row.estimatedTotal != null && <><br /><Typography.Text strong>Dự kiến: {Number(row.estimatedTotal).toLocaleString('vi-VN')} đ</Typography.Text></>}
      {row.replacementOrderNo && <><br /><Typography.Text type="secondary">Đơn mua bù: {row.replacementOrderNo}</Typography.Text></>}</> },
    { title: 'Thao tác', width: 210, render: (_, row) => <Space wrap>
      {row.status === 'awaiting_approval' && canApprove && <><Button size="small" type="primary" onClick={() => setReview({ caseId: row.id, decision: 'approve', note: '' })}>Duyệt</Button><Button size="small" danger onClick={() => setReview({ caseId: row.id, decision: 'reject', note: '' })}>Từ chối</Button></>}
      {row.status === 'waiting_supplier' && canCreate && <Button size="small" onClick={() => finishBackorder(row)}>Hoàn tất giao bù</Button>}
      {row.status === 'approved' && row.resolutionType === 'emergency_purchase' && canCreate && <Button size="small" onClick={() => { setLinkTarget(row); setReplacementOrderNo(''); }}>Liên kết đơn mua bù</Button>}
    </Space> },
  ];

  return <>
    <Card size="small" title="Theo dõi hàng nhà cung cấp giao thiếu" style={{ marginBottom: 12 }}
      extra={<Button size="small" disabled={!canStart} title={!canStart ? startBlockedReason : undefined} onClick={() => { form.setFieldsValue({ resolutionType: 'supplier_backorder', dueDate: dayjs(), responsibleName: user?.fullName ?? '' }); setLineQty({}); setOpen(true); }}>Ghi nhận hướng xử lý</Button>}>
      <Alert type={canStart ? 'info' : 'warning'} showIcon message={canStart
        ? 'Lượng trên phiếu nhập vẫn là số thực nhận. Có thể ghi nhận giao bù, đề nghị đóng phần thiếu hoặc mua bù có phê duyệt.'
        : startBlockedReason} description="Lịch sử các đề nghị, quyết định và hoàn tất được giữ lại tại đây. Không xóa hoặc sửa mất dấu vết xử lý." style={{ marginBottom: 10 }} />
      {(order.lines ?? []).some((l) => l.withinUnderdeliveryTolerance) && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 10 }}
          message="Gợi ý đóng phần thiếu trong dung sai"
          description={(order.lines ?? [])
            .filter((l) => l.withinUnderdeliveryTolerance)
            .map((l) => `${l.itemCode}: ${l.closeSuggestion}`)
            .join(' | ')}
        />
      )}
      <Table size="small" rowKey="id" loading={casesQ.isLoading} pagination={false} dataSource={casesQ.data ?? []} columns={columns} locale={{ emptyText: 'Chưa có phương án xử lý hàng giao thiếu.' }} />
    </Card>

    <Modal open={open} title={`Ghi nhận hướng xử lý thiếu · ${order.docNo}`} width={850} onCancel={() => setOpen(false)} onOk={() => form.submit()} confirmLoading={busy} okText="Lưu phương án" destroyOnClose>
      <Form form={form} layout="vertical" onFinish={submit} initialValues={{ resolutionType: 'supplier_backorder', dueDate: dayjs(), responsibleName: user?.fullName ?? '' }}>
        <Form.Item name="resolutionType" label="Hướng xử lý" rules={[{ required: true }]}><Select options={Object.entries(TYPE).map(([value, label]) => ({ value, label }))} /></Form.Item>
        <Table size="small" rowKey="sourceLineId" pagination={false} dataSource={remainingQ.data?.lines ?? []} columns={[
          { title: 'Mã / mặt hàng', render: (_, r) => <>{r.itemCode} · {r.itemName}</> },
          { title: 'Còn chờ nhận', render: (_, r) => `${fmtQty(r.remainingBaseQty)} ${r.baseUnitCode}` },
          { title: 'Số lượng xử lý', width: 165, render: (_, r) => <InputNumber min={0} max={r.remainingBaseQty} precision={3} value={lineQty[r.sourceLineId] ?? 0} onChange={(v) => setLineQty((prev) => ({ ...prev, [r.sourceLineId]: v ?? 0 }))} /> },
        ]} />
        <Space style={{ display: 'flex', marginTop: 12 }} align="start">
          <Form.Item name="responsibleName" label="Người phụ trách" rules={[{ required: true }]}><Input maxLength={160} placeholder="Họ tên người theo dõi" /></Form.Item>
          <Form.Item name="dueDate" label="Hạn xử lý" rules={[{ required: true }]}><DatePicker format="DD/MM/YYYY" /></Form.Item>
        </Space>
        <Form.Item noStyle shouldUpdate>{({ getFieldValue }) => getFieldValue('resolutionType') === 'supplier_backorder' && <Form.Item name="supplierCommitmentDate" label="Ngày nhà cung cấp cam kết giao bù" rules={[{ required: true }]}><DatePicker format="DD/MM/YYYY" /></Form.Item>}</Form.Item>
        <Form.Item noStyle shouldUpdate>{({ getFieldValue }) => getFieldValue('resolutionType') === 'emergency_purchase' && <Form.Item name="estimatedTotal" label="Giá dự kiến / tổng tiền hóa đơn (đ)" rules={[{ required: true, type: 'number', min: 1 }]}><InputNumber min={1} precision={0} style={{ width: '100%' }} /></Form.Item>}</Form.Item>
        <Form.Item name="reason" label="Lý do và thỏa thuận" rules={[{ required: true, min: 3 }]}><Input.TextArea rows={2} maxLength={800} /></Form.Item>
        <Form.Item name="evidenceReference" label="Mã cam kết / biên bản / báo giá / hóa đơn" rules={[{ required: true, min: 1 }]}><Input maxLength={250} placeholder="Nhập mã tham chiếu để truy lại chứng từ" /></Form.Item>
      </Form>
    </Modal>

    <Modal open={!!review} title={review?.decision === 'approve' ? 'Duyệt phương án xử lý thiếu' : 'Từ chối phương án xử lý thiếu'} onCancel={() => setReview(null)} onOk={submitReview} confirmLoading={busy} okText={review?.decision === 'approve' ? 'Duyệt' : 'Từ chối'} okButtonProps={{ danger: review?.decision === 'reject' }}>
      <Typography.Paragraph>{review?.decision === 'approve' ? 'Duyệt đóng phần thiếu hoặc mua bù sẽ khóa số lượng này trên đơn mua gốc. Mọi lần nhận thực tế vẫn cần phiếu nhập riêng.' : 'Ghi rõ lý do để người phụ trách biết hướng xử lý tiếp.'}</Typography.Paragraph>
      <Input.TextArea rows={3} maxLength={500} value={review?.note} onChange={(e) => setReview((old) => ({ ...old, note: e.target.value }))} placeholder="Lý do / căn cứ phê duyệt" />
    </Modal>

    <Modal open={!!linkTarget} title="Liên kết đơn mua bù đã duyệt" onCancel={() => setLinkTarget(null)} confirmLoading={busy} okText="Lưu liên kết" onOk={async () => {
      if (!replacementOrderNo.trim()) return message.warning('Nhập mã đơn mua bù đã được duyệt.');
      setBusy(true);
      try { await purchaseOrderApi.completeShortageCase(order.id, linkTarget.id, { note: 'Đã lập đơn mua bù riêng.', replacementOrderNo: replacementOrderNo.trim() }); message.success('Đã liên kết đơn mua bù.'); setLinkTarget(null); await refresh(); }
      catch (err) { message.error(err.message); }
      finally { setBusy(false); }
    }}>
      <Typography.Paragraph>Đơn mua bù là chứng từ riêng. Hàng chỉ được nhập kho qua phiếu nhập gắn với đơn mua bù này.</Typography.Paragraph>
      <Input value={replacementOrderNo} onChange={(e) => setReplacementOrderNo(e.target.value)} placeholder="Mã đơn mua bù đã duyệt" maxLength={40} />
    </Modal>
  </>;
}

