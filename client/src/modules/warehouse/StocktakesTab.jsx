import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Button, Card, DatePicker, Input, Select, Space, Table } from 'antd';
import { EyeOutlined, PlusOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { catalogApi } from '../../api/catalog.js';
import { DOC_STATUS, fmtMoney, stocktakeApi } from '../../api/inventory.js';
import { useCan } from '../../auth/usePermission.js';
import { DocStatusTag } from './InventoryDocModal.jsx';
import StocktakeModal from './StocktakeModal.jsx';

/** MH21 – Kiểm kê kho (KK). */
export default function StocktakesTab() {
  const { can } = useCan();
  const [searchParams, setSearchParams] = useSearchParams();

  const [q, setQ] = useState('');
  const [warehouseId, setWarehouseId] = useState();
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

  const warehousesQ = useQuery({
    queryKey: ['warehouses-mine'],
    queryFn: () => catalogApi.warehouses({ mine: true }),
  });

  const params = {
    q: q || undefined,
    warehouseId,
    status,
    from: range?.[0]?.format('YYYY-MM-DD'),
    to: range?.[1]?.format('YYYY-MM-DD'),
    page,
    pageSize: 20,
  };

  const listQ = useQuery({
    queryKey: ['stocktakes', params],
    queryFn: () => stocktakeApi.list(params),
  });

  const openSt = (id) => {
    setOpenId(id);
    setModalOpen(true);
  };

  return (
    <Card
      title="Kiểm kê kho"
      extra={
        can('STOCKTAKE', 'create') && (
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              setOpenId(null);
              setModalOpen(true);
            }}
          >
            Lập phiếu kiểm kê
          </Button>
        )
      }
    >
      <Space wrap style={{ marginBottom: 14 }}>
        <Input.Search allowClear placeholder="Tìm số phiếu, diễn giải" style={{ width: 220 }} onSearch={(v) => { setQ(v); setPage(1); }} />
        <Select
          allowClear
          placeholder="Tất cả kho"
          style={{ width: 190 }}
          value={warehouseId}
          onChange={(v) => { setWarehouseId(v); setPage(1); }}
          options={(warehousesQ.data ?? []).map((w) => ({ value: w.id, label: `${w.code} – ${w.name}` }))}
        />
        <Select
          allowClear
          placeholder="Trạng thái"
          style={{ width: 165 }}
          value={status}
          onChange={(v) => { setStatus(v); setPage(1); }}
          options={['draft', 'counting', 'pending_l1', 'pending_l2', 'posted', 'cancelled'].map((value) => ({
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
            title: 'Số phiếu',
            dataIndex: 'docNo',
            width: 140,
            render: (v, r) => (
              <Button type="link" style={{ padding: 0 }} onClick={() => openSt(r.id)}>
                {v}
              </Button>
            ),
          },
          { title: 'Thời điểm chốt', dataIndex: 'postingDate', width: 115, render: (v) => dayjs(v).format('DD/MM/YYYY') },
          { title: 'Kho', render: (_, r) => `${r.warehouseCode} – ${r.warehouseName}` },
          { title: 'Phạm vi', dataIndex: 'scopeLabel', width: 165 },
          { title: 'Dòng / Lệch', width: 95, align: 'right', render: (_, r) => `${r.lineCount} / ${r.diffLineCount}` },
          { title: 'GT Thừa', dataIndex: 'surplusValue', width: 115, align: 'right', render: fmtMoney },
          { title: 'GT Thiếu', dataIndex: 'shortageValue', width: 115, align: 'right', render: fmtMoney },
          { title: 'Trạng thái', dataIndex: 'status', width: 130, render: (s) => <DocStatusTag status={s} /> },
          { title: 'Người lập', dataIndex: 'createdByName', width: 135 },
          {
            title: '',
            width: 70,
            render: (_, r) => (
              <Button size="small" icon={<EyeOutlined />} onClick={() => openSt(r.id)}>
                Mở
              </Button>
            ),
          },
        ]}
      />

      <StocktakeModal stocktakeId={openId} open={modalOpen} onClose={() => setModalOpen(false)} onChanged={() => listQ.refetch()} />
    </Card>
  );
}
