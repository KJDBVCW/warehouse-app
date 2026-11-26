import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Card,
  Checkbox,
  DatePicker,
  Descriptions,
  Drawer,
  Empty,
  Input,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Typography,
} from 'antd';
import {
  CheckCircleOutlined,
  ExclamationCircleOutlined,
  FileExcelOutlined,
  FilePdfOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { catalogApi } from '../../api/catalog.js';
import { reportApi } from '../../api/inventory.js';
import { fmtQty } from '../../components/catalog.jsx';
import { useCan } from '../../auth/usePermission.js';
import { useReferenceModal } from '../../components/ReferenceModalHost.jsx';

const fmtDate = (iso) => (iso ? dayjs(iso).format('DD/MM/YYYY') : '—');

function parseIdsParam(raw) {
  if (!raw) return [];
  return String(raw)
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0);
}

function renderUnitTags(list, color = 'blue') {
  if (!list?.length) return <Typography.Text type="secondary">0</Typography.Text>;
  return (
    <Space wrap size={6}>
      {list.map((u) => (
        <Tag key={u.unitCode} color={color} style={{ margin: 0 }}>
          <b>{fmtQty(u.qty)}</b> {u.unitCode}
        </Tag>
      ))}
    </Space>
  );
}

/**
 * GĐ6D Phần 3: Báo cáo "Tồn theo vị trí".
 * - Tính thẳng từ sổ kho (chỉ phiếu đã ghi sổ, theo ngày chốt).
 * - Nhóm theo Kho → Khu và nhóm riêng "Chưa xếp vào ô lưu trữ".
 * - Cộng dồn chỉ trong cùng ĐVT; dòng đối chiếu cuối mỗi kho so với NXT cùng ngày (lệch → tô đỏ, khóa xuất).
 * - Hàng đi đường (đang chuyển kho) hiện thành bảng riêng.
 * - Bấm dòng để xem danh sách phiếu tạo nên tồn của ô đó (Xem nguồn).
 */
