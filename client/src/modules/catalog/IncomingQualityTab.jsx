import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, DatePicker, Form, Input, Modal, Radio, Select, Space, Table, Tag, Typography } from 'antd';
import { catalogApi } from '../../api/catalog.js';
import { useCan } from '../../auth/usePermission.js';
import dayjs from 'dayjs';

const statuses = {
  pending: { label: 'Chờ kiểm', color: 'gold' },
  passed: { label: 'Đạt', color: 'green' },
  failed: { label: 'Không đạt', color: 'red' },
};
const required = [{ required: true, whitespace: true, message: 'Vui lòng nhập nội dung.' }];

export default function IncomingQualityTab() {
  const { message } = App.useApp();
  const { can } = useCan();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const [filters, setFilters] = useState({ page: 1, pageSize: 20, status: 'pending', q: params.get('q') ?? '' });
  const [selected, setSelected] = useState(null);
  const [qualityRange, setQualityRange] = useState([dayjs().startOf('year'), dayjs()]);
  const query = useQuery({ queryKey: ['incoming-quality', filters], queryFn: () => catalogApi.incomingQuality(filters) });
  const supplierQuality = useQuery({
    queryKey: ['supplier-quality-performance', qualityRange],
    queryFn: () => catalogApi.supplierQualityPerformance({
      from: qualityRange?.[0]?.format('YYYY-MM-DD'), to: qualityRange?.[1]?.format('YYYY-MM-DD'),
    }),
  });
  const save = useMutation({
    mutationFn: (values) => catalogApi.recordIncomingQuality(selected.lotId, values),
    onSuccess: () => {
      message.success('Đã lưu kết quả kiểm tra.');
      setSelected(null);
      void qc.invalidateQueries({ queryKey: ['incoming-quality'] });
      void qc.invalidateQueries({ queryKey: ['lots'] });
      void qc.invalidateQueries({ queryKey: ['warehouse-shift-board'] });
    },
    onError: (error) => message.error(error.message),
  });
  return <Card title="Kiểm tra chất lượng lô đầu vào">
    <Card size="small" title="Kết quả QC theo nhà cung cấp" style={{ marginBottom: 14 }}
      extra={<DatePicker.RangePicker format="DD/MM/YYYY" value={qualityRange}
        onChange={(range) => setQualityRange(range || [dayjs().startOf('year'), dayjs()])} />}
    >
      <Typography.Paragraph type="secondary" style={{ marginBottom: 8 }}>
        Tỷ lệ lỗi = số lô không đạt / số lô đã có kết luận. Lô chờ kiểm được hiển thị riêng; đây là chỉ số theo hồ sơ QC đã nhập, chưa chuẩn hóa theo kế hoạch lấy mẫu.
      </Typography.Paragraph>
      <Table rowKey={(row) => `${row.supplierId}-${row.month}`} size="small" loading={supplierQuality.isFetching}
        dataSource={supplierQuality.data?.data ?? []} pagination={{ pageSize: 6 }} scroll={{ x: 760 }}
        locale={{ emptyText: 'Chưa có hồ sơ QC trong khoảng ngày này.' }}
        columns={[
          { title: 'Tháng nhận', dataIndex: 'month', width: 105 },
          { title: 'Mã NCC', dataIndex: 'supplierCode', width: 100 },
          { title: 'Nhà cung cấp', dataIndex: 'supplierName', width: 220 },
          { title: 'Hồ sơ QC', dataIndex: 'checkedLots', width: 100, align: 'right' },
          { title: 'Đạt', dataIndex: 'passedLots', width: 75, align: 'right' },
          { title: 'Không đạt', dataIndex: 'failedLots', width: 95, align: 'right', render: (v) => v ? <Tag color="red">{v}</Tag> : v },
          { title: 'Tỷ lệ lỗi', dataIndex: 'failedRate', width: 100, align: 'right', render: (v) => v == null ? '—' : `${v}%` },
          { title: 'Chờ kiểm', dataIndex: 'pendingLots', width: 95, align: 'right' },
        ]} />
    </Card>
    <Space wrap style={{ marginBottom: 12 }}>
      <Input.Search allowClear defaultValue={filters.q} maxLength={120} placeholder="Tìm mã hàng, lô hoặc phiếu nhập" style={{ width: 280 }}
        onSearch={(q) => setFilters((current) => ({ ...current, q, page: 1 }))} />
      <Select allowClear placeholder="Tất cả kết quả" aria-label="Kết quả kiểm tra" value={filters.status} style={{ width: 155 }}
        options={Object.entries(statuses).map(([value, { label }]) => ({ value, label }))}
        onChange={(status) => setFilters((current) => ({ ...current, status, page: 1 }))} />
    </Space>
    {query.isError && <Alert type="error" showIcon message={query.error.message}
      action={<Button size="small" onClick={() => query.refetch()}>Thử lại</Button>} />}
    <Table rowKey="lotId" size="small" dataSource={query.data?.data ?? []} loading={query.isFetching} scroll={{ x: 760 }}
      pagination={{ current: filters.page, pageSize: filters.pageSize, total: query.data?.total ?? 0,
        onChange: (page, pageSize) => setFilters((current) => ({ ...current, page, pageSize })) }}
      columns={[
        { title: 'Lô / Mặt hàng', render: (_, row) => <><strong>{row.lotNo}</strong><br />{row.itemCode} – {row.itemName}</> },
        { title: 'Nguồn nhập', render: (_, row) => <>{can('INV_RECEIPT', 'view')
          ? <Link to={`/warehouse/receipts?open=${row.documentId}`}>{row.docNo}</Link> : row.docNo}
          <br />{row.warehouseCode} · {row.supplierName || '—'}</> },
        { title: 'Kết quả', render: (_, row) => <Tag color={statuses[row.status].color}>{statuses[row.status].label}</Tag> },
        { title: 'Tiêu chí áp dụng', dataIndex: 'criteria', ellipsis: true, render: (v) => v || '—' },
        {
          title: 'Bằng chứng / COA',
          dataIndex: 'evidenceRef',
          width: 170,
          ellipsis: true,
          render: (v) =>
            v && /^https?:\/\//i.test(v) ? (
              <a href={v} target="_blank" rel="noreferrer">{v}</a>
            ) : (
              v || '—'
            ),
        },
        { title: 'Người kiểm', dataIndex: 'inspector' },
        { title: 'Hồ sơ', render: (_, row) => (row.status !== 'pending' || can('LOT_QUALITY', 'approve')) &&
          <Button size="small" onClick={() => setSelected(row)}>{row.status === 'pending' ? 'Ghi kết quả' : 'Xem kết quả'}</Button> },
      ]} />
    {selected && <Modal open title={`Kiểm tra lô ${selected.lotNo}`} onCancel={() => setSelected(null)} footer={null}>
      <Typography.Paragraph>{selected.itemCode} · {selected.docNo} · Kho {selected.warehouseCode}</Typography.Paragraph>
      {selected.status === 'pending' ? <Form layout="vertical" onFinish={save.mutate}>
        <Form.Item name="status" label="Kết luận" rules={[{ required: true, message: 'Chọn kết luận kiểm tra.' }]}>
          <Radio.Group title="Chọn kết luận" options={[{ label: 'Đạt', value: 'passed' }, { label: 'Không đạt', value: 'failed' }]} />
        </Form.Item>
        <Form.Item
          name="criteria"
          label="Tiêu chí áp dụng cho lô"
          extra="Ghi rõ tiêu chí kiểm tra áp dụng cho lô này (quy tắc lấy mẫu sẽ cấu hình khi có chuẩn chất lượng doanh nghiệp)."
          rules={required}
        >
          <Input.TextArea placeholder="VD: Độ ẩm ≤ 0,1%, ngoại quan bao nguyên vẹn, khớp mã lô COA" maxLength={500} />
        </Form.Item>
        <Form.Item name="resultNote" label="Kết quả đo hoặc nhận xét" rules={required}><Input.TextArea placeholder="Nhập kết quả đo hoặc nhận xét" maxLength={1000} /></Form.Item>
        <Form.Item name="evidenceRef" label="Mã biên bản, COA hoặc liên kết bằng chứng (URL)"><Input placeholder="VD: COA-2026-015 hoặc https://..." maxLength={300} /></Form.Item>
        <Button type="primary" htmlType="submit" loading={save.isPending}>Lưu kết quả kiểm tra</Button>
      </Form> : <Space direction="vertical">
        <Tag color={statuses[selected.status].color}>{statuses[selected.status].label}</Tag>
        <Typography.Text>{selected.inspector} · {selected.inspectedAt ? new Date(selected.inspectedAt).toLocaleString('vi-VN') : '—'}</Typography.Text>
        <Typography.Paragraph><strong>Tiêu chí áp dụng cho lô</strong><br />{selected.criteria}</Typography.Paragraph>
        <Typography.Paragraph><strong>Kết quả</strong><br />{selected.resultNote}</Typography.Paragraph>
        {selected.evidenceRef && (
          <Typography.Text>
            <strong>Bằng chứng / COA: </strong>
            {/^https?:\/\//i.test(selected.evidenceRef) ? (
              <a href={selected.evidenceRef} target="_blank" rel="noreferrer">{selected.evidenceRef}</a>
            ) : (
              selected.evidenceRef
            )}
          </Typography.Text>
        )}
      </Space>}
    </Modal>}
  </Card>;
}
