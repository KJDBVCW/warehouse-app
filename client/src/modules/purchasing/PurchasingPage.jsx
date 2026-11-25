import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Button, Card, DatePicker, Input, Select, Space, Table } from 'antd';
import { EyeOutlined, PlusOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { DOC_STATUS, RECEIPT_STATUS, fmtMoney, purchaseOrderApi } from '../../api/inventory.js';
import { catalogApi } from '../../api/catalog.js';
import { useCan } from '../../auth/usePermission.js';
import { DocStatusTag } from '../warehouse/InventoryDocModal.jsx';
import PurchaseOrderModal, { ReceiptStatusTag } from './PurchaseOrderModal.jsx';

/** MH11 – Đơn mua hàng (DMH). */
export default function PurchasingPage() {
  const { can } = useCan();
  const [searchParams, setSearchParams] = useSearchParams();

  const [q, setQ] = useState('');
  const [status, setStatus] = useState();
  const [receiptStatus, setReceiptStatus] = useState();
  const [supplierId, setSupplierId] = useState();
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

  const suppliersQ = useQuery({
    queryKey: ['partners-suppliers'],
    queryFn: () => catalogApi.partners({ role: 'supplier', pageSize: 200 }).then((r) => r.data),
  });

  const params = {
    q: q || undefined,
    status,
    receiptStatus,
    supplierId,
    from: range?.[0]?.format('YYYY-MM-DD'),
    to: range?.[1]?.format('YYYY-MM-DD'),
    page,
    pageSize: 20,
  };

  const listQ = useQuery({
    queryKey: ['purchase-orders', params],
    queryFn: () => purchaseOrderApi.list(params),
  });

  const openOrder = (id) => {
    setOpenId(id);
    setModalOpen(true);
  };

  return (
    <Card
      title="Đơn mua hàng (DMH)"
      extra={
        can('PURCHASE_ORDER', 'create') && (
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              setOpenId(null);
              setModalOpen(true);
            }}
          >
            Lập đơn mua hàng
          </Button>
        )
      }
    >
      <Space wrap style={{ marginBottom: 14 }}>
        <Input.Search allowClear placeholder="Tìm số đơn, NCC, diễn giải" style={{ width: 240 }} onSearch={(v) => { setQ(v); setPage(1); }} />
        <Select
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder="Nhà cung cấp"
          style={{ width: 210 }}
          value={supplierId}
          onChange={(v) => { setSupplierId(v); setPage(1); }}
          options={(suppliersQ.data ?? []).map((p) => ({ value: p.id, label: `${p.code} – ${p.name}` }))}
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
          placeholder="Trạng thái nhận"
          style={{ width: 155 }}
          value={receiptStatus}
          onChange={(v) => { setReceiptStatus(v); setPage(1); }}
          options={Object.entries(RECEIPT_STATUS).map(([value, m]) => ({ value, label: m.label }))}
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
          { title: 'Nhà cung cấp', render: (_, r) => `${r.supplierCode} – ${r.supplierName}` },
          { title: 'Tổng tiền', dataIndex: 'grandTotal', width: 130, align: 'right', render: fmtMoney },
          { title: 'Trạng thái', dataIndex: 'status', width: 135, render: (s) => <DocStatusTag status={s} /> },
          { title: 'Nhận hàng', dataIndex: 'receiptStatus', width: 125, render: (s) => <ReceiptStatusTag status={s} /> },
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

      <PurchaseOrderModal orderId={openId} open={modalOpen} onClose={() => setModalOpen(false)} onChanged={() => listQ.refetch()} />
    </Card>
  );
}