export default function StockByLocationTab() {
  const { message } = App.useApp();
  const { can } = useCan();
  const { openReference } = useReferenceModal();
  const [searchParams] = useSearchParams();

  // Đọc bộ lọc ban đầu từ URL (lối tắt từ Sơ đồ kho: kho / khu / kệ / ô)
  const initialFromUrl = useMemo(() => {
    const whIds = parseIdsParam(searchParams.get('warehouseIds'));
    const zoneId = Number(searchParams.get('zoneId')) || undefined;
    const rackId = Number(searchParams.get('rackId')) || undefined;
    const binId = Number(searchParams.get('binId')) || undefined;
    const groupId = Number(searchParams.get('groupId')) || undefined;
    const itemId = Number(searchParams.get('itemId')) || undefined;
    const lotQ = searchParams.get('lotQ') || '';
    const asOfDate = searchParams.get('asOfDate') || dayjs().format('YYYY-MM-DD');
    const wrongPogOnly = searchParams.get('wrongPogOnly') === 'true';
    const expiringOrExpiredOnly = searchParams.get('expiringOrExpiredOnly') === 'true';
    return { whIds, zoneId, rackId, binId, groupId, itemId, lotQ, asOfDate, wrongPogOnly, expiringOrExpiredOnly };
  }, [searchParams]);

  const [warehouseIds, setWarehouseIds] = useState(initialFromUrl.whIds);
  const [zoneId, setZoneId] = useState(initialFromUrl.zoneId);
  const [rackId, setRackId] = useState(initialFromUrl.rackId);
  const [binId, setBinId] = useState(initialFromUrl.binId);
  const [groupId, setGroupId] = useState(initialFromUrl.groupId);
  const [itemId, setItemId] = useState(initialFromUrl.itemId);
  const [lotQ, setLotQ] = useState(initialFromUrl.lotQ);
  const [asOfDate, setAsOfDate] = useState(dayjs(initialFromUrl.asOfDate));
  const [wrongPogOnly, setWrongPogOnly] = useState(initialFromUrl.wrongPogOnly);
  const [expiringOrExpiredOnly, setExpiringOrExpiredOnly] = useState(initialFromUrl.expiringOrExpiredOnly);
  const [exporting, setExporting] = useState(false);

  const buildParams = (src) => ({
    warehouseIds: src.whIds?.length ? src.whIds.join(',') : undefined,
    zoneId: src.zoneId || undefined,
    rackId: src.rackId || undefined,
    binId: src.binId || undefined,
    groupId: src.groupId || undefined,
    itemId: src.itemId || undefined,
    lotQ: src.lotQ?.trim() ? src.lotQ.trim() : undefined,
    asOfDate: src.asOfDate || dayjs().format('YYYY-MM-DD'),
    wrongPogOnly: src.wrongPogOnly ? 'true' : undefined,
    expiringOrExpiredOnly: src.expiringOrExpiredOnly ? 'true' : undefined,
  });

  const [submitted, setSubmitted] = useState(() => buildParams(initialFromUrl));
  const [sourceTarget, setSourceTarget] = useState(null);

  // Đồng bộ khi người dùng bấm lối tắt mới từ Sơ đồ kho
  useEffect(() => {
    setWarehouseIds(initialFromUrl.whIds);
    setZoneId(initialFromUrl.zoneId);
    setRackId(initialFromUrl.rackId);
    setBinId(initialFromUrl.binId);
    setGroupId(initialFromUrl.groupId);
    setItemId(initialFromUrl.itemId);
    setLotQ(initialFromUrl.lotQ);
    setAsOfDate(dayjs(initialFromUrl.asOfDate));
    setWrongPogOnly(initialFromUrl.wrongPogOnly);
    setExpiringOrExpiredOnly(initialFromUrl.expiringOrExpiredOnly);
    setSubmitted(buildParams(initialFromUrl));
  }, [initialFromUrl]);

  const singleWhId = warehouseIds.length === 1 ? warehouseIds[0] : undefined;

  const warehousesQ = useQuery({
    queryKey: ['warehouses-mine'],
    queryFn: () => catalogApi.warehouses({ mine: true }),
  });
  const treeQ = useQuery({
    queryKey: ['wh-tree-report', singleWhId],
    queryFn: () => catalogApi.warehouseTree(singleWhId),
    enabled: !!singleWhId,
  });
  const racksQ = useQuery({
    queryKey: ['racks-report', singleWhId, zoneId],
    queryFn: () => catalogApi.racks({ warehouseId: singleWhId, zoneId }),
    enabled: !!singleWhId,
  });
  const binsQ = useQuery({
    queryKey: ['bins-report', singleWhId, zoneId, rackId],
    queryFn: () => catalogApi.bins({ warehouseId: singleWhId, zoneId, rackId }),
    enabled: !!singleWhId,
  });
  const groupsQ = useQuery({
    queryKey: ['item-groups-all'],
    queryFn: catalogApi.groups,
  });
  const itemsQ = useQuery({
    queryKey: ['items-select-all'],
    queryFn: () => catalogApi.items({ pageSize: 500 }).then((r) => r.data),
  });

  const reportQ = useQuery({
    queryKey: ['report-stock-by-location', submitted],
    queryFn: () => reportApi.stockByLocation(submitted),
    enabled: !!submitted,
  });

  const sourcesQ = useQuery({
    queryKey: ['report-location-sources', sourceTarget],
    queryFn: () =>
      reportApi.stockByLocationSources({
        warehouseId: sourceTarget.warehouseId,
        binId: sourceTarget.binId,
        itemId: sourceTarget.itemId,
        lotId: sourceTarget.lotId || undefined,
        asOfDate: submitted?.asOfDate,
      }),
    enabled: !!sourceTarget,
  });

  const onRun = () => {
    setSubmitted(
      buildParams({
        whIds: warehouseIds,
        zoneId,
        rackId,
        binId,
        groupId,
        itemId,
        lotQ,
        asOfDate: asOfDate ? asOfDate.format('YYYY-MM-DD') : dayjs().format('YYYY-MM-DD'),
        wrongPogOnly,
        expiringOrExpiredOnly,
      }),
    );
  };

  const onExport = async (format) => {
    if (!submitted) return;
    setExporting(true);
    try {
      await reportApi.stockByLocationExport(submitted, format);
    } catch (err) {
      message.error(err.message);
    } finally {
      setExporting(false);
    }
  };

  const data = reportQ.data;
  const zoneOptions = useMemo(
    () => (treeQ.data?.zones ?? []).map((z) => ({ value: z.id, label: `${z.code} – ${z.name}` })),
    [treeQ.data],
  );
  const rackOptions = useMemo(
    () => (racksQ.data ?? []).map((r) => ({ value: r.id, label: `${r.code} (Khu ${r.zoneCode})` })),
    [racksQ.data],
  );
  const binOptions = useMemo(
    () => (binsQ.data ?? []).map((b) => ({ value: b.id, label: `${b.code} (Khu ${b.zoneCode})` })),
    [binsQ.data],
  );
  const itemOptions = useMemo(
    () => (itemsQ.data ?? []).map((i) => ({ value: i.id, label: `${i.code} – ${i.name}` })),
    [itemsQ.data],
  );

  // 13 cột theo yêu cầu GĐ6D Phần 3.4
  const detailColumns = [
    { title: 'Kho', dataIndex: 'warehouseCode', width: 80 },
    {
      title: 'Khu',
      key: 'zone',
      width: 150,
      render: (_, r) =>
        r.isUnassignedStorage ? (
          <Tag color="orange">Chưa xếp vào ô lưu trữ</Tag>
        ) : (
          `${r.zoneCode} – ${r.zoneName}`
        ),
    },
    {
      title: 'Kệ',
      dataIndex: 'rackCode',
      width: 85,
      render: (v, r) => v || (r.isUnassignedStorage ? '—' : 'Ô sàn'),
    },
    { title: 'Ô', dataIndex: 'binCode', width: 120, render: (v) => <strong>{v}</strong> },
    { title: 'Mã hàng', dataIndex: 'itemCode', width: 115 },
    { title: 'Tên hàng', dataIndex: 'itemName', width: 200 },
    { title: 'ĐVT', dataIndex: 'baseUnitCode', width: 65, align: 'center' },
    { title: 'Lô', dataIndex: 'lotNo', width: 105, render: (v) => v || '—' },
    {
      title: 'Hạn dùng',
      dataIndex: 'expDate',
      width: 115,
      align: 'center',
      render: (v, r) =>
        v ? (
          <Space size={4} wrap>
            <span>{fmtDate(v)}</span>
            {r.isExpired && <Tag color="red" style={{ margin: 0 }}>Hết hạn</Tag>}
            {!r.isExpired && r.isExpiringSoon && <Tag color="orange" style={{ margin: 0 }}>Sắp HH</Tag>}
          </Space>
        ) : (
          '—'
        ),
    },
    { title: 'Số lượng', dataIndex: 'qty', width: 95, align: 'right', render: (v) => <b>{fmtQty(v)}</b> },
    { title: 'Số kiện (chẵn + lẻ)', dataIndex: 'packDisplay', width: 150 },
    {
      title: 'Đúng POG',
      dataIndex: 'pogLabel',
      width: 90,
      align: 'center',
      render: (v, r) =>
        !r.isPogApplicable ? (
          <Typography.Text type="secondary">—</Typography.Text>
        ) : r.isPogValid ? (
          <Tag color="green">Có</Tag>
        ) : (
          <Tag color="red">Không</Tag>
        ),
    },
    {
      title: 'Ngày nhập gần nhất',
      dataIndex: 'lastInDate',
      width: 115,
      align: 'center',
      render: fmtDate,
    },
  ];

  const exportBlocked = !!data?.hasReconciliationError;

  return (
    <Card
      title="Báo cáo Tồn kho theo vị trí (tính thẳng từ sổ kho)"
      extra={
        data && (
          <Space>
            {can('REPORT', 'export') && (
              <Button
                icon={<FileExcelOutlined />}
                loading={exporting}
                disabled={exportBlocked}
                onClick={() => onExport('xlsx')}
              >
                Xuất Excel
              </Button>
            )}
            {(can('REPORT', 'print') || can('REPORT', 'export')) && (
              <Button
                icon={<FilePdfOutlined />}
                loading={exporting}
                disabled={exportBlocked}
                onClick={() => onExport('pdf')}
              >
                Xuất PDF / In (A4 ngang)
              </Button>
            )}
          </Space>
        )
      }
    >
      {/* Bộ lọc đầy đủ theo Phần 3.3 */}
      <Space wrap style={{ marginBottom: 14 }} size={[8, 8]}>
        <Select
          mode="multiple"
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder="Chọn kho (nhiều kho)"
          style={{ minWidth: 220, maxWidth: 340 }}
          value={warehouseIds}
          onChange={(vals) => {
            setWarehouseIds(vals);
            setZoneId(undefined);
            setRackId(undefined);
            setBinId(undefined);
          }}
          options={(warehousesQ.data ?? []).map((w) => ({ value: w.id, label: `${w.code} – ${w.name}` }))}
        />
        <Select
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder={singleWhId ? 'Khu' : 'Khu (chọn 1 kho)'}
          style={{ width: 155 }}
          disabled={!singleWhId}
          value={zoneId}
          onChange={(v) => {
            setZoneId(v);
            setRackId(undefined);
            setBinId(undefined);
          }}
          options={zoneOptions}
        />
        <Select
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder={singleWhId ? 'Kệ' : 'Kệ (chọn 1 kho)'}
          style={{ width: 145 }}
          disabled={!singleWhId}
          value={rackId}
          onChange={(v) => {
            setRackId(v);
            setBinId(undefined);
          }}
          options={rackOptions}
        />
        <Select
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder={singleWhId ? 'Ô' : 'Ô (chọn 1 kho)'}
          style={{ width: 155 }}
          disabled={!singleWhId}
          value={binId}
          onChange={setBinId}
          options={binOptions}
        />
        <Select
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder="Nhóm hàng"
          style={{ width: 170 }}
          value={groupId}
          onChange={setGroupId}
          options={(groupsQ.data ?? []).map((g) => ({ value: g.id, label: `${g.code} – ${g.name}` }))}
        />
        <Select
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder="Mặt hàng"
          style={{ width: 210 }}
          value={itemId}
          onChange={setItemId}
          options={itemOptions}
        />
        <Input
          allowClear
          placeholder="Số lô"
          style={{ width: 135 }}
          value={lotQ}
          onChange={(e) => setLotQ(e.target.value)}
          onPressEnter={onRun}
        />
        <DatePicker
          format="DD/MM/YYYY"
          allowClear={false}
          placeholder="Ngày chốt"
          value={asOfDate}
          onChange={setAsOfDate}
        />
        <Checkbox checked={wrongPogOnly} onChange={(e) => setWrongPogOnly(e.target.checked)}>
          Chỉ hàng sai POG
        </Checkbox>
        <Checkbox checked={expiringOrExpiredOnly} onChange={(e) => setExpiringOrExpiredOnly(e.target.checked)}>
          Chỉ lô sắp hết hạn / đã hết hạn
        </Checkbox>
        <Button type="primary" icon={<SearchOutlined />} loading={reportQ.isFetching} onClick={onRun}>
          Xem báo cáo
        </Button>
      </Space>

      {reportQ.isError && <Alert type="error" showIcon style={{ marginBottom: 12 }} message={reportQ.error.message} />}

      {exportBlocked && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 12 }}
          message="Phát hiện chênh lệch đối chiếu với báo cáo Nhập – Xuất – Tồn cùng ngày!"
          description="Tổng tồn các ô không khớp tồn kho theo báo cáo Nhập – Xuất – Tồn. Chức năng xuất Excel / PDF đã bị khóa cho đến khi dữ liệu được kiểm tra và xử lý."
        />
      )}

      {data && (
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 12 }}>
          Ngày chốt: <strong>{fmtDate(data.asOfDate)}</strong> · {data.filterSummary} · Bấm vào một dòng bất kỳ để xem danh sách chứng từ đã ghi sổ tạo nên số tồn của ô đó.
        </Typography.Paragraph>
      )}

      {reportQ.isLoading ? (
        <div style={{ textAlign: 'center', padding: 48 }}>
          <Spin />
        </div>
      ) : !data?.warehouses?.length ? (
        <Empty description="Không có tồn kho tại vị trí nào khớp bộ lọc." />
      ) : (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          {data.warehouses.map((wh) => (
            <Card
              key={wh.warehouseId}
              size="small"
              type="inner"
              title={
                <Space wrap>
                  <strong>
                    Kho {wh.warehouseCode} – {wh.warehouseName}
                  </strong>
                  <Tag>{wh.rowCount} dòng</Tag>
                  <span>Cộng kho:</span>
                  {renderUnitTags(wh.subtotalsByUnit, 'geekblue')}
                </Space>
              }
            >
              {wh.groups.length === 0 ? (
                <Typography.Text type="secondary">Không có dòng tồn khớp bộ lọc trong kho này.</Typography.Text>
              ) : (
                <Space direction="vertical" size={12} style={{ width: '100%' }}>
                  {wh.groups.map((grp) => (
                    <div key={grp.groupKey}>
                      <div
                        style={{
                          padding: '6px 10px',
                          background: grp.isUnassignedStorage ? '#fff7e6' : '#f5f5f5',
                          border: `1px solid ${grp.isUnassignedStorage ? '#ffd591' : '#e8e8e8'}`,
                          borderBottom: 'none',
                          borderRadius: '6px 6px 0 0',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          flexWrap: 'wrap',
                          gap: 8,
                        }}
                      >
                        <Typography.Text strong style={{ color: grp.isUnassignedStorage ? '#ad4e00' : '#262626' }}>
                          {grp.label} ({grp.rows.length} dòng)
                        </Typography.Text>
                        <Space size={6}>
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            Cộng khu:
                          </Typography.Text>
                          {renderUnitTags(grp.subtotalsByUnit, grp.isUnassignedStorage ? 'orange' : 'blue')}
                        </Space>
                      </div>
                      <Table
                        size="small"
                        bordered
                        pagination={grp.rows.length > 50 ? { pageSize: 50 } : false}
                        scroll={{ x: 1380 }}
                        rowKey={(r) => `${r.binId}-${r.itemId}-${r.lotId ?? 0}`}
                        dataSource={grp.rows}
                        columns={detailColumns}
                        onRow={(record) => ({
                          style: { cursor: 'pointer' },
                          onClick: () => setSourceTarget(record),
                        })}
                      />
                    </div>
                  ))}
                </Space>
              )}

              {/* Dòng đối chiếu cuối mỗi kho so với Nhập – Xuất – Tồn cùng ngày */}
              <div
                style={{
                  marginTop: 12,
                  padding: '8px 12px',
                  borderRadius: 6,
                  background: wh.reconciliation.isMatched ? '#f6ffed' : '#fff1f0',
                  border: `1px solid ${wh.reconciliation.isMatched ? '#b7eb8f' : '#ffa39e'}`,
                }}
              >
                <Space direction="vertical" size={4} style={{ width: '100%' }}>
                  <Space wrap>
                    {wh.reconciliation.isMatched ? (
                      <Tag color="success" icon={<CheckCircleOutlined />}>
                        Đối chiếu kho {wh.warehouseCode}: KHỚP NXT
                      </Tag>
                    ) : (
                      <Tag color="error" icon={<ExclamationCircleOutlined />}>
                        Đối chiếu kho {wh.warehouseCode}: LỆCH NXT
                      </Tag>
                    )}
                    <Typography.Text type={wh.reconciliation.isMatched ? 'secondary' : 'danger'} strong={!wh.reconciliation.isMatched}>
                      {wh.reconciliation.note}
                    </Typography.Text>
                  </Space>
                  <Space wrap size={10}>
                    {wh.reconciliation.byUnit.map((u) => (
                      <Typography.Text
                        key={u.unitCode}
                        style={{ fontSize: 12, color: u.isMatched ? '#237804' : '#cf1322', fontWeight: u.isMatched ? 500 : 700 }}
                      >
                        [{u.unitCode}] Tổng các ô: <b>{fmtQty(u.byLocationQty)}</b> · Tồn NXT: <b>{fmtQty(u.byNxtQty)}</b> · Chênh:{' '}
                        <b>{u.diffQty > 0 ? `+${fmtQty(u.diffQty)}` : fmtQty(u.diffQty)}</b>
                      </Typography.Text>
                    ))}
                  </Space>
                  {wh.reconciliation.itemMismatches?.length > 0 && (
                    <div style={{ fontSize: 12, color: '#cf1322' }}>
                      Chi tiết mặt hàng lệch:{' '}
                      {wh.reconciliation.itemMismatches
                        .map((m) => `${m.itemCode} (ô: ${fmtQty(m.byLocationQty)}, NXT: ${fmtQty(m.byNxtQty)}, chênh: ${fmtQty(m.diffQty)} ${m.unitCode})`)
                        .join('; ')}
                    </div>
                  )}
                </Space>
              </div>
            </Card>
          ))}

          {/* Tổng cộng toàn báo cáo theo từng ĐVT */}
          <Card size="small" style={{ background: '#e6f4ff', borderColor: '#91caff' }}>
            <Space wrap>
              <Typography.Text strong>TỔNG CỘNG ({data.totalRows} dòng, cộng riêng từng ĐVT):</Typography.Text>
              {renderUnitTags(data.grandTotalsByUnit, 'blue')}
            </Space>
          </Card>

          {/* Bảng riêng: Hàng đi đường (đang chuyển kho) */}
          {data.inTransit?.rows?.length > 0 && (
            <Card
              size="small"
              type="inner"
              style={{ borderColor: '#ffd591' }}
              title={
                <Space wrap>
                  <Tag color="orange">Hàng đi đường</Tag>
                  <strong>Hàng đang chuyển kho (không thuộc ô nào)</strong>
                  {renderUnitTags(data.inTransit.totalsByUnit, 'orange')}
                </Space>
              }
            >
              <Table
                size="small"
                bordered
                pagination={false}
                scroll={{ x: 1100 }}
                rowKey={(r) => `${r.transferDocId}-${r.itemId}-${r.lotId ?? 0}`}
                dataSource={data.inTransit.rows}
                columns={[
                  {
                    title: 'Số phiếu CK',
                    dataIndex: 'transferDocNo',
                    width: 140,
                    render: (v, r) =>
                      r.canOpen ? (
                        <Button
                          type="link"
                          size="small"
                          style={{ padding: 0 }}
                          onClick={() => openReference({ type: 'CK', id: r.transferDocId, canOpen: true })}
                        >
                          {v}
                        </Button>
                      ) : (
                        v
                      ),
                  },
                  { title: 'Ngày xuất đi', dataIndex: 'shipDate', width: 105, align: 'center', render: fmtDate },
                  { title: 'Từ kho', key: 'from', width: 160, render: (_, r) => `${r.fromWarehouseCode} – ${r.fromWarehouseName}` },
                  { title: 'Sang kho', key: 'to', width: 160, render: (_, r) => `${r.toWarehouseCode} – ${r.toWarehouseName}` },
                  { title: 'Mã hàng', dataIndex: 'itemCode', width: 115 },
                  { title: 'Tên hàng', dataIndex: 'itemName', width: 180 },
                  { title: 'ĐVT', dataIndex: 'baseUnitCode', width: 65, align: 'center' },
                  { title: 'Lô', dataIndex: 'lotNo', width: 100, render: (v) => v || '—' },
                  { title: 'Hạn dùng', dataIndex: 'expDate', width: 95, align: 'center', render: fmtDate },
                  { title: 'Số lượng', dataIndex: 'qty', width: 95, align: 'right', render: (v) => <b>{fmtQty(v)}</b> },
                  { title: 'Số kiện (chẵn + lẻ)', dataIndex: 'packDisplay', width: 140 },
                ]}
              />
            </Card>
          )}
        </Space>
      )}

      {/* Drawer Xem nguồn chứng từ đã ghi sổ tạo nên số tồn của ô */}
      <Drawer
        open={!!sourceTarget}
        width={760}
        title={
          sourceTarget
            ? `Nguồn chứng từ tạo tồn – Ô ${sourceTarget.binCode} · ${sourceTarget.itemCode}`
            : 'Nguồn chứng từ'
        }
        onClose={() => setSourceTarget(null)}
        destroyOnClose
      >
        {sourcesQ.isLoading ? (
          <div style={{ textAlign: 'center', padding: 36 }}>
            <Spin />
          </div>
        ) : sourcesQ.isError ? (
          <Alert type="error" showIcon message={sourcesQ.error.message} />
        ) : sourcesQ.data ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Descriptions size="small" bordered column={2}>
              <Descriptions.Item label="Kho / Ô">
                {sourcesQ.data.warehouse.code} – Ô <b>{sourcesQ.data.bin.code}</b> (Khu {sourcesQ.data.bin.zoneCode})
              </Descriptions.Item>
              <Descriptions.Item label="Ngày chốt">{fmtDate(sourcesQ.data.asOfDate)}</Descriptions.Item>
              <Descriptions.Item label="Mặt hàng">
                {sourcesQ.data.item.code} – {sourcesQ.data.item.name}
              </Descriptions.Item>
              <Descriptions.Item label="Lô / Tồn chốt">
                {sourcesQ.data.lot ? `Lô ${sourcesQ.data.lot.lotNo} · ` : ''}
                <b>
                  {fmtQty(sourcesQ.data.closingQty)} {sourcesQ.data.item.baseUnitCode}
                </b>
              </Descriptions.Item>
            </Descriptions>

            <Table
              size="small"
              bordered
              rowKey="ledgerId"
              pagination={false}
              dataSource={sourcesQ.data.rows}
              columns={[
                {
                  title: 'Số phiếu',
                  dataIndex: 'docNo',
                  width: 150,
                  render: (v, r) =>
                    r.canOpen ? (
                      <Button
                        type="link"
                        size="small"
                        style={{ padding: 0 }}
                        onClick={() => openReference({ type: r.docType, id: r.documentId, canOpen: true })}
                      >
                        {v}
                      </Button>
                    ) : (
                      <Typography.Text type="secondary" title="Bạn không có quyền xem chứng từ này">
                        {v}
                      </Typography.Text>
                    ),
                },
                { title: 'Loại', dataIndex: 'docTypeLabel', width: 130 },
                { title: 'Ngày ghi sổ', dataIndex: 'postingDate', width: 105, align: 'center', render: fmtDate },
                {
                  title: 'Nhập / Xuất',
                  dataIndex: 'direction',
                  width: 90,
                  align: 'center',
                  render: (d) => <Tag color={d === 'in' ? 'green' : 'volcano'}>{d === 'in' ? 'Nhập' : 'Xuất'}</Tag>,
                },
                {
                  title: 'Số lượng',
                  key: 'q',
                  width: 110,
                  align: 'right',
                  render: (_, r) => (
                    <Typography.Text style={{ color: r.direction === 'in' ? '#389e0d' : '#cf1322', fontWeight: 600 }}>
                      {r.direction === 'in' ? `+${fmtQty(r.qtyIn)}` : `-${fmtQty(r.qtyOut)}`} {r.unitCode}
                    </Typography.Text>
                  ),
                },
                {
                  title: 'Tồn lũy kế',
                  dataIndex: 'runningQty',
                  width: 105,
                  align: 'right',
                  render: (v, r) => `${fmtQty(v)} ${r.unitCode}`,
                },
              ]}
            />
          </Space>
        ) : null}
      </Drawer>
    </Card>
  );
}
