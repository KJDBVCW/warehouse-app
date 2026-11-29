import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Card, DatePicker, Input, Select, Space, Table, Tag, Typography } from 'antd';
import { EyeOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { documentSearchApi } from '../../api/aiDashboard.js';
import { catalogApi } from '../../api/catalog.js';
import { fmtMoney } from '../../api/inventory.js';
import { useReferenceModal } from '../../components/ReferenceModalHost.jsx';
import { DocStatusTag } from '../warehouse/InventoryDocModal.jsx';

const DOC_TYPE_OPTIONS = [
  { value: 'NK', label: 'NK – Phiếu nhập kho' },
  { value: 'XK', label: 'XK – Phiếu xuất kho' },
  { value: 'CK', label: 'CK – Phiếu chuyển kho' },
  { value: 'LR', label: 'LR – Lắp ráp / Tháo dỡ' },
  { value: 'DK', label: 'DK – Số dư đầu kỳ' },
  { value: 'LSX', label: 'LSX – Lệnh sản xuất' },
  { value: 'KK', label: 'KK – Phiếu kiểm kê' },
  { value: 'DMH', label: 'DMH – Đơn mua hàng' },
  { value: 'DBH', label: 'DBH – Đơn bán hàng' },
  { value: 'HD', label: 'HD – Hóa đơn' },
];

const STATUS_OPTIONS = [
  { value: 'draft', label: 'Nháp' },
  { value: 'counting', label: 'Đang kiểm kê' },
  { value: 'pending_l1', label: 'Chờ duyệt C1' },
  { value: 'pending_l2', label: 'Chờ duyệt C2' },
  { value: 'approved', label: 'Đã duyệt' },
  { value: 'posted', label: 'Đã ghi sổ' },
  { value: 'active', label: 'Hiệu lực (HĐ)' },
  { value: 'closed', label: 'Đã đóng' },
  { value: 'cancelled', label: 'Đã hủy' },
];

/** Tra cứu chứng từ toàn hệ thống (DOC_SEARCH) – gộp 10 loại chứng từ theo quyền kho & quyền phân hệ. */
export default function DocumentSearchTab() {
  const { openReference } = useReferenceModal();
  const [filters, setFilters] = useState({
    q: '',
    types: [],
    status: undefined,
    warehouseId: undefined,
    from: undefined,
    to: undefined,
    page: 1,
    pageSize: 20,
  });

  const warehousesQ = useQuery({
    queryKey: ['warehouses-mine'],
    queryFn: () => catalogApi.warehouses({ mine: true }),
  });

  const listQ = useQuery({
    queryKey: ['doc-search', filters],
    queryFn: () =>
      documentSearchApi.search({
        q: filters.q || undefined,
        types: filters.types.length ? filters.types.join(',') : undefined,
        status: filters.status || undefined,
        warehouseId: filters.warehouseId || undefined,
        from: filters.from || undefined,
        to: filters.to || undefined,
        page: filters.page,
        pageSize: filters.pageSize,
      }),
    keepPreviousData: true,
  });

  const setFilter = (patch) => setFilters((f) => ({ ...f, ...patch, page: 1 }));
  const rows = listQ.data?.data ?? [];
  const total = listQ.data?.total ?? 0;

  return (
    <Card title="Tra cứu chứng từ toàn hệ thống">
      <div className="module-toolbar">
        <Space wrap>
          <Input.Search
            allowClear
            prefix={<SearchOutlined />}
            placeholder="Số chứng từ, đối tác, ghi chú..."
            style={{ width: 250 }}
            onSearch={(q) => setFilter({ q })}
          />
          <Select
            mode="multiple"
            allowClear
            maxTagCount={2}
            placeholder="Loại chứng từ (tất cả)"
            style={{ minWidth: 210 }}
            value={filters.types}
            onChange={(types) => setFilter({ types })}
            options={DOC_TYPE_OPTIONS}
          />
          <Select
            allowClear
            placeholder="Trạng thái"
            style={{ width: 155 }}
            value={filters.status}
            onChange={(status) => setFilter({ status })}
            options={STATUS_OPTIONS}
          />
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="Lọc theo kho"
            style={{ width: 190 }}
            value={filters.warehouseId}
            onChange={(warehouseId) => setFilter({ warehouseId })}
            options={(warehousesQ.data ?? []).map((w) => ({ value: w.id, label: `${w.code} – ${w.name}` }))}
          />
          <DatePicker.RangePicker
            format="DD/MM/YYYY"
            onChange={(r) =>
              setFilter({
                from: r?.[0]?.format('YYYY-MM-DD'),
                to: r?.[1]?.format('YYYY-MM-DD'),
              })
            }
          />
        </Space>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={() => listQ.refetch()} loading={listQ.isFetching} title="Làm mới" />
        </Space>
      </div>

      <Table
        rowKey={(r) => `${r.docType}-${r.id}`}
        size="small"
        loading={listQ.isLoading}
        dataSource={rows}
        scroll={{ x: 1080 }}
        pagination={{
          current: filters.page,
          pageSize: filters.pageSize,
          total,
          showSizeChanger: true,
          showTotal: (t) => `${t} chứng từ`,
          onChange: (page, pageSize) => setFilters((f) => ({ ...f, page, pageSize })),
        }}
        columns={[
          {
            title: 'Loại',
            dataIndex: 'docType',
            width: 85,
            render: (t) => <Tag color="geekblue">{t}</Tag>,
          },
          {
            title: 'Số chứng từ',
            dataIndex: 'docNo',
            width: 155,
            render: (v, r) => (
              <Button
                type="link"
                style={{ padding: 0, fontWeight: 600 }}
                onClick={() => openReference({ type: r.docType, id: r.id, canOpen: true })}
              >
                {v}
              </Button>
            ),
          },
          {
            title: 'Ngày chứng từ',
            dataIndex: 'docDate',
            width: 115,
            render: (v) => (v ? dayjs(v).format('DD/MM/YYYY') : '—'),
          },
          {
            title: 'Kho',
            key: 'wh',
            width: 165,
            render: (_, r) => (r.warehouseCode ? `${r.warehouseCode} – ${r.warehouseName}` : <Typography.Text type="secondary">Toàn công ty</Typography.Text>),
          },
          { title: 'Đối tác / Liên hệ', dataIndex: 'partnerName', width: 180, render: (v) => v || '—' },
          { title: 'Diễn giải / Ghi chú', dataIndex: 'note', ellipsis: true, render: (v) => v || '—' },
          {
            title: 'Tổng tiền',
            dataIndex: 'totalAmount',
            width: 125,
            align: 'right',
            render: (v) => (v ? fmtMoney(v) : '—'),
          },
          {
            title: 'Trạng thái',
            dataIndex: 'status',
            width: 125,
            render: (s) => (s === 'active' ? <Tag color="green">Hiệu lực</Tag> : <DocStatusTag status={s} />),
          },
          { title: 'Người lập', dataIndex: 'createdByName', width: 135, render: (v) => v || '—' },
          {
            title: '',
            width: 75,
            render: (_, r) => (
              <Button
                size="small"
                icon={<EyeOutlined />}
                onClick={() => openReference({ type: r.docType, id: r.id, canOpen: true })}
              >
                Mở
              </Button>
            ),
          },
        ]}
      />
    </Card>
  );
}
