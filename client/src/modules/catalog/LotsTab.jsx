import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Input, InputNumber, Select, Space, Table, Tag, Typography } from 'antd';
import { PrinterOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { catalogApi, LABELS, toOptions } from '../../api/catalog.js';
import { useCan } from '../../auth/usePermission.js';

const STATUS_COLOR = { available: 'green', quarantine: 'gold', expired: 'red', locked: 'orange' };
const fmtDate = (d) => (d ? dayjs(d).format('DD/MM/YYYY') : '');

export default function LotsTab() {
  const { can } = useCan();
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const openId = Number(params.get('open')) || null;
  const [filters, setFilters] = useState({ page: 1, pageSize: 20 });
  const lots = useQuery({ queryKey: ['lots', filters], queryFn: () => catalogApi.lots(filters) });
  const [selected, setSelected] = useState([]);
  const setFilter = (p) => setFilters((f) => ({ ...f, ...p, page: 1 }));

  const changeStatus = async (lot, status) => {
    try {
      await catalogApi.setLotStatus(lot.id, status);
      message.success(`Lô ${lot.lotNo}: ${LABELS.lotStatus[status]}.`);
      queryClient.invalidateQueries({ queryKey: ['lots'] });
    } catch (err) {
      message.error(err.message);
    }
  };

  return (
    <Card title="Lô hàng"
      extra={can('CAT_QR', 'print') && (
        <Button icon={<PrinterOutlined />} disabled={!selected.length} onClick={() => catalogApi.printLabels('lot', selected).catch((e) => message.error(e.message))}>
          In nhãn QR ({selected.length})
        </Button>
      )}>
      <Alert type="info" showIcon style={{ marginBottom: 12 }}
        message="Lô được tạo khi nhập kho (từ GĐ3). Tại đây xem hạn dùng và đổi trạng thái lô bằng tay. Lô hết hạn bị chặn xuất bán." />
      <Space wrap style={{ marginBottom: 12 }}>
        <Input.Search allowClear placeholder="Tìm số lô, mã hàng" style={{ width: 240 }} onSearch={(q) => setFilter({ q })} />
        <Select allowClear placeholder="Trạng thái" style={{ width: 160 }} options={toOptions(LABELS.lotStatus)} onChange={(status) => setFilter({ status })} />
        <Space.Compact>
          <Typography.Text style={{ padding: '4px 8px', border: '1px solid #d9d9d9', borderRight: 0, borderRadius: '6px 0 0 6px' }}>Hết hạn trong</Typography.Text>
          <InputNumber min={0} placeholder="số ngày" style={{ width: 110 }} onChange={(v) => setFilter({ expiringWithinDays: v ?? undefined })} />
        </Space.Compact>
      </Space>
      <Table rowKey="id" size="small" loading={lots.isLoading} dataSource={lots.data?.data ?? []}
        rowClassName={(r) => (r.id === openId ? 'ant-table-row-selected' : '')}
        rowSelection={can('CAT_QR', 'print') ? { selectedRowKeys: selected, onChange: setSelected, preserveSelectedRowKeys: true } : undefined}
        pagination={{ current: filters.page, pageSize: filters.pageSize, total: lots.data?.total ?? 0, onChange: (page, pageSize) => setFilters((f) => ({ ...f, page, pageSize })) }}
        columns={[
          { title: 'Số lô', dataIndex: 'lotNo', width: 150 },
          { title: 'Mặt hàng', key: 'i', render: (_, l) => `${l.itemCode} – ${l.itemName}` },
          { title: 'Ngày SX', dataIndex: 'mfgDate', width: 110, render: fmtDate },
          { title: 'Hạn dùng', dataIndex: 'expDate', width: 120, render: (v, l) => (l.isExpired && v ? <Typography.Text type="danger">{fmtDate(v)}</Typography.Text> : fmtDate(v)) },
          { title: 'Nhà cung cấp', dataIndex: 'supplierName', width: 180 },
          {
            title: 'Trạng thái', key: 's', width: 200,
            render: (_, l) => (
              <Space>
                <Tag color={STATUS_COLOR[l.status]}>{LABELS.lotStatus[l.status]}</Tag>
                {l.isExpired && l.status !== 'expired' && <Tag color="red">Quá hạn</Tag>}
              </Space>
            ),
          },
          {
            title: 'Đổi trạng thái', key: 'a', width: 170,
            render: (_, l) =>
              can('CAT_LOT', 'update') && (
                <Select size="small" style={{ width: 150 }} value={l.status} options={toOptions(LABELS.lotStatus)} onChange={(v) => changeStatus(l, v)} />
              ),
          },
        ]} />
    </Card>
  );
}
