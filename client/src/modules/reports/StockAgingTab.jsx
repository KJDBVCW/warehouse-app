import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  App,
  Button,
  Card,
  Checkbox,
  Col,
  DatePicker,
  Input,
  InputNumber,
  Row,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { FileExcelOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { operationsApi } from '../../api/operations.js';
import { fmtMoney } from '../../api/inventory.js';
import { useCan } from '../../auth/usePermission.js';
import { fmtQty, useWarehouses } from '../../components/catalog.jsx';

const BUCKET_COLORS = {
  '0-30': 'green',
  '31-60': 'blue',
  '61-90': 'orange',
  '>90': 'red',
};

const PRIORITY_META = {
  critical: { color: 'red' },
  high: { color: 'volcano' },
  medium: { color: 'orange' },
  normal: { color: 'default' },
};

export default function StockAgingTab() {
  const { message } = App.useApp();
  const { can } = useCan();
  const warehousesQ = useWarehouses();

  const [warehouseId, setWarehouseId] = useState(undefined);
  const [asOfDate, setAsOfDate] = useState(dayjs());
  const [slowDays, setSlowDays] = useState(60);
  const [bucket, setBucket] = useState(undefined);
  const [slowOnly, setSlowOnly] = useState(false);
  const [q, setQ] = useState('');
  const [exporting, setExporting] = useState(false);

  const params = {
    warehouseId,
    asOfDate: asOfDate ? asOfDate.format('YYYY-MM-DD') : undefined,
    slowDays,
    bucket,
    slowOnly: slowOnly ? 'true' : undefined,
    q: q.trim() || undefined,
  };

  const agingQ = useQuery({
    queryKey: ['report-stock-aging', params],
    queryFn: () => operationsApi.stockAging(params),
  });

  const data = agingQ.data;
  const s = data?.summary ?? { totalRows: 0, slowMovingCount: 0, over90Count: 0, expiringOrExpiredCount: 0, bucketCounts: {} };

  const onExport = async () => {
    setExporting(true);
    try {
      await operationsApi.stockAgingExcel(params);
    } catch (err) {
      message.error(err?.message || 'Không xuất được Excel tuổi tồn kho.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <Card title="Tuổi tồn & Chậm luân chuyển">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
        <Space wrap>
          <Select
            allowClear
            placeholder="Tất cả kho"
            style={{ width: 200 }}
            value={warehouseId}
            onChange={setWarehouseId}
            options={(warehousesQ.data ?? []).map((w) => ({ value: w.id, label: `${w.code} – ${w.name}` }))}
          />
          <DatePicker placeholder="Chọn hoặc nhập ngày (dd/mm/yyyy)"
            format="DD/MM/YYYY"
            value={asOfDate}
            onChange={(d) => setAsOfDate(d || dayjs())}
            allowClear={false}
          />
          <InputNumber placeholder="Nhập số ngày"
            min={1}
            max={3650}
            addonBefore="Chậm ≥"
            addonAfter="ngày"
            style={{ width: 175 }}
            value={slowDays}
            onChange={(v) => setSlowDays(v || 60)}
          />
          <Select
            allowClear
            placeholder="Nhóm tuổi tồn"
            style={{ width: 140 }}
            value={bucket}
            onChange={setBucket}
            options={[
              { value: '0-30', label: '0 – 30 ngày' },
              { value: '31-60', label: '31 – 60 ngày' },
              { value: '61-90', label: '61 – 90 ngày' },
              { value: '>90', label: '> 90 ngày' },
            ]}
          />
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder="Mã/tên hàng, số lô..."
            style={{ width: 190 }}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <Checkbox title="Chọn chỉ hiện cần ưu tiên xuất" checked={slowOnly} onChange={(e) => setSlowOnly(e.target.checked)}>
            Chỉ hiện cần ưu tiên xuất
          </Checkbox>
        </Space>
        <Space wrap>
          <Button icon={<ReloadOutlined />} onClick={() => agingQ.refetch()} loading={agingQ.isFetching} title="Làm mới" />
          {can('REPORT', 'export') && (
            <Button type="primary" icon={<FileExcelOutlined />} loading={exporting} onClick={onExport}>
              Xuất Excel
            </Button>
          )}
        </Space>
      </div>

        <Table
          rowKey="key"
          size="small"
          loading={agingQ.isLoading}
          dataSource={data?.rows ?? []}
          scroll={{ x: 1250 }}
          pagination={{ pageSize: 20, showSizeChanger: true, showTotal: (t) => `${t} dòng` }}
          columns={[
            { title: 'Kho', dataIndex: 'warehouseCode', width: 85 },
            { title: 'Mặt hàng', key: 'it', width: 220, render: (_, r) => `${r.itemCode} – ${r.itemName}` },
            { title: 'Lô', dataIndex: 'lotNo', width: 110, render: (v) => v ?? '—' },
            { title: 'SL tồn', key: 'q', width: 110, align: 'right', render: (_, r) => `${fmtQty(r.qty)} ${r.unitCode}` },
            { title: 'Giá trị tạm', dataIndex: 'valueVnd', width: 120, align: 'right', render: fmtMoney },
            { title: 'Nhập đầu (FIFO)', dataIndex: 'firstInDate', width: 115 },
            { title: 'Xuất gần nhất', dataIndex: 'lastOutDate', width: 115, render: (v) => v || <Typography.Text type="secondary">Chưa xuất</Typography.Text> },
            {
              title: 'Tuổi tồn',
              key: 'age',
              width: 110,
              render: (_, r) => <Tag color={BUCKET_COLORS[r.bucket]}>{r.ageDays} ngày</Tag>,
            },
            {
              title: 'Chưa xuất',
              dataIndex: 'daysWithoutOut',
              width: 95,
              align: 'right',
              render: (v, r) => (r.isSlowMoving ? <Typography.Text type="danger" strong>{v} ngày</Typography.Text> : `${v} ngày`),
            },
            {
              title: 'HSD (FEFO)',
              dataIndex: 'expDate',
              width: 110,
              render: (v, r) =>
                v ? <Tag color={r.isExpired ? 'red' : r.isExpiringSoon ? 'volcano' : 'default'}>{v}</Tag> : '—',
            },
            {
              title: 'Đề xuất xử lý / điều phối',
              dataIndex: 'recommendation',
              width: 240,
              render: (v, r) => <Tag color={PRIORITY_META[r.priorityLevel]?.color}>{v}</Tag>,
            },
          ]}
        />
      </Card>
  );
}
