import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Card, DatePicker, Form, Input, Select, Space, Table, Tag } from 'antd';
import { FileExcelOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { catalogApi } from '../../api/catalog.js';
import { DOC_CONFIG, DOC_STATUS, documentApi } from '../../api/inventory.js';
import { useCan } from '../../auth/usePermission.js';
import { useReferenceModal } from '../../components/ReferenceModalHost.jsx';

const TYPES = {
  NK: ['Phiếu nhập kho', DOC_CONFIG.NK.fn], XK: ['Phiếu xuất kho', DOC_CONFIG.XK.fn], CK: ['Phiếu chuyển kho', DOC_CONFIG.CK.fn],
  LR: ['Lắp ráp / tháo dỡ', DOC_CONFIG.LR.fn], DK: ['Số dư đầu kỳ', DOC_CONFIG.DK.fn],
  LSX: ['Lệnh sản xuất', 'PRODUCTION_ORDER'], KK: ['Kiểm kê', 'STOCKTAKE'], BBCL: ['Biên bản chênh lệch', 'INV_TRANSFER'],
  DMH: ['Đơn mua', 'PURCHASE_ORDER'], DBH: ['Đơn bán', 'SALES_ORDER'], HD: ['Hóa đơn', 'INVOICE'],
};
const STATUSES = {
  ...DOC_STATUS,
  approved: { label: 'Đã duyệt', color: 'green' }, closed: { label: 'Đã đóng', color: 'default' },
  counting: { label: 'Đang kiểm kê', color: 'processing' }, active: { label: 'Hiệu lực', color: 'green' },
  pending: { label: 'Chờ xử lý', color: 'orange' }, in_progress: { label: 'Đang xử lý', color: 'processing' },
  resolved: { label: 'Đã xử lý', color: 'green' },
};

export default function DocumentSearchTab() {
  const [form] = Form.useForm();
  const [params] = useSearchParams();
  const linkedQuery = params.get('q')?.slice(0, 160) || '';
  const { message } = App.useApp();
  const { can } = useCan();
  const { openReference } = useReferenceModal();
  const [filters, setFilters] = useState(() => ({ q: linkedQuery || undefined }));
  const [pagination, setPagination] = useState({ page: 1, pageSize: 20 });
  const [exporting, setExporting] = useState(false);
  const warehouses = useQuery({ queryKey: ['warehouses-mine'], queryFn: () => catalogApi.warehouses({ mine: true }) });
  useEffect(() => {
    form.resetFields();
    form.setFieldValue('q', linkedQuery || undefined);
    setFilters({ q: linkedQuery || undefined });
    setPagination((state) => ({ ...state, page: 1 }));
  }, [form, linkedQuery]);
  const results = useQuery({
    queryKey: ['document-search', filters, pagination], queryFn: () => documentApi.search({ ...filters, ...pagination }),
    placeholderData: (previous, query) => query?.queryKey[1] === filters ? previous : undefined,
  });

  function search({ range, ...fields }) {
    const { types, ...rest } = fields;
    setFilters({ ...rest, types: types?.length ? types.join(',') : undefined,
      from: range?.[0]?.format('YYYY-MM-DD'), to: range?.[1]?.format('YYYY-MM-DD') });
    setPagination((state) => ({ ...state, page: 1 }));
  }

  async function exportExcel() {
    setExporting(true);
    try {
      await documentApi.exportSearch(filters);
    } catch (err) {
      message.error(err.message);
    } finally {
      setExporting(false);
    }
  }

  function open(row) {
    openReference({ type: row.type, id: row.id, canOpen: true });
  }

  return (
    <Card title="Tra cứu chứng từ" extra={can('DOC_SEARCH', 'export') && (
      <Button icon={<FileExcelOutlined />} loading={exporting} onClick={exportExcel}>Xuất Excel</Button>
    )}>
      <Form form={form} layout="inline" onFinish={search} style={{ rowGap: 8, marginBottom: 14 }}>
        <Form.Item name="q" label="Từ khóa"><Input allowClear maxLength={160} placeholder="Số chứng từ, mã hàng, đối tác, diễn giải" /></Form.Item>
        <Form.Item name="types" label="Loại">
          <Select mode="multiple" maxTagCount="responsive" allowClear showSearch optionFilterProp="label" popupMatchSelectWidth={250}
            placeholder="Tất cả" style={{ minWidth: 135 }} options={Object.entries(TYPES)
            .filter(([, [, fn]]) => can(fn, 'view')).map(([value, [label]]) => ({ value, label }))} />
        </Form.Item>
        <Form.Item name="warehouseId" label="Kho">
          <Select allowClear showSearch optionFilterProp="label" placeholder="Tất cả" loading={warehouses.isFetching} style={{ minWidth: 125 }}
            options={(warehouses.data ?? []).map((w) => ({ value: w.id, label: `${w.code} – ${w.name}` }))} />
        </Form.Item>
        <Form.Item name="status" label="Trạng thái">
          <Select allowClear placeholder="Tất cả" style={{ minWidth: 135 }}
            options={Object.entries(STATUSES).map(([value, { label }]) => ({ value, label }))} />
        </Form.Item>
        <Form.Item name="range" label="Ngày hạch toán"><DatePicker.RangePicker placeholder={["Từ ngày (dd/mm/yyyy)","Đến ngày (dd/mm/yyyy)"]} format="DD/MM/YYYY" /></Form.Item>
        <Form.Item>
          <Space>
            <Button type="primary" htmlType="submit" icon={<SearchOutlined />}>Tra cứu</Button>
            <Button onClick={() => { form.resetFields(); search({}); }}>Xóa lọc</Button>
          </Space>
        </Form.Item>
      </Form>
      {results.isError && <Alert type="error" showIcon message={results.error.message} />}
      <Table size="small" rowKey={(row) => `${row.type}-${row.id}`} loading={results.isFetching} dataSource={results.data?.data ?? []}
        scroll={{ x: 820 }}
        pagination={{ current: pagination.page, pageSize: pagination.pageSize, total: results.data?.total ?? 0,
          showSizeChanger: true, showTotal: (total) => `Tổng số: ${total} chứng từ`, pageSizeOptions: [20, 50, 100],
          onChange: (page, pageSize) => setPagination({ page: pageSize === pagination.pageSize ? page : 1, pageSize }) }}
        columns={[
          { title: 'Ngày hạch toán', dataIndex: 'postingDate', width: 132, render: (date) => dayjs(date).format('DD/MM/YYYY') },
          { title: 'Số chứng từ', dataIndex: 'docNo', width: 166, render: (number, row) => <Button size="small" type="link" onClick={() => open(row)}>{number}</Button> },
          { title: 'Loại', dataIndex: 'type', width: 132, render: (type) => TYPES[type][0] },
          { title: 'Kho', key: 'warehouses', width: 126, render: (_, row) => [row.warehouseCode, row.destWarehouseCode].filter(Boolean).join(' → ') || '—' },
          { title: 'Trạng thái', dataIndex: 'status', width: 136, render: (status) => <Tag color={STATUSES[status]?.color}>{STATUSES[status]?.label ?? status}</Tag> },
          { title: 'Đối tác', dataIndex: 'partnerName', width: 155, ellipsis: true, render: (name) => name || '—' },
          { title: 'Diễn giải', dataIndex: 'note', ellipsis: true },
        ]} />
    </Card>
  );
}
