import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Button, Card, DatePicker, Input, Select, Space, Table } from 'antd';
import { EyeOutlined, PlusOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { DOC_STATUS, productionApi } from '../../api/inventory.js';
import { fmtQty } from '../../components/catalog.jsx';
import { useCan } from '../../auth/usePermission.js';
import { DocStatusTag } from './InventoryDocModal.jsx';
import ProductionOrderModal from './ProductionOrderModal.jsx';

/** MH19 – Danh sách lệnh sản xuất (LSX). */
export default function ProductionOrdersTab() {
  const { can } = useCan();
  const [searchParams, setSearchParams] = useSearchParams();

  const [q, setQ] = useState('');
  const [status, setStatus] = useState();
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

  const params = {
    q: q || undefined,
    status,
    from: range?.[0]?.format('YYYY-MM-DD'),
    to: range?.[1]?.format('YYYY-MM-DD'),
    page,
    pageSize: 20,
  };

  const listQ = useQuery({
    queryKey: ['production-orders', params],
    queryFn: () => productionApi.list(params),
  });

  const openOrder = (id) => {
    setOpenId(id);
    setModalOpen(true);
  };

  return (
    <Card
      title="Lệnh sản xuất"
      extra={
        can('PRODUCTION_ORDER', 'create') && (
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              setOpenId(null);
              setModalOpen(true);
            }}
          >
            Lập lệnh sản xuất
          </Button>
        )
      }
    >
      <Space wrap style={{ marginBottom: 14 }}>
        <Input.Search allowClear placeholder="Tìm số lệnh, mã/tên TP" style={{ width: 240 }} onSearch={(v) => { setQ(v); setPage(1); }} />
        <Select
          allowClear
          placeholder="Trạng thái"
          style={{ width: 165 }}
          value={status}
          onChange={(v) => { setStatus(v); setPage(1); }}
          options={['draft', 'pending_l1', 'pending_l2', 'approved', 'closed', 'cancelled'].map((value) => ({
            value,
            label: DOC_STATUS[value].label,
          }))}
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
            title: 'Số lệnh',
            dataIndex: 'docNo',
            width: 145,
            render: (v, r) => (
              <Button type="link" style={{ padding: 0 }} onClick={() => openOrder(r.id)}>
                {v}
              </Button>
            ),
          },
          { title: 'Ngày HT', dataIndex: 'postingDate', width: 100, render: (v) => dayjs(v).format('DD/MM/YYYY') },
          { title: 'Thành phẩm', render: (_, r) => `${r.itemCode} – ${r.itemName}` },
          { title: 'SL kế hoạch', width: 110, align: 'right', render: (_, r) => `${fmtQty(r.plannedQty)} ${r.baseUnitCode}` },
          { title: 'Đã nhập TP', width: 105, align: 'right', render: (_, r) => fmtQty(r.finishedQty) },
          { title: 'Kho NVL → TP', render: (_, r) => `${r.materialWarehouseCode} → ${r.finishedWarehouseCode}` },
          { title: 'Trạng thái', dataIndex: 'status', width: 130, render: (s) => <DocStatusTag status={s} /> },
          { title: 'Người lập', dataIndex: 'createdByName', width: 140 },
          {
            title: '',
            width: 70,
            render: (_, r) => (
              <Button size="small" icon={<EyeOutlined />} onClick={() => openOrder(r.id)}>
                Mở
              </Button>
            ),
          },
        ]}
      />

      <ProductionOrderModal orderId={openId} open={modalOpen} onClose={() => setModalOpen(false)} onChanged={() => listQ.refetch()} />
    </Card>
  );
}
