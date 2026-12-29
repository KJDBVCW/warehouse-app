import CatalogItemSelect from '../../components/CatalogItemSelect.jsx';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Card,
  Checkbox,
  DatePicker,
  Dropdown,
  Select,
  Space,
  Table,
  Tag,
} from 'antd';
import { FileExcelOutlined, FilePdfOutlined, PrinterOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { catalogApi } from '../../api/catalog.js';
import { DOC_CONFIG, fmtMoney, inventoryApi, reportApi } from '../../api/inventory.js';
import { fmtQty } from '../../components/catalog.jsx';
import { useCan } from '../../auth/usePermission.js';
import StockCardTab from '../general/StockCardTab.jsx';
import StockByLocationTab from './StockByLocationTab.jsx';
import StockAgingTab from './StockAgingTab.jsx';
import ScrollableModuleTabs from '../../components/ScrollableModuleTabs.jsx';
import {
  EquipmentReport, ProductionMaterialsReport, RegisterReportDirectory, TradeDetailPage,
} from '../registers/RegisterPages.jsx';
import { toolReports } from '../registers/ToolCostPanels.jsx';
import { canViewTradeReport, reportPath } from './reportLinks.js';

const registerGroups = [
  { key: 'tools', label: 'Công cụ dụng cụ', permission: 'TOOL_REGISTER', reports: toolReports, Component: EquipmentReport },
];

/** MH30 – Phân hệ Báo cáo: Nhập – Xuất – Tồn, Tồn theo vị trí, Tuổi tồn & Chậm luân chuyển, Thẻ kho S12-DN, In phiếu 01-VT / 02-VT. */
export default function ReportsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { can } = useCan();
  const items = [
    { key: 'nxt', label: 'Báo cáo Nhập – Xuất – Tồn', children: <InventorySummaryTab /> },
    { key: 'by-location', label: 'Tồn theo vị trí', children: <StockByLocationTab /> },
    { key: 'aging', label: 'Tuổi tồn & Chậm luân chuyển', children: <StockAgingTab /> },
    { key: 's12', label: 'Thẻ kho (S12-DN)', children: <StockCardTab /> },
    { key: 'vouchers', label: 'In phiếu 01-VT / 02-VT', children: <VoucherPrintTab /> },
  ].filter((item) => can('REPORT') || (item.key === 's12' && can('STOCK_CARD')));
  for (const { key, label, permission, reports, Component } of registerGroups) {
    if (!can(permission)) continue;
    const selected = reports.find(([id]) => id === searchParams.get('report'));
    items.push({ key, label, children: selected ? <>
      <Link to={reportPath(key)} style={{ display: 'inline-block', marginBottom: 12 }}>← Báo cáo {label.toLowerCase()}</Link>
      <Component key={selected[0]} kind={key} report={selected[0]} title={selected[1]} />
    </> : <RegisterReportDirectory group={key} reports={reports} /> });
  }
  if (canViewTradeReport(can, 'PURCHASE_ORDER')) items.push({ key: 'purchasing', label: 'Mua hàng', children: <TradeDetailPage direction="purchase" /> });
  if (canViewTradeReport(can, 'SALES_ORDER')) items.push({ key: 'sales', label: 'Bán hàng', children: <TradeDetailPage direction="sales" /> });
  if (can('PRODUCTION_COST')) items.push({ key: 'production-cost', label: 'Chi phí NVL theo lệnh SX', children: <ProductionMaterialsReport /> });
  const activeTab = items.find((item) => item.key === searchParams.get('tab'))?.key ?? items[0]?.key;

  return (
    <ScrollableModuleTabs
      activeKey={activeTab}
      onChange={(k) => setSearchParams({ tab: k })}
      items={items}
    />
  );
}

