import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Button, Card, DatePicker, Input, Select, Space, Table } from 'antd';
import { EyeOutlined, PlusOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { catalogApi } from '../../api/catalog.js';
import { DOC_CONFIG, DOC_STATUS, fmtMoney, inventoryApi } from '../../api/inventory.js';
import { useCan } from '../../auth/usePermission.js';
import InventoryDocModal, { DocStatusTag } from './InventoryDocModal.jsx';

export default function InventoryDocTab({ docType, extraActions = null, headerAlert = null }) {
  const cfg = DOC_CONFIG[docType];
  const { can } = useCan();
  const [searchParams, setSearchParams] = useSearchParams();

  const [q, setQ] = useState('');
  const [warehouseId, setWarehouseId] = useState();
  const [status, setStatus] = useState();
  const [range, setRange] = useState(null);
  const [page, setPage] = useState(1);
  const [modalOpen, setModalOpen] = useState(false);
  const [openId, setOpenId] = useState(null);

  // Mở trực tiếp chứng từ khi đi từ ô quét QR (DOC:...) hoặc từ Thẻ kho / Chờ duyệt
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
    type: docType,
    q: q || undefined,
    warehouseId,
    status,
    from: range?.[0]?.format('YYYY-MM-DD'),
    to: range?.[1]?.format('YYYY-MM-DD'),
    page,
    pageSize: 20,
  };

  const listQ = useQuery({
    queryKey: ['inv-docs', params],
    queryFn: () => inventoryApi.list(params),
  });

  const openNew = () => {
    setOpenId(null);
    setModalOpen(true);
  };
  const openDoc = (id) => {
    setOpenId(id);
    setModalOpen(true);
  };

  return (
    <Card
      title={cfg.title}
      extra={
        <Space>
          {extraActions}
          {can(cfg.fn, 'create') && (
            <Button type="primary" icon={<PlusOutlined />} onClick={openNew}>
              Lập {cfg.title.toLowerCase()}
            </Button>
          )}
        </Space>
      }
    >
      {headerAlert}
      <Space wrap style={{ marginBottom: 16 }}>
        <Input.Search
          allowClear
          placeholder="Tìm số phiếu, diễn giải, đối tác"
          style={{ width: 240 }}
          onSearch={(v) => {
            setQ(v);
            setPage(1);
          }}
        />
        <Select
          allowClear
          placeholder="Tất cả kho"
          style={{ width: 200 }}
          value={warehouseId}
          onChange={(v) => {
            setWarehouseId(v);
            setPage(1);
          }}
          options={(warehousesQ.data ?? []).map((w) => ({ value: w.id, label: `${w.code} – ${w.name}` }))}
        />
        <Select
          allowClear
          placeholder="Trạng thái"
          style={{ width: 160 }}
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          options={Object.entries(DOC_STATUS).map(([value, v]) => ({ value, label: v.label }))}
        />
        <DatePicker.RangePicker
          format="DD/MM/YYYY"
          value={range}
          onChange={(r) => {
            setRange(r);
            setPage(1);
          }}
        />
      </Space>

      <Table
        rowKey="id"
        size="small"
        loading={listQ.isLoading}
        dataSource={listQ.data?.data ?? []}
        pagination={{
          current: page,
          pageSize: 20,
          total: listQ.data?.total ?? 0,
          onChange: setPage,
        }}
        columns={[
          {
            title: 'Số phiếu',
            dataIndex: 'docNo',
            width: 145,
            render: (v, r) => (
              <Button type="link" style={{ padding: 0 }} onClick={() => openDoc(r.id)}>
                {v}
              </Button>
            ),
          },
          {
            title: 'Ngày CT',
            dataIndex: 'docDate',
            width: 100,
            render: (v) => dayjs(v).format('DD/MM/YYYY'),
          },
          {
            title: 'Ngày HT',
            dataIndex: 'postingDate',
            width: 100,
            render: (v, r) => dayjs(v ?? r.docDate).format('DD/MM/YYYY'),
          },
          {
            title: 'Lý do',
            dataIndex: 'reason',
            width: 165,
            render: (v) => cfg.reasons[v] ?? v,
          },
          {
            title: 'Kho',
            render: (_, r) => `${r.warehouseCode} – ${r.warehouseName}`,
          },
          ...(docType !== 'DK'
            ? [{ title: 'Đối tác', dataIndex: 'partnerName', render: (v) => v ?? '' }]
            : []),
          { title: 'Số dòng', dataIndex: 'lineCount', width: 75, align: 'right' },
          {
            title: 'Tổng tiền',
            dataIndex: 'totalAmount',
            width: 130,
            align: 'right',
            render: (v) => fmtMoney(v),
          },
          {
            title: 'Trạng thái',
            dataIndex: 'status',
            width: 135,
            render: (s) => <DocStatusTag status={s} />,
          },
          { title: 'Người lập', dataIndex: 'createdByName', width: 140 },
          {
            title: '',
            width: 70,
            render: (_, r) => (
              <Button size="small" icon={<EyeOutlined />} onClick={() => openDoc(r.id)}>
                Mở
              </Button>
            ),
          },
        ]}
      />

      <InventoryDocModal
        docType={docType}
        docId={openId}
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onChanged={() => listQ.refetch()}
      />
    </Card>
  );
}
