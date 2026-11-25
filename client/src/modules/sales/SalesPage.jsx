import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Button, Card, DatePicker, Input, Select, Space, Table } from 'antd';
import { EyeOutlined, PlusOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { DELIVERY_STATUS, DOC_STATUS, fmtMoney, salesOrderApi } from '../../api/inventory.js';
import { catalogApi } from '../../api/catalog.js';
import { useCan } from '../../auth/usePermission.js';
import { DocStatusTag } from '../warehouse/InventoryDocModal.jsx';
import SalesOrderModal, { DeliveryStatusTag } from './SalesOrderModal.jsx';

/** MH12 – Đơn bán hàng (DBH). */
export default function SalesPage() {
  const { can } = useCan();
  const [searchParams, setSearchParams] = useSearchParams();

  const [q, setQ] = useState('');
  const [status, setStatus] = useState();
  const [deliveryStatus, setDeliveryStatus] = useState();
  const [customerId, setCustomerId] = useState();
  const [range, setRange] = useState(null);
  const [page, setPage] = useState(1);
  const [modalOpen, setModalOpen] = useState(false);
  const [openId, setOpenId] = useState(null);

  useEffect(() => {
    const openParam = Number(searchParams.get('open'));
    if (openParam > 0) {
      setOpenId(openParam);
      setModalOpen(true);
      searchParams.delete('open');
      setSearchParams(searchParams, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const customersQ = useQuery({
    queryKey: ['partners-customers'],
    queryFn: () => catalogApi.partners({ role: 'customer', pageSize: 200 }).then((r) => r.data),
  });

  const params = {
    q: q || undefined,
    status,
    deliveryStatus,
    customerId,
    from: range?.[0]?.format('YYYY-MM-DD'),
    to: range?.[1]?.format('YYYY-MM-DD'),
    page,
    pageSize: 20,
  };

  const listQ = useQuery({
    queryKey: ['sales-orders', params],
    queryFn: () => salesOrderApi.list(params),
  });

  const openOrder = (id) => {
    setOpenId(id);
    setModalOpen(true);
  };

  return (
    <Card
      title="Đơn bán hàng (DBH)"
      extra={
        can('SALES_ORDER', 'create') && (
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              setOpenId(null);
              setModalOpen(true);
            }}
          >
            Lập đơn bán hàng
          </Button>
        )
      }
    >
      <Space wrap style={{ marginBottom: 14 }}>
        <Input.Search allowClear placeholder="Tìm số đơn, khách hàng, diễn giải" style={{ width: 240 }} onSearch={(v) => { setQ(v); setPage(1); }} />
        <Select
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder="Khách hàng"
          style={{ width: 210 }}
          value={customerId}
          onChange={(v) => { setCustomerId(v); setPage(1); }}
          options={(customersQ.data ?? []).map((p) => ({ value: p.id, label: `${p.code} – ${p.name}` }))}
        />
        <Select
          allowClear
          placeholder="Trạng thái duyệt"
          style={{ width: 165 }}
          value={status}
          onChange={(v) => { setStatus(v); setPage(1); }}
          options={['draft', 'pending_l1', 'pending_l2', 'approved', 'cancelled'].map((value) => ({
            value,
            label: DOC_STATUS[value].label,
          }))}
        />
        <Select
          allowClear
          placeholder="Trạng thái giao"
          style={{ width: 155 }}
          value={deliveryStatus}
          onChange={(v) => { setDeliveryStatus(v); setPage(1); }}
          options={Object.entries(DELIVERY_STATUS).map(([value, m]) => ({ value, label: m.label }))}
        />
        <DatePicker.RangePicker format="DD/MM/YYYY" value={range} onChange={(r) => { setRange(r); setPage(1); }} />
      </Space>

      <Table
        rowKey="id"
        size="small"
        loading={listQ.isLoading}
        dataSource={listQ.data?.data ?? []}
        pagination={{ current: page, pageSize: 20, total: listQ.data?.total ?? 0, onChange: setPage }}
        columns={[
          {
            title: 'Số đơn',
            dataIndex: 'docNo',
            width: 145,
            render: (v, r) => (
              <Button type="link" style={{ padding: 0 }} onClick={() => openOrder(r.id)}>
                {v}
              </Button>
            ),
          },
          { title: 'Ngày HT', dataIndex: 'postingDate', width: 100, render: (v) => dayjs(v).format('DD/MM/YYYY') },
          { title: 'Giao dự kiến', dataIndex: 'expectedDate', width: 105, render: (v) => (v ? dayjs(v).format('DD/MM/YYYY') : '—') },
          { title: 'Khách hàng', render: (_, r) => `${r.customerCode} – ${r.customerName}` },
          { title: 'Tổng tiền', dataIndex: 'grandTotal', width: 130, align: 'right', render: fmtMoney },
          { title: 'Trạng thái', dataIndex: 'status', width: 135, render: (s) => <DocStatusTag status={s} /> },
          { title: 'Giao hàng', dataIndex: 'deliveryStatus', width: 125, render: (s) => <DeliveryStatusTag status={s} /> },
          { title: 'Người lập', dataIndex: 'createdByName', width: 135 },
          {
            title: '',
            width: 72,
            render: (_, r) => (
              <Button size="small" icon={<EyeOutlined />} onClick={() => openOrder(r.id)}>
                Mở
              </Button>
            ),
          },
        ]}
      />

      <SalesOrderModal orderId={openId} open={modalOpen} onClose={() => setModalOpen(false)} onChanged={() => listQ.refetch()} />
    </Card>
  );
}