function InventorySummaryTab() {
  const { message } = App.useApp();
  const { can } = useCan();

  const [range, setRange] = useState([dayjs().startOf('month'), dayjs().endOf('month')]);
  const [warehouseId, setWarehouseId] = useState();
  const [groupId, setGroupId] = useState();
  const [itemId, setItemId] = useState();
  const [groupByWarehouse, setGroupByWarehouse] = useState(false);
  const [submitted, setSubmitted] = useState({
    from: dayjs().startOf('month').format('YYYY-MM-DD'),
    to: dayjs().endOf('month').format('YYYY-MM-DD'),
  });
  const [exporting, setExporting] = useState(false);

  const warehousesQ = useQuery({
    queryKey: ['warehouses-mine'],
    queryFn: () => catalogApi.warehouses({ mine: true }),
  });
  const groupsQ = useQuery({
    queryKey: ['item-groups-all'],
    queryFn: catalogApi.groups,
  });

  const summaryQ = useQuery({
    queryKey: ['report-nxt', submitted],
    queryFn: () => reportApi.inventorySummary(submitted),
    enabled: !!submitted,
  });

  const onRun = () => {
    if (!range?.[0] || !range?.[1]) return;
    setSubmitted({
      from: range[0].format('YYYY-MM-DD'),
      to: range[1].format('YYYY-MM-DD'),
      warehouseId: warehouseId || undefined,
      groupId: groupId || undefined,
      itemId: itemId || undefined,
      groupByWarehouse: groupByWarehouse ? 'true' : undefined,
    });
  };

  const onExport = async (format) => {
    if (!submitted) return;
    setExporting(true);
    try {
      await reportApi.inventorySummaryExport(submitted, format);
    } catch (err) {
      message.error(err.message);
    } finally {
      setExporting(false);
    }
  };

  const data = summaryQ.data;

  const columns = [
    ...(data?.groupByWarehouse ? [{ title: 'Kho', dataIndex: 'warehouseCode', width: 95 }] : []),
    { title: 'Mã hàng', dataIndex: 'itemCode', width: 115 },
    { title: 'Tên vật tư hàng hóa', dataIndex: 'itemName', width: 210 },
    { title: 'ĐVT', dataIndex: 'baseUnitCode', width: 65, align: 'center' },
    {
      title: 'Tồn đầu kỳ',
      children: [
        { title: 'SL', dataIndex: 'openingQty', width: 85, align: 'right', render: fmtQty },
        { title: 'Giá trị', dataIndex: 'openingValue', width: 115, align: 'right', render: fmtMoney },
      ],
    },
    {
      title: 'Nhập trong kỳ',
      children: [
        { title: 'SL', dataIndex: 'inQty', width: 85, align: 'right', render: fmtQty },
        { title: 'Giá trị', dataIndex: 'inValue', width: 115, align: 'right', render: fmtMoney },
      ],
    },
    {
      title: 'Xuất trong kỳ',
      children: [
        { title: 'SL', dataIndex: 'outQty', width: 85, align: 'right', render: fmtQty },
        { title: 'Giá trị', dataIndex: 'outValue', width: 115, align: 'right', render: fmtMoney },
      ],
    },
    {
      title: 'Tồn cuối kỳ',
      children: [
        { title: 'SL', dataIndex: 'closingQty', width: 85, align: 'right', render: (v) => <b>{fmtQty(v)}</b> },
        { title: 'Giá trị', dataIndex: 'closingValue', width: 120, align: 'right', render: (v) => <b>{fmtMoney(v)}</b> },
      ],
    },
  ];

  const t = data?.totals;
  const leadCols = data?.groupByWarehouse ? 4 : 3;

  return (
    <Card
      title="Báo cáo tổng hợp Nhập – Xuất – Tồn kho"
      extra={
        data && (
          <Space>
            {can('REPORT', 'export') && (
              <Button icon={<FileExcelOutlined />} loading={exporting} onClick={() => onExport('xlsx')}>
                Xuất Excel
              </Button>
            )}
            {(can('REPORT', 'print') || can('REPORT', 'export')) && (
              <Button icon={<FilePdfOutlined />} loading={exporting} onClick={() => onExport('pdf')}>
                Xuất PDF / In
              </Button>
            )}
          </Space>
        )
      }
    >
      <Space wrap style={{ marginBottom: 14 }}>
        <DatePicker
          picker="month"
          format="MM/YYYY"
          placeholder="Chọn nhanh tháng"
          onChange={(m) => m && setRange([m.startOf('month'), m.endOf('month')])}
        />
        <DatePicker.RangePicker placeholder={["Từ ngày (dd/mm/yyyy)","Đến ngày (dd/mm/yyyy)"]} format="DD/MM/YYYY" allowClear={false} value={range} onChange={setRange} />
        <Select
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder="Tất cả kho"
          style={{ width: 190 }}
          value={warehouseId}
          onChange={setWarehouseId}
          options={(warehousesQ.data ?? []).map((w) => ({ value: w.id, label: `${w.code} – ${w.name}` }))}
        />
        <Select
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder="Nhóm hàng"
          style={{ width: 180 }}
          value={groupId}
          onChange={setGroupId}
          options={(groupsQ.data ?? []).map((g) => ({ value: g.id, label: `${g.code} – ${g.name}` }))}
        />
        <CatalogItemSelect
          allowClear
          placeholder="Mặt hàng"
          style={{ width: 220 }}
          value={itemId}
          onChange={setItemId}
        />
        <Checkbox title="Chọn tách theo kho" checked={groupByWarehouse} onChange={(e) => setGroupByWarehouse(e.target.checked)}>
          Tách theo kho
        </Checkbox>
        <Button type="primary" icon={<SearchOutlined />} loading={summaryQ.isFetching} onClick={onRun}>
          Xem báo cáo
        </Button>
      </Space>

      {summaryQ.isError && <Alert type="error" showIcon style={{ marginBottom: 12 }} message={summaryQ.error.message} />}

      {data?.isProvisionalCost && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message={data.provisionalNote || 'Giá tạm – kỳ chưa tính giá'}
          description="Trong khoảng báo cáo có kỳ chưa tính giá xuất kho hoặc cần tính lại. Số liệu giá trị đang phản ánh giá tạm trên sổ kho."
        />
      )}

      <Table
        rowKey={(r) => `${r.warehouseId ?? 0}-${r.itemId}`}
        size="small"
        bordered
        loading={summaryQ.isLoading || summaryQ.isFetching}
        pagination={{ pageSize: 50 }}
        scroll={{ x: 1220 }}
        dataSource={data?.rows ?? []}
        columns={columns}
        summary={() =>
          t ? (
            <Table.Summary.Row>
              <Table.Summary.Cell index={0} colSpan={leadCols}>
                <b>Tổng cộng ({data.rows.length} dòng)</b>
              </Table.Summary.Cell>
              <Table.Summary.Cell index={1} align="right">
                <b>{fmtQty(t.openingQty)}</b>
              </Table.Summary.Cell>
              <Table.Summary.Cell index={2} align="right">
                <b>{fmtMoney(t.openingValue)}</b>
              </Table.Summary.Cell>
              <Table.Summary.Cell index={3} align="right">
                <b>{fmtQty(t.inQty)}</b>
              </Table.Summary.Cell>
              <Table.Summary.Cell index={4} align="right">
                <b>{fmtMoney(t.inValue)}</b>
              </Table.Summary.Cell>
              <Table.Summary.Cell index={5} align="right">
                <b>{fmtQty(t.outQty)}</b>
              </Table.Summary.Cell>
              <Table.Summary.Cell index={6} align="right">
                <b>{fmtMoney(t.outValue)}</b>
              </Table.Summary.Cell>
              <Table.Summary.Cell index={7} align="right">
                <b>{fmtQty(t.closingQty)}</b>
              </Table.Summary.Cell>
              <Table.Summary.Cell index={8} align="right">
                <b>{fmtMoney(t.closingValue)}</b>
              </Table.Summary.Cell>
            </Table.Summary.Row>
          ) : null
        }
      />
    </Card>
  );
}

