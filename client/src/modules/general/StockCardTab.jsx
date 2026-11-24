import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Col, DatePicker, Row, Select, Space, Statistic, Table, Tag } from 'antd';
import { SearchOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { catalogApi } from '../../api/catalog.js';
import { DOC_CONFIG, inventoryApi } from '../../api/inventory.js';
import { fmtQty } from '../../components/catalog.jsx';

/** MH28 – Thẻ kho (GĐ3: theo dõi số lượng; giá trị bổ sung sau khi có tính giá ở GĐ6). */
export default function StockCardTab() {
  const navigate = useNavigate();
  const [warehouseId, setWarehouseId] = useState();
  const [itemId, setItemId] = useState();
  const [binId, setBinId] = useState();
  const [lotId, setLotId] = useState();
  const [range, setRange] = useState([dayjs().startOf('month'), dayjs().endOf('month')]);
  const [submitted, setSubmitted] = useState(null);

  const warehousesQ = useQuery({
    queryKey: ['warehouses-mine'],
    queryFn: () => catalogApi.warehouses({ mine: true }),
  });
  const itemsQ = useQuery({
    queryKey: ['items-select-all'],
    queryFn: () => catalogApi.items({ pageSize: 200 }).then((r) => r.data),
  });
  const binsQ = useQuery({
    queryKey: ['bins-wh-card', warehouseId],
    queryFn: () => catalogApi.bins({ warehouseId }),
    enabled: !!warehouseId,
  });
  const lotsQ = useQuery({
    queryKey: ['lots-item-card', itemId],
    queryFn: () => inventoryApi.lotsForItem(itemId),
    enabled: !!itemId,
  });

  const cardQ = useQuery({
    queryKey: ['stock-card', submitted],
    queryFn: () => inventoryApi.stockCard(submitted),
    enabled: !!submitted,
  });

  const canRun = !!(warehouseId && itemId && range?.[0] && range?.[1]);
  const run = () => {
    if (!canRun) return;
    setSubmitted({
      warehouseId,
      itemId,
      from: range[0].format('YYYY-MM-DD'),
      to: range[1].format('YYYY-MM-DD'),
      binId: binId || undefined,
      lotId: lotId || undefined,
    });
  };

  const data = cardQ.data;
  const openDoc = (r) => {
    const route = DOC_CONFIG[r.docType]?.route;
    if (route) navigate(`${route}?open=${r.documentId}`);
  };

  const itemOptions = useMemo(
    () => (itemsQ.data ?? []).map((i) => ({ value: i.id, label: `${i.code} – ${i.name}` })),
    [itemsQ.data],
  );

  return (
    <Card title="Thẻ kho (S12-DN)">
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="Ở GĐ3, Thẻ kho hiển thị số lượng theo đơn vị tính chính (tồn đầu, nhập, xuất, tồn cuối). Cột đơn giá / thành tiền và xuất Excel/PDF sẽ bổ sung ở GĐ6."
      />
      <Space wrap style={{ marginBottom: 16 }}>
        <Select
          showSearch
          optionFilterProp="label"
          placeholder="Chọn kho *"
          style={{ width: 210 }}
          value={warehouseId}
          onChange={(v) => {
            setWarehouseId(v);
            setBinId(undefined);
          }}
          options={(warehousesQ.data ?? []).map((w) => ({ value: w.id, label: `${w.code} – ${w.name}` }))}
        />
        <Select
          showSearch
          optionFilterProp="label"
          placeholder="Chọn vật tư *"
          style={{ width: 260 }}
          value={itemId}
          onChange={(v) => {
            setItemId(v);
            setLotId(undefined);
          }}
          options={itemOptions}
        />
        <DatePicker.RangePicker format="DD/MM/YYYY" allowClear={false} value={range} onChange={setRange} />
        <Select
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder="Lọc theo ô"
          style={{ width: 150 }}
          disabled={!warehouseId}
          value={binId}
          onChange={setBinId}
          options={(binsQ.data ?? []).map((b) => ({ value: b.id, label: b.code }))}
        />
        <Select
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder="Lọc theo lô"
          style={{ width: 150 }}
          disabled={!itemId}
          value={lotId}
          onChange={setLotId}
          options={(lotsQ.data ?? []).map((l) => ({ value: l.id, label: l.lotNo }))}
        />
        <Button type="primary" icon={<SearchOutlined />} disabled={!canRun} loading={cardQ.isFetching} onClick={run}>
          Xem thẻ kho
        </Button>
      </Space>

      {cardQ.isError && <Alert type="error" showIcon style={{ marginBottom: 16 }} message={cardQ.error.message} />}

      {data && (
        <>
          <Row gutter={16} style={{ marginBottom: 16 }}>
            <Col xs={12} sm={6}>
              <Card size="small">
                <Statistic title={`Tồn đầu kỳ (${data.item.baseUnitCode})`} value={data.openingQty} formatter={fmtQty} />
              </Card>
            </Col>
            <Col xs={12} sm={6}>
              <Card size="small">
                <Statistic title="Tổng nhập trong kỳ" value={data.totalInQty} valueStyle={{ color: '#3f8600' }} formatter={fmtQty} />
              </Card>
            </Col>
            <Col xs={12} sm={6}>
              <Card size="small">
                <Statistic title="Tổng xuất trong kỳ" value={data.totalOutQty} valueStyle={{ color: '#cf1322' }} formatter={fmtQty} />
              </Card>
            </Col>
            <Col xs={12} sm={6}>
              <Card size="small">
                <Statistic title={`Tồn cuối kỳ (${data.item.baseUnitCode})`} value={data.closingQty} formatter={fmtQty} />
              </Card>
            </Col>
          </Row>

          <Table
            rowKey="id"
            size="small"
            loading={cardQ.isFetching}
            pagination={{ pageSize: 50 }}
            dataSource={data.rows}
            columns={[
              {
                title: 'Ngày',
                dataIndex: 'postingDate',
                width: 105,
                render: (v) => dayjs(v).format('DD/MM/YYYY'),
              },
              {
                title: 'Số chứng từ',
                dataIndex: 'docNo',
                width: 145,
                render: (v, r) => (
                  <Button type="link" style={{ padding: 0 }} onClick={() => openDoc(r)}>
                    {v}
                  </Button>
                ),
              },
              {
                title: 'Loại',
                dataIndex: 'docType',
                width: 75,
                render: (t) => <Tag color={t === 'XK' ? 'volcano' : 'green'}>{t}</Tag>,
              },
              { title: 'Ô', dataIndex: 'binCode', width: 120 },
              { title: 'Lô', dataIndex: 'lotNo', width: 120, render: (v) => v ?? '' },
              {
                title: 'Diễn giải',
                render: (_, r) => r.note || DOC_CONFIG[r.docType]?.reasons[r.reason] || r.reason,
              },
              {
                title: 'SL nhập',
                dataIndex: 'qtyIn',
                width: 110,
                align: 'right',
                render: (v) => (v > 0 ? <span style={{ color: '#3f8600' }}>{fmtQty(v)}</span> : ''),
              },
              {
                title: 'SL xuất',
                dataIndex: 'qtyOut',
                width: 110,
                align: 'right',
                render: (v) => (v > 0 ? <span style={{ color: '#cf1322' }}>{fmtQty(v)}</span> : ''),
              },
              {
                title: 'Tồn cuối dòng',
                dataIndex: 'balanceQty',
                width: 125,
                align: 'right',
                render: (v) => <b>{fmtQty(v)}</b>,
              },
            ]}
          />
        </>
      )}
    </Card>
  );
}
