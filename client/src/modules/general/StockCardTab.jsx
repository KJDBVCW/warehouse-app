import CatalogItemSelect from '../../components/CatalogItemSelect.jsx';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Card, Col, DatePicker, Row, Select, Space, Statistic, Table, Tag } from 'antd';
import { FileExcelOutlined, FilePdfOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { catalogApi } from '../../api/catalog.js';
import { DOC_CONFIG, fmtMoney, inventoryApi, reportApi } from '../../api/inventory.js';
import { fmtQty } from '../../components/catalog.jsx';
import { useCan } from '../../auth/usePermission.js';

/** MH28 / MH30 – Thẻ kho S12-DN (đầy đủ số lượng, đơn giá, giá trị và xuất Excel / PDF). */
export default function StockCardTab() {
  const { message } = App.useApp();
  const { can } = useCan();
  const navigate = useNavigate();
  const [params] = useSearchParams();

  const [warehouseId, setWarehouseId] = useState(() => Number(params.get('warehouseId')) || undefined);
  const [itemId, setItemId] = useState(() => Number(params.get('itemId')) || undefined);
  const [binId, setBinId] = useState(() => Number(params.get('binId')) || undefined);
  const [lotId, setLotId] = useState();
  const [range, setRange] = useState(() => {
    const from = params.get('from');
    const to = params.get('to');
    if (from && to && from <= to && dayjs(from).format('YYYY-MM-DD') === from && dayjs(to).format('YYYY-MM-DD') === to) {
      return [dayjs(from), dayjs(to)];
    }
    return [dayjs().startOf('month'), dayjs().endOf('month')];
  });
  const [submitted, setSubmitted] = useState(() => warehouseId && itemId ? {
    warehouseId, itemId, binId, from: range[0].format('YYYY-MM-DD'), to: range[1].format('YYYY-MM-DD'),
  } : null);
  const [exporting, setExporting] = useState(false);

  const warehousesQ = useQuery({
    queryKey: ['warehouses-mine'],
    queryFn: () => catalogApi.warehouses({ mine: true }),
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

  const onExport = async (format) => {
    if (!submitted) return;
    setExporting(true);
    try {
      await reportApi.stockCardExport(submitted, format);
    } catch (err) {
      message.error(err.message);
    } finally {
      setExporting(false);
    }
  };

  const data = cardQ.data;
  const openDoc = (r) => {
    const route = DOC_CONFIG[r.docType]?.route;
    if (route) navigate(`${route}?open=${r.documentId}`);
  };


  const canExportExcel = can('REPORT', 'export') || can('STOCK_CARD', 'export');
  const canExportPdf = can('REPORT', 'print') || can('REPORT', 'export') || can('STOCK_CARD', 'print') || can('STOCK_CARD', 'export');

  return (
    <Card
      title="Thẻ kho (Mẫu số S12-DN)"
      extra={
        data && (
          <Space>
            {canExportExcel && (
              <Button icon={<FileExcelOutlined />} loading={exporting} onClick={() => onExport('xlsx')}>
                Xuất Excel
              </Button>
            )}
            {canExportPdf && (
              <Button icon={<FilePdfOutlined />} loading={exporting} onClick={() => onExport('pdf')}>
                Xuất PDF / In
              </Button>
            )}
          </Space>
        )
      }
    >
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
        <CatalogItemSelect
          placeholder="Chọn vật tư *"
          style={{ width: 260 }}
          value={itemId}
          onChange={(v) => {
            setItemId(v);
            setLotId(undefined);
          }}
        />
        <DatePicker.RangePicker placeholder={["Từ ngày (dd/mm/yyyy)","Đến ngày (dd/mm/yyyy)"]} format="DD/MM/YYYY" allowClear={false} value={range} onChange={setRange} />
        <Select
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder="Lọc theo ô"
          style={{ width: 145 }}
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
          style={{ width: 145 }}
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
          {data.isProvisionalCost && (
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 16 }}
              message={data.provisionalNote || 'Giá tạm – kỳ chưa tính giá'}
              description="Trong khoảng thời gian xem có kỳ chưa chạy tính giá xuất kho hoặc đang ở trạng thái Cần tính lại. Giá trị xuất kho hiện tại là giá tạm."
            />
          )}

          <Row gutter={12} style={{ marginBottom: 16 }}>
            <Col xs={12} sm={6}>
              <Card size="small">
                <Statistic
                  title={`Tồn đầu kỳ (${data.item.baseUnitCode})`}
                  value={data.openingQty}
                  formatter={fmtQty}
                />
                <div style={{ fontSize: 12, color: '#666' }}>Giá trị: {fmtMoney(data.openingValue)} đ</div>
              </Card>
            </Col>
            <Col xs={12} sm={6}>
              <Card size="small">
                <Statistic title="Tổng nhập" value={data.totalInQty} valueStyle={{ color: '#3f8600' }} formatter={fmtQty} />
                <div style={{ fontSize: 12, color: '#3f8600' }}>Giá trị: {fmtMoney(data.totalInValue)} đ</div>
              </Card>
            </Col>
            <Col xs={12} sm={6}>
              <Card size="small">
                <Statistic title="Tổng xuất" value={data.totalOutQty} valueStyle={{ color: '#cf1322' }} formatter={fmtQty} />
                <div style={{ fontSize: 12, color: '#cf1322' }}>Giá trị: {fmtMoney(data.totalOutValue)} đ</div>
              </Card>
            </Col>
            <Col xs={12} sm={6}>
              <Card size="small">
                <Statistic
                  title={`Tồn cuối kỳ (${data.item.baseUnitCode})`}
                  value={data.closingQty}
                  formatter={fmtQty}
                />
                <div style={{ fontSize: 12, fontWeight: 600 }}>Giá trị: {fmtMoney(data.closingValue)} đ</div>
              </Card>
            </Col>
          </Row>

          <Table
            rowKey="id"
            size="small"
            loading={cardQ.isFetching}
            pagination={{ pageSize: 50 }}
            scroll={{ x: 1180 }}
            dataSource={data.rows}
            columns={[
              {
                title: 'Ngày HT',
                dataIndex: 'postingDate',
                width: 98,
                render: (v) => dayjs(v).format('DD/MM/YYYY'),
              },
              {
                title: 'Số chứng từ',
                dataIndex: 'docNo',
                width: 135,
                render: (v, r) => (
                  <Button type="link" style={{ padding: 0 }} onClick={() => openDoc(r)}>
                    {v}
                  </Button>
                ),
              },
              {
                title: 'Loại',
                dataIndex: 'docType',
                width: 65,
                render: (t) => <Tag color={t === 'XK' ? 'volcano' : 'green'}>{t}</Tag>,
              },
              { title: 'Ô / Lô', width: 135, render: (_, r) => `${r.binCode}${r.lotNo ? ` / ${r.lotNo}` : ''}` },
              {
                title: 'Diễn giải',
                render: (_, r) => r.note || DOC_CONFIG[r.docType]?.reasons?.[r.reason] || r.reason,
              },
              {
                title: 'Đơn giá',
                dataIndex: 'unitCost',
                width: 100,
                align: 'right',
                render: (v) => fmtMoney(v),
              },
              {
                title: 'SL nhập',
                dataIndex: 'qtyIn',
                width: 85,
                align: 'right',
                render: (v) => (v > 0 ? <span style={{ color: '#3f8600' }}>{fmtQty(v)}</span> : ''),
              },
              {
                title: 'GT nhập',
                dataIndex: 'valueIn',
                width: 110,
                align: 'right',
                render: (v) => (v > 0 ? <span style={{ color: '#3f8600' }}>{fmtMoney(v)}</span> : ''),
              },
              {
                title: 'SL xuất',
                dataIndex: 'qtyOut',
                width: 85,
                align: 'right',
                render: (v) => (v > 0 ? <span style={{ color: '#cf1322' }}>{fmtQty(v)}</span> : ''),
              },
              {
                title: 'GT xuất',
                dataIndex: 'valueOut',
                width: 110,
                align: 'right',
                render: (v) => (v > 0 ? <span style={{ color: '#cf1322' }}>{fmtMoney(v)}</span> : ''),
              },
              {
                title: 'SL tồn',
                dataIndex: 'balanceQty',
                width: 85,
                align: 'right',
                render: (v) => <b>{fmtQty(v)}</b>,
              },
              {
                title: 'GT tồn',
                dataIndex: 'balanceValue',
                width: 115,
                align: 'right',
                render: (v) => <b>{fmtMoney(v)}</b>,
              },
            ]}
          />
        </>
      )}
    </Card>
  );
}