function VoucherPrintTab() {
  const { message } = App.useApp();
  const { can } = useCan();
  const [docType, setDocType] = useState('NK');
  const [warehouseId, setWarehouseId] = useState();
  const [page, setPage] = useState(1);
  const [printingId, setPrintingId] = useState(null);

  const warehousesQ = useQuery({
    queryKey: ['warehouses-mine'],
    queryFn: () => catalogApi.warehouses({ mine: true }),
  });

  const listQ = useQuery({
    queryKey: ['posted-docs-print', docType, warehouseId, page],
    queryFn: () =>
      inventoryApi.list({
        type: docType,
        status: 'posted',
        warehouseId: warehouseId || undefined,
        page,
        pageSize: 20,
      }),
  });

  const onPrint = async (doc, form) => {
    setPrintingId(`${doc.id}-${form}`);
    try {
      await reportApi.printVoucher(doc.id, form, doc.docNo);
    } catch (err) {
      message.error(err.message);
    } finally {
      setPrintingId(null);
    }
  };

  const canPrint = can('REPORT', 'print') || can(DOC_CONFIG[docType]?.fn, 'print');
  const canExport = can('REPORT', 'export') || can(DOC_CONFIG[docType]?.fn, 'export');

  return (
    <Card title="Xuất mẫu chứng từ kho 01-VT / 02-VT (phiếu đã ghi sổ)">
      <Space wrap style={{ marginBottom: 14 }}>
        <Select placeholder="Chọn kho để in phiếu"
          style={{ width: 200 }}
          value={docType}
          onChange={(v) => {
            setDocType(v);
            setPage(1);
          }}
          options={[
            { value: 'NK', label: 'Phiếu nhập kho (01-VT)' },
            { value: 'XK', label: 'Phiếu xuất kho (02-VT)' },
            { value: 'CK', label: 'Phiếu chuyển kho (02-VT)' },
            { value: 'LR', label: 'Lắp ráp / tháo dỡ (01/02-VT)' },
            { value: 'DK', label: 'Số dư đầu kỳ (01-VT)' },
          ]}
        />
        <Select
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder="Lọc theo kho"
          style={{ width: 210 }}
          value={warehouseId}
          onChange={(v) => {
            setWarehouseId(v);
            setPage(1);
          }}
          options={(warehousesQ.data ?? []).map((w) => ({ value: w.id, label: `${w.code} – ${w.name}` }))}
        />
      </Space>

      <Table
        rowKey="id"
        size="small"
        loading={listQ.isLoading}
        dataSource={listQ.data?.data ?? []}
        pagination={{ current: page, pageSize: 20, total: listQ.data?.total ?? 0, onChange: setPage }}
        columns={[
          { title: 'Số chứng từ', dataIndex: 'docNo', width: 150 },
          { title: 'Ngày HT', dataIndex: 'postingDate', width: 105, render: (v) => dayjs(v).format('DD/MM/YYYY') },
          { title: 'Kho', width: 180, render: (_, r) => `${r.warehouseCode} – ${r.warehouseName}` },
          { title: 'Lý do', render: (_, r) => DOC_CONFIG[r.docType]?.reasons?.[r.reason] ?? r.reason },
          { title: 'Tổng tiền', dataIndex: 'totalAmount', width: 130, align: 'right', render: fmtMoney },
          {
            title: 'Xuất mẫu biểu',
            width: 265,
            render: (_, r) => (
              <Space wrap>
                {canPrint && ['NK', 'DK', 'LR'].includes(r.docType) && (
                  <Button
                    size="small"
                    icon={<PrinterOutlined />}
                    loading={printingId === `${r.id}-01-VT`}
                    onClick={() => onPrint(r, '01-VT')}
                  >
                    In 01-VT
                  </Button>
                )}
                {canPrint && ['XK', 'CK', 'LR'].includes(r.docType) && (
                  <Button
                    size="small"
                    icon={<PrinterOutlined />}
                    loading={printingId === `${r.id}-02-VT`}
                    onClick={() => onPrint(r, '02-VT')}
                  >
                    In 02-VT
                  </Button>
                )}
                {canExport && <Dropdown trigger={['click']} menu={{ items: [
                  ...(['NK', 'DK', 'LR'].includes(r.docType) ? [{ key: '01-VT', label: 'Phiếu nhập 01-VT' }] : []),
                  ...(['XK', 'CK', 'LR'].includes(r.docType) ? [{ key: '02-VT', label: 'Phiếu xuất 02-VT' }] : []),
                ], onClick: ({ key }) => reportApi.exportVoucher(r.id, key, r.docNo).catch((err) => message.error(err.message)) }}>
                  <Button size="small" icon={<FileExcelOutlined />}>Excel</Button>
                </Dropdown>}
              </Space>
            ),
          },
        ]}
      />
    </Card>
  );
}
