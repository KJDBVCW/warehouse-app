import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Badge,
  Breadcrumb,
  Button,
  Card,
  Checkbox,
  Col,
  Descriptions,
  Divider,
  Drawer,
  Empty,
  Form,
  InputNumber,
  Modal,
  Radio,
  Row,
  Select,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
  Upload,
} from 'antd';
import {
  AppstoreAddOutlined,
  ArrowLeftOutlined,
  CloudDownloadOutlined,
  CloudUploadOutlined,
  DownloadOutlined,
  FileExcelOutlined,
  FilePdfOutlined,
  FilterOutlined,
  HomeOutlined,
  LinkOutlined,
  PrinterOutlined,
  QrcodeOutlined,
  ReloadOutlined,
  UploadOutlined,
  WarningOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
} from '@ant-design/icons';
import { catalogApi } from '../../api/catalog.js';
import { excelOnlineApi, layoutApi, STORAGE_CONDITION_LABELS } from '../../api/layout.js';
import { useCan } from '../../auth/usePermission.js';
import { fmtQty } from '../../components/catalog.jsx';

/** Làm tối màu hex ~22% để vẽ cạnh bóng nổi 3D cùng màu theo mẫu A0. */
function darkenHex(hex, amount = 0.24) {
  const clean = String(hex || '#1677ff').replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '0').slice(0, 6);
  const r = Math.max(0, Math.round(parseInt(full.slice(0, 2), 16) * (1 - amount)));
  const g = Math.max(0, Math.round(parseInt(full.slice(2, 4), 16) * (1 - amount)));
  const b = Math.max(0, Math.round(parseInt(full.slice(4, 6), 16) * (1 - amount)));
  return `#${[r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * GĐ6B Phần A – Sơ đồ kho (POG layout) đúng mẫu A0:
 * Cấp 1: Tổng quan nhà máy (CỔNG NHẬP – XUẤT, khối kho 3D màu theo loại kho)
 * Cấp 2: Mặt bằng kho đúng tỷ lệ cm (CỬA NHẬP / CỬA XUẤT, khu, kệ màu theo mức đầy, lối đi, ô sàn)
 * Cấp 3: Mặt đứng kệ kiểu Planogram (thước tầng cm, khoang chọn viền đỏ, khối màu theo số lượng)
 * Cấp 4: Chi tiết ô (kích thước, tồn/lô/HSD, POG, QR, in nhãn, thẻ kho, DS kiểm kê)
 */
export default function WarehouseLayoutTab() {
  const { message } = App.useApp();
  const { can } = useCan();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const [selectedWhId, setSelectedWhId] = useState(Number(searchParams.get('warehouseId')) || null);
  const [selectedRackId, setSelectedRackId] = useState(Number(searchParams.get('rackId')) || null);
  const [selectedBinId, setSelectedBinId] = useState(Number(searchParams.get('binId')) || null);
  const [zoom, setZoom] = useState(1);

  // Bộ lọc tô sáng (A3 + Phần E)
  const [filterItemId, setFilterItemId] = useState(Number(searchParams.get('itemId')) || undefined);
  const [filterLotId, setFilterLotId] = useState(Number(searchParams.get('lotId')) || undefined);
  const [expiredOnly, setExpiredOnly] = useState(false);
  const [wrongConditionOnly, setWrongConditionOnly] = useState(false);

  // Các modal công cụ A4 / A5 / C
  const [genOpen, setGenOpen] = useState(false);
  const [excelOpen, setExcelOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetScope, setSheetScope] = useState({});

  useEffect(() => {
    const wh = Number(searchParams.get('warehouseId')) || null;
    const rk = Number(searchParams.get('rackId')) || null;
    const bn = Number(searchParams.get('binId')) || null;
    const it = Number(searchParams.get('itemId')) || undefined;
    const lt = Number(searchParams.get('lotId')) || undefined;
    if (wh) setSelectedWhId(wh);
    if (rk) setSelectedRackId(rk);
    if (bn) setSelectedBinId(bn);
    if (it) setFilterItemId(it);
    if (lt) setFilterLotId(lt);
  }, [searchParams]);

  const overviewQ = useQuery({
    queryKey: ['layout-overview'],
    queryFn: layoutApi.overview,
  });

  const floorQ = useQuery({
    queryKey: ['layout-floor', selectedWhId, filterItemId, filterLotId, expiredOnly, wrongConditionOnly],
    queryFn: () =>
      layoutApi.floorPlan(selectedWhId, {
        itemId: filterItemId,
        lotId: filterLotId,
        expiredOnly: expiredOnly ? 'true' : undefined,
        wrongConditionOnly: wrongConditionOnly ? 'true' : undefined,
      }),
    enabled: !!selectedWhId,
  });

  const binDetailQ = useQuery({
    queryKey: ['layout-bin-detail', selectedBinId],
    queryFn: () => layoutApi.binDetail(selectedBinId),
    enabled: !!selectedBinId,
  });

  const itemsSelectQ = useQuery({
    queryKey: ['items-layout-filter'],
    queryFn: () => catalogApi.items({ pageSize: 200 }).then((r) => r.data),
    enabled: !!selectedWhId,
  });

  const refreshAll = () => {
    qc.invalidateQueries({ queryKey: ['layout-overview'] });
    qc.invalidateQueries({ queryKey: ['layout-floor'] });
    qc.invalidateQueries({ queryKey: ['layout-bin-detail'] });
    qc.invalidateQueries({ queryKey: ['warehouses'] });
    qc.invalidateQueries({ queryKey: ['warehouse-tree'] });
  };

  const openWarehouse = (whId) => {
    setSelectedWhId(whId);
    setSelectedRackId(null);
    setSelectedBinId(null);
    setSearchParams({ warehouseId: String(whId) });
  };

  const goOverview = () => {
    setSelectedWhId(null);
    setSelectedRackId(null);
    setSelectedBinId(null);
    setSearchParams({});
  };

  const openStocktakeSheet = (scope) => {
    setSheetScope(scope);
    setSheetOpen(true);
  };

  const floor = floorQ.data;
  const selectedRack = useMemo(
    () => (floor?.racks ?? []).find((r) => r.id === selectedRackId) ?? null,
    [floor, selectedRackId],
  );
  const sameZoneRacks = useMemo(
    () => (selectedRack ? (floor?.racks ?? []).filter((r) => r.zoneId === selectedRack.zoneId) : []),
    [floor, selectedRack],
  );

  // =========================================================================
  // CẤP 1: TỔNG QUAN NHÀ MÁY (A0.1 & A2)
  // =========================================================================
  if (!selectedWhId) {
    const ov = overviewQ.data;
    return (
      <div style={{ background: '#fff', padding: 20, borderRadius: 12, border: '1px solid #f0f0f0' }}>
        <Space style={{ width: '100%', justifyContent: 'space-between', marginBottom: 16 }}>
          <Typography.Title level={4} style={{ margin: 0 }}>
            Sơ đồ tổng quan nhà máy
          </Typography.Title>
          <Button icon={<ReloadOutlined />} onClick={refreshAll} loading={overviewQ.isFetching}>
            Làm mới
          </Button>
        </Space>

        {/* Mốc định hướng trên cùng (A0.1) */}
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 24 }}>
          <div
            style={{
              background: '#1f2937',
              color: '#fff',
              padding: '10px 44px',
              borderRadius: '0 0 24px 24px',
              fontWeight: 700,
              letterSpacing: 1.5,
              boxShadow: '0 4px 12px rgba(0,0,0,0.18)',
            }}
          >
            {ov?.gateLabel ?? 'CỔNG NHẬP – XUẤT'}
          </div>
        </div>

        {/* Các khối kho nổi 3D tô màu theo loại kho */}
        {!ov?.warehouses?.length ? (
          <Empty description="Chưa có kho nào trong phạm vi được phân quyền." />
        ) : (
          <Row gutter={[20, 20]}>
            {ov.warehouses.map((w) => {
              const shade = darkenHex(w.displayColor, 0.25);
              return (
                <Col xs={24} sm={12} lg={8} xl={6} key={w.id}>
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => openWarehouse(w.id)}
                    onKeyDown={(e) => e.key === 'Enter' && openWarehouse(w.id)}
                    style={{
                      background: w.displayColor,
                      color: '#fff',
                      borderRadius: 14,
                      padding: '18px 20px',
                      cursor: 'pointer',
                      boxShadow: `0 6px 0 ${shade}, 0 10px 20px rgba(0,0,0,0.10)`,
                      transition: 'transform 0.16s ease, box-shadow 0.16s ease',
                      minHeight: 165,
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.transform = 'translateY(-3px)';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.transform = 'translateY(0)';
                    }}
                  >
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <Tag style={{ margin: 0, background: 'rgba(255,255,255,0.22)', color: '#fff', border: 'none', fontWeight: 600 }}>
                          {w.typeLabel}
                        </Tag>
                        <Typography.Text style={{ color: 'rgba(255,255,255,0.9)', fontSize: 12 }}>{w.code}</Typography.Text>
                      </div>
                      <div style={{ fontSize: 20, fontWeight: 800, marginTop: 8, lineHeight: 1.25 }}>{w.name}</div>
                    </div>

                    <div style={{ marginTop: 12 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, fontWeight: 600 }}>
                        <span>{w.totalBins} ô ({w.inUseBins} dùng · {w.lockedBins} khóa)</span>
                        <span>{w.usagePct}%</span>
                      </div>
                      <div style={{ height: 6, background: 'rgba(255,255,255,0.28)', borderRadius: 4, marginTop: 6, overflow: 'hidden' }}>
                        <div style={{ width: `${Math.min(100, w.usagePct)}%`, height: '100%', background: '#fff' }} />
                      </div>
                      {w.notes?.length > 0 && (
                        <div style={{ marginTop: 8, display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                          {w.notes.map((n, i) => (
                            <span
                              key={i}
                              style={{
                                fontSize: 11,
                                background: 'rgba(0,0,0,0.24)',
                                padding: '2px 8px',
                                borderRadius: 999,
                              }}
                            >
                              {n}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </Col>
              );
            })}
          </Row>
        )}

        {/* Chú giải bo tròn ở dưới cùng (A0.1 & A2) */}
        <div
          style={{
            marginTop: 28,
            padding: '14px 18px',
            background: '#fafafa',
            borderRadius: 16,
            border: '1px solid #e8e8e8',
          }}
        >
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            <Space wrap size={[16, 8]}>
              <Typography.Text strong>Loại kho:</Typography.Text>
              {(ov?.warehouseTypeLegend ?? []).map((t) => (
                <Space key={t.type} size={6}>
                  <span style={{ display: 'inline-block', width: 14, height: 14, borderRadius: 4, background: t.color }} />
                  <span>
                    {t.label} <Typography.Text type="secondary">({t.totalBins} ô · {t.usagePct}%)</Typography.Text>
                  </span>
                </Space>
              ))}
            </Space>
            <Space wrap size={[16, 8]}>
              <Typography.Text strong>Trạng thái ô:</Typography.Text>
              {(ov?.binStatusLegend ?? []).map((st) => (
                <Space key={st.key} size={6}>
                  <span
                    style={{
                      display: 'inline-block',
                      width: 14,
                      height: 14,
                      borderRadius: 4,
                      background: st.color,
                      border: `1.5px solid ${st.border}`,
                    }}
                  />
                  <span>{st.label}</span>
                </Space>
              ))}
              <Space size={6}>
                <span style={{ display: 'inline-block', width: 14, height: 14, borderRadius: 4, background: '#fff', border: '1.5px dashed #1677ff' }} />
                <span>POG cố định đang trống</span>
              </Space>
            </Space>
          </Space>
        </div>
      </div>
    );
  }

  // =========================================================================
  // CẤP 2 & CẤP 3: MẶT BẰNG KHO & MẶT ĐỨNG KỆ PLANOGRAM (A0.2, A0.3, A3)
  // =========================================================================
  const wh = floor?.warehouse;
  const whLen = wh?.lengthCm || 2000;
  const whWid = wh?.widthCm || 1200;
  const baseScale = Math.min(820 / whLen, 500 / whWid);
  const pxPerCm = baseScale * zoom;
  const canvasW = Math.max(400, Math.round(whLen * pxPerCm));
  const canvasH = Math.max(260, Math.round(whWid * pxPerCm));

  return (
    <div style={{ background: '#fff', padding: 18, borderRadius: 12, border: '1px solid #f0f0f0' }}>
      {/* Thanh điều hướng & công cụ */}
      <Space wrap style={{ width: '100%', justifyContent: 'space-between', marginBottom: 14 }}>
        <Space wrap>
          <Button icon={<ArrowLeftOutlined />} onClick={selectedRack ? () => setSelectedRackId(null) : goOverview}>
            {selectedRack ? 'Quay lại mặt bằng kho' : 'Tổng quan nhà máy'}
          </Button>
          <Breadcrumb
            items={[
              { title: <a onClick={goOverview}><HomeOutlined /> Nhà máy</a> },
              { title: selectedRack ? <a onClick={() => setSelectedRackId(null)}>{wh?.name ?? `Kho #${selectedWhId}`}</a> : <strong>{wh?.name ?? `Kho #${selectedWhId}`}</strong> },
              ...(selectedRack ? [{ title: <strong>Mặt đứng kệ {selectedRack.code}</strong> }] : []),
            ]}
          />
        </Space>

        <Space wrap>
          {can('CAT_WAREHOUSE', 'update') && (
            <Button type="primary" icon={<AppstoreAddOutlined />} onClick={() => setGenOpen(true)}>
              Sinh sơ đồ (POG)
            </Button>
          )}
          <Button icon={<FileExcelOutlined />} onClick={() => setExcelOpen(true)}>
            Excel Online / Tải Excel
          </Button>
          {can('STOCKTAKE', 'view') && (
            <Button
              icon={<PrinterOutlined />}
              onClick={() => openStocktakeSheet({ warehouseId: selectedWhId, rackId: selectedRack?.id })}
            >
              In DS kiểm kê
            </Button>
          )}
          <Button icon={<ReloadOutlined />} onClick={refreshAll} loading={floorQ.isFetching} />
        </Space>
      </Space>

      {/* Bộ lọc tô sáng (A3 + Phần E) */}
      <Card size="small" style={{ marginBottom: 14, background: '#fafafa' }}>
        <Space wrap align="center">
          <FilterOutlined />
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="Tô sáng theo mặt hàng (tồn / POG)"
            style={{ width: 260 }}
            value={filterItemId}
            onChange={(v) => setFilterItemId(v)}
            options={(itemsSelectQ.data ?? []).map((i) => ({ value: i.id, label: `${i.code} – ${i.name}` }))}
          />
          <Checkbox checked={expiredOnly} onChange={(e) => setExpiredOnly(e.target.checked)}>
            Chỉ tô ô có lô đã hết hạn
          </Checkbox>
          <Checkbox checked={wrongConditionOnly} onChange={(e) => setWrongConditionOnly(e.target.checked)}>
            Hàng đang để sai ĐK bảo quản
          </Checkbox>
          {(filterItemId || filterLotId || expiredOnly || wrongConditionOnly) && (
            <Tag color="red">Khớp {floor?.highlightedBinIds?.length ?? 0} ô</Tag>
          )}
          {!selectedRack && (
            <Space size={4} style={{ marginLeft: 12 }}>
              <Button size="small" icon={<ZoomOutOutlined />} onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.2).toFixed(1))))} />
              <Typography.Text style={{ fontSize: 12, minWidth: 42, textAlign: 'center', display: 'inline-block' }}>
                {Math.round(zoom * 100)}%
              </Typography.Text>
              <Button size="small" icon={<ZoomInOutlined />} onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.2).toFixed(1))))} />
            </Space>
          )}
        </Space>
      </Card>

      {/* CẤP 3: MẶT ĐỨNG KỆ KIỂU PLANOGRAM (A0.3) */}
      {selectedRack ? (
        <RackPlanogramView
          warehouse={wh}
          racks={sameZoneRacks}
          selectedRack={selectedRack}
          itemLegend={floor?.itemLegend ?? []}
          onSelectRack={(rid) => setSelectedRackId(rid)}
          onSelectBin={(bid) => setSelectedBinId(bid)}
          onPrintRackQr={
            can('CAT_QR', 'print')
              ? () => catalogApi.printLabels('rack', [selectedRack.id]).catch((e) => message.error(e.message))
              : null
          }
        />
      ) : (
        /* CẤP 2: MẶT BẰNG KHO ĐÚNG TỶ LỆ CM (A0.2) */
        <div>
          {/* Mốc cửa nhập / cửa xuất trên cùng */}
          <div style={{ display: 'flex', justifyContent: 'center', gap: 16, marginBottom: 10 }}>
            <div style={{ background: '#1677ff', color: '#fff', padding: '4px 18px', borderRadius: 999, fontWeight: 700, fontSize: 12 }}>
              ↓ CỬA NHẬP
            </div>
            <div style={{ background: '#fa8c16', color: '#fff', padding: '4px 18px', borderRadius: 999, fontWeight: 700, fontSize: 12 }}>
              ↑ CỬA XUẤT
            </div>
            <Typography.Text type="secondary" style={{ fontSize: 12, alignSelf: 'center' }}>
              Kích thước kho: <strong>{whLen} × {whWid} cm</strong> · Thước tỷ lệ: 100 cm = {Math.round(100 * pxPerCm)} px
            </Typography.Text>
          </div>

          <div style={{ overflow: 'auto', padding: 12, background: '#f8fafc', borderRadius: 12, border: '1px solid #e2e8f0' }}>
            <div
              style={{
                position: 'relative',
                width: canvasW,
                height: canvasH,
                background: '#ffffff',
                border: '2px solid #334155',
                borderRadius: 8,
                margin: '0 auto',
                boxShadow: '0 4px 16px rgba(15,23,42,0.08)',
              }}
            >
              {/* Khu (tô màu theo loại khu + badge cảm biến T/H) */}
              {(floor?.zones ?? []).map((z) => {
                if (z.xCm === null || !z.lengthCm || !z.widthCm) return null;
                return (
                  <div
                    key={z.id}
                    style={{
                      position: 'absolute',
                      left: z.xCm * pxPerCm,
                      top: z.yCm * pxPerCm,
                      width: z.lengthCm * pxPerCm,
                      height: z.widthCm * pxPerCm,
                      background: `${z.displayColor}22`,
                      border: `1.5px dashed ${z.displayColor}`,
                      borderRadius: 6,
                      padding: 4,
                      boxSizing: 'border-box',
                    }}
                  >
                    <Space size={4} wrap>
                      <Tag color={z.displayColor} style={{ fontSize: 11, fontWeight: 700, margin: 0 }}>
                        Khu {z.code} ({z.typeLabel})
                      </Tag>
                      {z.sensorStatus?.latestReading && (
                        <Tag color={z.sensorStatus.thresholdAlert ? 'red' : 'cyan'} style={{ fontSize: 10, margin: 0 }}>
                          {z.sensorStatus.latestReading.temperature}°C · {z.sensorStatus.latestReading.humidity}%
                        </Tag>
                      )}
                      {z.sensorStatus?.signalLost && (
                        <Tag color="red" icon={<WarningOutlined />} style={{ fontSize: 10, margin: 0 }}>
                          Mất tín hiệu CB
                        </Tag>
                      )}
                    </Space>
                  </div>
                );
              })}

              {/* Lối đi màu xám ghi bề rộng */}
              {(wh?.aisles ?? []).map((a, idx) => (
                <div
                  key={a.id ?? idx}
                  style={{
                    position: 'absolute',
                    left: a.xCm * pxPerCm,
                    top: a.yCm * pxPerCm,
                    width: a.lengthCm * pxPerCm,
                    height: a.widthCm * pxPerCm,
                    background: '#e5e7eb',
                    border: '1px solid #9ca3af',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 10,
                    color: '#4b5563',
                  }}
                >
                  Lối đi {a.widthCm} cm
                </div>
              ))}

              {/* Cửa nhập / cửa xuất khai báo trên cạnh kho */}
              {(wh?.doors ?? []).map((d, idx) => {
                const isHoriz = d.wall === 'top' || d.wall === 'bottom';
                const style = {
                  position: 'absolute',
                  background: d.type === 'in' ? '#1677ff' : '#fa8c16',
                  color: '#fff',
                  fontSize: 10,
                  fontWeight: 700,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: 4,
                  zIndex: 4,
                };
                if (isHoriz) {
                  style.left = d.offsetCm * pxPerCm;
                  style.width = Math.max(36, d.widthCm * pxPerCm);
                  style.height = 16;
                  style[d.wall] = -9;
                } else {
                  style.top = d.offsetCm * pxPerCm;
                  style.height = Math.max(36, d.widthCm * pxPerCm);
                  style.width = 16;
                  style[d.wall] = -9;
                }
                return (
                  <div key={d.id ?? idx} style={style}>
                    {d.label || (d.type === 'in' ? 'NHẬP' : 'XUẤT')}
                  </div>
                );
              })}

              {/* Kệ (tô theo mức đầy / cảnh báo, khối nổi 3D – bấm mở Cấp 3 Planogram) */}
              {(floor?.racks ?? []).map((r) => {
                const shade = darkenHex(r.statusBorder, 0.15);
                return (
                  <Tooltip
                    key={r.id}
                    title={`Kệ ${r.code} (${r.levels} tầng × ${r.baysPerLevel} ngăn) · ${r.usedBins}/${r.totalSlots} ô (${r.fillPct}%) · Bấm xem mặt đứng`}
                  >
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedRackId(r.id)}
                      onKeyDown={(e) => e.key === 'Enter' && setSelectedRackId(r.id)}
                      style={{
                        position: 'absolute',
                        left: r.xCm * pxPerCm,
                        top: r.yCm * pxPerCm,
                        width: Math.max(44, r.footprintW * pxPerCm),
                        height: Math.max(28, r.footprintH * pxPerCm),
                        background: r.statusColor,
                        border: r.highlighted ? '2.5px solid #cf1322' : `1.5px solid ${r.statusBorder}`,
                        borderRadius: 6,
                        boxShadow: `0 4px 0 ${shade}`,
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: 2,
                        zIndex: 3,
                        overflow: 'hidden',
                      }}
                    >
                      <span style={{ fontWeight: 800, fontSize: 11, color: '#111', lineHeight: 1.1 }}>{r.code}</span>
                      <span style={{ fontSize: 9.5, color: '#333' }}>
                        {r.levels}×{r.baysPerLevel} · {r.fillPct}%
                      </span>
                    </div>
                  </Tooltip>
                );
              })}

              {/* Ô sàn có tọa độ */}
              {(floor?.floorBins ?? [])
                .filter((b) => b.xCm !== null && b.yCm !== null && b.widthCm && b.depthCm)
                .map((b) => (
                  <Tooltip key={b.id} title={`Ô sàn ${b.code} – ${b.statusLabel}`}>
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedBinId(b.id)}
                      onKeyDown={(e) => e.key === 'Enter' && setSelectedBinId(b.id)}
                      style={{
                        position: 'absolute',
                        left: b.xCm * pxPerCm,
                        top: b.yCm * pxPerCm,
                        width: Math.max(30, b.widthCm * pxPerCm),
                        height: Math.max(22, b.depthCm * pxPerCm),
                        background: b.statusColor,
                        border: b.highlighted ? '2px solid #cf1322' : b.hasPogEmpty ? `1.5px dashed ${b.statusBorder}` : `1.5px solid ${b.statusBorder}`,
                        borderRadius: 4,
                        cursor: 'pointer',
                        fontSize: 9,
                        fontWeight: 700,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        zIndex: 2,
                      }}
                    >
                      {b.code}
                    </div>
                  </Tooltip>
                ))}
            </div>
          </div>

          {/* Danh sách ô sàn chưa khai báo tọa độ (nếu có) */}
          {(floor?.floorBins ?? []).filter((b) => b.xCm === null).length > 0 && (
            <Card size="small" title="Các ô chưa gắn kệ / chưa khai báo tọa độ trên mặt bằng" style={{ marginTop: 14 }}>
              <Space wrap>
                {(floor?.floorBins ?? [])
                  .filter((b) => b.xCm === null)
                  .map((b) => (
                    <Button
                      key={b.id}
                      size="small"
                      onClick={() => setSelectedBinId(b.id)}
                      style={{
                        background: b.statusColor,
                        borderColor: b.highlighted ? '#cf1322' : b.statusBorder,
                        borderStyle: b.hasPogEmpty ? 'dashed' : 'solid',
                        fontWeight: 600,
                      }}
                    >
                      {b.code} ({b.zoneCode})
                    </Button>
                  ))}
              </Space>
            </Card>
          )}

          {/* Chú giải bo tròn bên dưới mặt bằng */}
          <div style={{ marginTop: 16, padding: '10px 16px', background: '#fafafa', borderRadius: 14, border: '1px solid #e8e8e8' }}>
            <Space wrap size={[14, 6]}>
              {(floor?.binStatusLegend ?? []).map((st) => (
                <Space key={st.key} size={5}>
                  <span style={{ width: 13, height: 13, borderRadius: 3, display: 'inline-block', background: st.color, border: `1.5px solid ${st.border}` }} />
                  <span style={{ fontSize: 12 }}>{st.label}</span>
                </Space>
              ))}
            </Space>
          </div>
        </div>
      )}

      {/* CẤP 4: CHI TIẾT Ô (A0.4) */}
      <Drawer
        open={!!selectedBinId}
        onClose={() => setSelectedBinId(null)}
        title={`Chi tiết ô ${binDetailQ.data?.code ?? ''}`}
        width={520}
      >
        {binDetailQ.data && (
          <Space direction="vertical" size={14} style={{ width: '100%' }}>
            <Descriptions size="small" bordered column={2}>
              <Descriptions.Item label="Kho">{binDetailQ.data.warehouseCode} – {binDetailQ.data.warehouseName}</Descriptions.Item>
              <Descriptions.Item label="Khu">{binDetailQ.data.zoneCode} – {binDetailQ.data.zoneName}</Descriptions.Item>
              <Descriptions.Item label="Vị trí kệ">
                {binDetailQ.data.rackCode ? `Kệ ${binDetailQ.data.rackCode} · Tầng ${binDetailQ.data.levelNo} · Ngăn ${binDetailQ.data.bayNo}` : 'Ô sàn'}
              </Descriptions.Item>
              <Descriptions.Item label="Kích thước (R×S×C)">
                {binDetailQ.data.widthCm ? `${binDetailQ.data.widthCm} × ${binDetailQ.data.depthCm ?? '?'} × ${binDetailQ.data.heightCm ?? '?'} cm` : 'Chưa khai báo'}
              </Descriptions.Item>
              <Descriptions.Item label="Sức chứa">
                {binDetailQ.data.capacity ? `${fmtQty(binDetailQ.data.capacity)} ${binDetailQ.data.capacityUnit}` : 'Không giới hạn'}
                {binDetailQ.data.fillPct !== null && ` (${binDetailQ.data.fillPct}%)`}
              </Descriptions.Item>
              <Descriptions.Item label="Trạng thái">
                <Tag color={binDetailQ.data.statusBorder}>{binDetailQ.data.statusLabel}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="Mã QR" span={2}>
                <Tag icon={<QrcodeOutlined />} color="blue">{binDetailQ.data.qrCode}</Tag>
              </Descriptions.Item>
            </Descriptions>

            <Space wrap>
              {can('CAT_QR', 'print') && (
                <Button
                  icon={<PrinterOutlined />}
                  onClick={() => catalogApi.printLabels('bin', [binDetailQ.data.id]).catch((e) => message.error(e.message))}
                >
                  In nhãn QR ô
                </Button>
              )}
              {binDetailQ.data.stocks?.[0] && (
                <Button
                  onClick={() =>
                    navigate(`/general/stock-card?warehouseId=${binDetailQ.data.warehouseId}&binId=${binDetailQ.data.id}&itemId=${binDetailQ.data.stocks[0].itemId}`)
                  }
                >
                  Mở Thẻ kho
                </Button>
              )}
              {can('STOCKTAKE', 'view') && binDetailQ.data.rackId && (
                <Button
                  icon={<FilePdfOutlined />}
                  onClick={() => openStocktakeSheet({ warehouseId: binDetailQ.data.warehouseId, rackId: binDetailQ.data.rackId })}
                >
                  DS kiểm kê của kệ
                </Button>
              )}
            </Space>

            <Divider style={{ margin: '6px 0' }}>Hàng đang chứa trong ô</Divider>
            <Table
              size="small"
              rowKey={(r, i) => `${r.itemId}-${r.lotId ?? 0}-${i}`}
              pagination={false}
              dataSource={binDetailQ.data.stocks ?? []}
              locale={{ emptyText: 'Ô hiện đang trống' }}
              columns={[
                { title: 'Mã hàng', dataIndex: 'itemCode', width: 100 },
                { title: 'Tên hàng', dataIndex: 'itemName' },
                { title: 'Lô / HSD', key: 'lot', render: (_, r) => (r.lotNo ? `${r.lotNo}${r.expDate ? ` (${r.expDate})` : ''}` : '—') },
                { title: 'SL', key: 'q', align: 'right', render: (_, r) => `${fmtQty(r.qty)} ${r.baseUnitCode}` },
                {
                  title: 'ĐK BQ',
                  key: 'cond',
                  render: (_, r) =>
                    r.conditionOk ? <Tag color="green">Đạt</Tag> : <Tooltip title={r.conditionMissing.join('; ')}><Tag color="magenta">Sai ĐK</Tag></Tooltip>,
                },
              ]}
            />

            <Divider style={{ margin: '6px 0' }}>POG cố định (mặt hàng được gán ô)</Divider>
            {(binDetailQ.data.pogItems ?? []).length ? (
              <Space wrap>
                {binDetailQ.data.pogItems.map((p) => (
                  <Tag key={p.itemId} color="geekblue">
                    #{p.priority} {p.itemCode} – {p.itemName}
                  </Tag>
                ))}
              </Space>
            ) : (
              <Typography.Text type="secondary">Chưa gán POG cố định cho ô này.</Typography.Text>
            )}
          </Space>
        )}
      </Drawer>

      {/* Modal A4: Sinh sơ đồ POG */}
      {genOpen && wh && (
        <GenerateLayoutModal
          open={genOpen}
          warehouse={wh}
          zones={floor?.zones ?? []}
          onClose={() => setGenOpen(false)}
          onDone={() => {
            setGenOpen(false);
            refreshAll();
          }}
        />
      )}

      {/* Drawer Phần C: Excel Online (Microsoft 365) & Tải/Nhập Excel dự phòng */}
      {excelOpen && wh && (
        <ExcelOnlineDrawer
          open={excelOpen}
          warehouse={wh}
          canUpdate={can('CAT_WAREHOUSE', 'update')}
          onClose={() => setExcelOpen(false)}
          onApplied={refreshAll}
        />
      )}

      {/* Modal A5: In danh sách phục vụ kiểm kê */}
      {sheetOpen && (
        <StocktakeSheetModal
          open={sheetOpen}
          scope={sheetScope}
          canIncludeBookQty={can('STOCKTAKE', 'approve')}
          onClose={() => setSheetOpen(false)}
        />
      )}
    </div>
  );
}

/**
 * CẤP 3 – Mặt đứng kệ kiểu Planogram (A0.3):
 * - Thước chiều cao từng tầng bên trái (cm)
 * - Các khoang kệ đặt cạnh nhau, khoang đang chọn viền đỏ
 * - Hàng vẽ bằng khối màu (bao = bo tròn, thùng = vuông), tầng trống ghi "Trống", ô POG trống viền nét đứt
 */
function RackPlanogramView({ warehouse, racks, selectedRack, itemLegend, onSelectRack, onSelectBin, onPrintRackQr }) {
  const maxLevels = Math.max(...racks.map((r) => r.levels), 1);
  const levelH = selectedRack?.levelHeightCm ?? 150;

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Space style={{ width: '100%', justifyContent: 'space-between' }} wrap>
        <Typography.Text>
          Mặt đứng kệ khu <strong>{selectedRack.zoneCode}</strong> · Kho <strong>{warehouse?.code}</strong> · Đang chọn:{' '}
          <Tag color="red">Kệ {selectedRack.code} ({selectedRack.usedBins}/{selectedRack.totalSlots} ô)</Tag>
        </Typography.Text>
        {onPrintRackQr && (
          <Button size="small" icon={<PrinterOutlined />} onClick={onPrintRackQr}>
            In nhãn QR kệ ({selectedRack.qrCode})
          </Button>
        )}
      </Space>

      <div style={{ overflowX: 'auto', padding: 12, background: '#f8fafc', borderRadius: 12, border: '1px solid #e2e8f0' }}>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 16, minWidth: 'max-content' }}>
          {/* Thước bên trái ghi số tầng và chiều cao từng tầng (cm) */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingBottom: 28 }}>
            {Array.from({ length: maxLevels }, (_, i) => maxLevels - i).map((lv) => (
              <div
                key={lv}
                style={{
                  height: 86,
                  width: 72,
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'center',
                  alignItems: 'flex-end',
                  paddingRight: 8,
                  borderRight: '2px solid #64748b',
                  fontSize: 11,
                  color: '#334155',
                  fontWeight: 700,
                }}
              >
                <span>Tầng {lv}</span>
                <span style={{ fontSize: 10, fontWeight: 400, color: '#64748b' }}>{levelH} cm</span>
              </div>
            ))}
          </div>

          {/* Các khoang kệ đặt cạnh nhau */}
          {racks.map((rk) => {
            const isSelected = rk.id === selectedRack.id;
            return (
              <div
                key={rk.id}
                onClick={() => onSelectRack(rk.id)}
                style={{
                  background: '#fff',
                  border: isSelected ? '3px solid #cf1322' : '1.5px solid #cbd5e1',
                  borderRadius: 10,
                  padding: 10,
                  cursor: 'pointer',
                  boxShadow: isSelected ? '0 6px 18px rgba(207,19,34,0.16)' : '0 3px 8px rgba(0,0,0,0.05)',
                }}
              >
                <div style={{ textAlign: 'center', fontWeight: 800, marginBottom: 8, color: isSelected ? '#cf1322' : '#0f172a' }}>
                  {rk.code} · {rk.usedBins}/{rk.totalSlots}
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {Array.from({ length: rk.levels }, (_, i) => rk.levels - i).map((lv) => (
                    <div key={lv} style={{ display: 'flex', gap: 8 }}>
                      {Array.from({ length: rk.baysPerLevel }, (_, j) => j + 1).map((bay) => {
                        const bin = rk.bins.find((b) => b.levelNo === lv && b.bayNo === bay);
                        if (!bin) {
                          return (
                            <div
                              key={bay}
                              style={{
                                width: 124,
                                height: 86,
                                border: '1px dashed #d9d9d9',
                                borderRadius: 6,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontSize: 11,
                                color: '#aaa',
                              }}
                            >
                              Chưa khai báo
                            </div>
                          );
                        }
                        const isEmpty = bin.stocks.length === 0;
                        return (
                          <div
                            key={bin.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectBin(bin.id);
                            }}
                            style={{
                              position: 'relative',
                              width: 132,
                              height: 86,
                              background: isEmpty ? '#fafafa' : `${bin.statusColor}55`,
                              border: bin.highlighted
                                ? '2.5px solid #cf1322'
                                : bin.hasPogEmpty
                                  ? '2px dashed #1677ff'
                                  : `1.5px solid ${bin.statusBorder}`,
                              borderRadius: 6,
                              padding: '4px 6px',
                              display: 'flex',
                              flexDirection: 'column',
                              justifyContent: 'space-between',
                              overflow: 'hidden',
                            }}
                          >
                            {/* Đầu ô + biểu tượng QR nhỏ góc phải */}
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <span style={{ fontSize: 10, fontWeight: 700, color: '#1e293b' }}>{bin.code}</span>
                              <span
                                title={bin.qrCode}
                                style={{
                                  width: 13,
                                  height: 13,
                                  background: '#111',
                                  color: '#fff',
                                  fontSize: 8,
                                  borderRadius: 2,
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                }}
                              >
                                <QrcodeOutlined />
                              </span>
                            </div>

                            {/* Khối màu hàng hóa (bao = bo tròn, thùng = vuông) hoặc "Trống" */}
                            {isEmpty ? (
                              <div style={{ textAlign: 'center', fontSize: 11, color: '#94a3b8', fontStyle: 'italic' }}>
                                {bin.hasPogEmpty ? `Trống (POG: ${bin.pogItems[0]?.itemCode})` : 'Trống'}
                              </div>
                            ) : (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                                {bin.stocks.slice(0, 2).map((s, idx) => (
                                  <div key={idx}>
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 2, marginBottom: 1 }}>
                                      {Array.from({ length: Math.min(s.blockCount, 8) }).map((_, k) => (
                                        <span
                                          key={k}
                                          style={{
                                            width: s.shape === 'bag' ? 12 : 10,
                                            height: s.shape === 'bag' ? 8 : 10,
                                            borderRadius: s.shape === 'bag' ? 999 : 2,
                                            background: s.color,
                                            display: 'inline-block',
                                          }}
                                        />
                                      ))}
                                    </div>
                                    <div style={{ fontSize: 9.5, fontWeight: 700, color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                      {s.itemCode} × {fmtQty(s.displayQty)} {s.displayUnitCode}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}

                            {/* Kích thước ô nhỏ dưới cùng */}
                            <div style={{ fontSize: 8.5, color: '#64748b', textAlign: 'right' }}>
                              {bin.widthCm ? `${bin.widthCm}×${bin.depthCm ?? '?'}×${bin.heightCm ?? '?'}cm` : ''}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>

                {/* Thước chiều rộng khoang (cm) dưới kệ */}
                <div style={{ marginTop: 8, borderTop: '2px solid #64748b', paddingTop: 2, textAlign: 'center', fontSize: 11, color: '#475569' }}>
                  {rk.lengthCm} cm ({rk.baysPerLevel} × {rk.bayWidthCm} cm)
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Chú giải màu – mã – tên – quy cách mặt hàng */}
      <div style={{ padding: '12px 16px', background: '#fafafa', borderRadius: 14, border: '1px solid #e8e8e8' }}>
        <Space wrap size={[16, 8]}>
          <Typography.Text strong>Chú giải hàng hóa:</Typography.Text>
          {itemLegend.length === 0 ? (
            <Typography.Text type="secondary">Chưa có hàng trên kệ.</Typography.Text>
          ) : (
            itemLegend.map((it) => (
              <Space key={it.itemId} size={6}>
                <span
                  style={{
                    width: 14,
                    height: it.shape === 'bag' ? 10 : 14,
                    borderRadius: it.shape === 'bag' ? 999 : 3,
                    background: it.color,
                    display: 'inline-block',
                  }}
                />
                <span style={{ fontSize: 12 }}>
                  <strong>{it.itemCode}</strong> – {it.itemName}
                  {it.spec ? ` (${it.spec})` : ''}
                </span>
              </Space>
            ))
          )}
        </Space>
      </div>
    </Space>
  );
}

/** A4: Modal Sinh sơ đồ (POG layout) – bắt buộc nhập thông số (không đặt mặc định), xem trước rồi mới xác nhận. */
function GenerateLayoutModal({ open, warehouse, zones, onClose, onDone }) {
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(false);

  const onPreview = async () => {
    let vals;
    try {
      vals = await form.validateFields();
    } catch {
      return;
    }
    setLoading(true);
    try {
      const res = await layoutApi.previewGenerate({ ...vals, warehouseId: warehouse.id });
      setPreview(res);
    } catch (err) {
      message.error(err.message);
      setPreview(null);
    } finally {
      setLoading(false);
    }
  };

  const onCommit = async () => {
    let vals;
    try {
      vals = await form.validateFields();
    } catch {
      return;
    }
    setLoading(true);
    try {
      const res = await layoutApi.commitGenerate({ ...vals, warehouseId: warehouse.id });
      message.success(`Đã sinh sơ đồ: ${res.rackCount} kệ, ${res.binsCreatedCount} ô mới (${res.binsDeactivatedCount} ô trống cũ ngừng dùng).`);
      onDone?.();
    } catch (err) {
      message.error(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      open={open}
      title={`Sinh sơ đồ (POG layout) – Kho ${warehouse.code}`}
      width={720}
      onCancel={onClose}
      footer={
        <Space>
          <Button onClick={onClose}>Đóng</Button>
          <Button onClick={onPreview} loading={loading}>Xem trước (chưa ghi)</Button>
          <Button type="primary" disabled={!preview?.canCommit} loading={loading} onClick={onCommit}>
            Xác nhận sinh sơ đồ
          </Button>
        </Space>
      }
    >
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message="Bắt buộc nhập đầy đủ kích thước (cm, số nguyên) theo khảo sát thực tế; hệ thống không tự đặt thông số mặc định. Mã ô sinh theo chuẩn Khu-Kệ-Tầng-Ngăn (VD: A-01-02-03)."
      />
      <Form form={form} layout="vertical" initialValues={{ warehouseLengthCm: warehouse.lengthCm ?? undefined, warehouseWidthCm: warehouse.widthCm ?? undefined }}>
        <Row gutter={12}>
          <Col span={8}>
            <Form.Item name="zoneId" label="Khu áp dụng *" rules={[{ required: true, message: 'Chọn khu.' }]}>
              <Select options={zones.map((z) => ({ value: z.id, label: `${z.code} – ${z.name}` }))} />
            </Form.Item>
          </Col>
          <Col span={8}>
            <Form.Item name="warehouseLengthCm" label="Chiều dài kho (cm) *" rules={[{ required: true, message: 'Nhập dài kho.' }]}>
              <InputNumber min={100} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
          <Col span={8}>
            <Form.Item name="warehouseWidthCm" label="Chiều rộng kho (cm) *" rules={[{ required: true, message: 'Nhập rộng kho.' }]}>
              <InputNumber min={100} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
        </Row>
        <Row gutter={12}>
          <Col span={6}><Form.Item name="rackLengthCm" label="Dài kệ (cm) *" rules={[{ required: true }]}><InputNumber min={10} style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={6}><Form.Item name="rackDepthCm" label="Sâu kệ (cm) *" rules={[{ required: true }]}><InputNumber min={10} style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={6}><Form.Item name="rackHeightCm" label="Cao kệ (cm) *" rules={[{ required: true }]}><InputNumber min={10} style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={6}><Form.Item name="aisleWidthCm" label="Rộng lối đi (cm) *" rules={[{ required: true }]}><InputNumber min={10} style={{ width: '100%' }} /></Form.Item></Col>
        </Row>
        <Row gutter={12}>
          <Col span={6}><Form.Item name="levels" label="Số tầng *" rules={[{ required: true }]}><InputNumber min={1} max={30} style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={6}><Form.Item name="baysPerLevel" label="Số ngăn/tầng *" rules={[{ required: true }]}><InputNumber min={1} max={100} style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={6}>
            <Form.Item name="orientation" label="Hướng kệ *" rules={[{ required: true }]}>
              <Select options={[{ value: 'horizontal', label: 'Ngang' }, { value: 'vertical', label: 'Dọc' }]} />
            </Form.Item>
          </Col>
          <Col span={6}>
            <Form.Item name="binType" label="Loại ô">
              <Select defaultValue="pallet" options={[{ value: 'pallet', label: 'Pallet' }, { value: 'shelf', label: 'Kệ' }]} />
            </Form.Item>
          </Col>
        </Row>
        <Row gutter={12}>
          <Col span={8}><Form.Item name="binWidthCm" label="Rộng ô (cm) *" rules={[{ required: true }]}><InputNumber min={10} style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={8}><Form.Item name="binDepthCm" label="Sâu ô (cm) *" rules={[{ required: true }]}><InputNumber min={10} style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={8}><Form.Item name="binHeightCm" label="Cao ô (cm) *" rules={[{ required: true }]}><InputNumber min={10} style={{ width: '100%' }} /></Form.Item></Col>
        </Row>
      </Form>

      {preview && (
        <Card size="small" title="Kết quả xem trước (chưa ghi vào cơ sở dữ liệu)" style={{ marginTop: 8 }}>
          <Descriptions size="small" column={2} bordered>
            <Descriptions.Item label="Số kệ xếp vừa">{preview.rackCount}</Descriptions.Item>
            <Descriptions.Item label="Tổng số ô">{preview.binCount}</Descriptions.Item>
            <Descriptions.Item label="Ô tạo mới / dùng lại">{preview.binsToCreateCount} mới · {preview.binsToReuseCount} giữ nguyên</Descriptions.Item>
            <Descriptions.Item label="Ô trống cũ ngừng dùng">{preview.binsToDeactivateCount}</Descriptions.Item>
          </Descriptions>
          {preview.blockingBins?.length > 0 && (
            <Alert
              type="error"
              showIcon
              style={{ marginTop: 10 }}
              message={`Chặn áp dụng (BR-LY2): ${preview.blockingBins.length} ô đang có tồn / đã phát sinh không còn chỗ`}
              description={preview.blockingBins.map((b) => `${b.code} (${b.reason})`).join(', ')}
            />
          )}
        </Card>
      )}
    </Modal>
  );
}

/** Phần C: Drawer Excel Online (Microsoft 365) & dự phòng tải / nạp tệp Excel cục bộ. */
function ExcelOnlineDrawer({ open, warehouse, canUpdate, onClose, onApplied }) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null);
  const [uploadedFile, setUploadedFile] = useState(null);

  const msQ = useQuery({ queryKey: ['ms365-status'], queryFn: excelOnlineApi.ms365Status, enabled: open });
  const linkQ = useQuery({ queryKey: ['excel-link', warehouse.id], queryFn: () => excelOnlineApi.linkInfo(warehouse.id), enabled: open });

  const ms = msQ.data;
  const link = linkQ.data?.link;

  const onConnectMs365 = async () => {
    try {
      const { url } = await excelOnlineApi.ms365AuthUrl();
      window.open(url, '_blank');
    } catch (err) {
      message.error(err.message);
    }
  };

  const onExportOnline = async () => {
    setBusy(true);
    try {
      await excelOnlineApi.exportOnline(warehouse.id);
      message.success('Đã xuất sơ đồ kho lên Excel Online (Microsoft 365).');
      qc.invalidateQueries({ queryKey: ['excel-link', warehouse.id] });
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const onPreviewOnline = async () => {
    setBusy(true);
    try {
      const res = await excelOnlineApi.previewOnline(warehouse.id);
      setPreview(res);
      setUploadedFile(null);
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const onPreviewFile = async (file) => {
    setBusy(true);
    try {
      const res = await excelOnlineApi.previewUpload(warehouse.id, file);
      setPreview(res);
      setUploadedFile(file);
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
    return false;
  };

  const onConfirmApply = async () => {
    setBusy(true);
    try {
      if (preview?.source === 'file_upload' && uploadedFile) {
        await excelOnlineApi.applyUpload(warehouse.id, uploadedFile);
      } else {
        await excelOnlineApi.applyOnline(warehouse.id);
      }
      message.success('Đã áp dụng thay đổi sơ đồ kho từ Excel.');
      setPreview(null);
      setUploadedFile(null);
      qc.invalidateQueries({ queryKey: ['excel-link', warehouse.id] });
      onApplied?.();
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer open={open} onClose={onClose} title={`Sơ đồ kho trên Excel – ${warehouse.code}`} width={640}>
      <Space direction="vertical" size={14} style={{ width: '100%' }}>
        <Card size="small" title="Kết nối Microsoft 365 (Excel Online)">
          {!ms?.configured ? (
            <Alert
              type="warning"
              showIcon
              message="Microsoft 365 chưa được cấu hình trong server/.env"
              description="Chức năng Excel Online tạm chưa khả dụng. Bạn vẫn có thể dùng nút Tải tệp Excel về máy và Nạp tệp Excel dự phòng bên dưới."
            />
          ) : ms.connected ? (
            <Space style={{ width: '100%', justifyContent: 'space-between' }}>
              <span>
                Đã kết nối: <strong>{ms.displayName || ms.accountEmail}</strong> ({ms.accountEmail})
              </span>
              <Button
                size="small"
                danger
                onClick={async () => {
                  await excelOnlineApi.ms365Disconnect();
                  qc.invalidateQueries({ queryKey: ['ms365-status'] });
                  message.success('Đã ngắt kết nối Microsoft 365.');
                }}
              >
                Ngắt kết nối
              </Button>
            </Space>
          ) : (
            <Button type="primary" icon={<LinkOutlined />} onClick={onConnectMs365}>
              Liên kết tài khoản Microsoft 365 của bạn
            </Button>
          )}
        </Card>

        <Space wrap>
          <Button
            icon={<DownloadOutlined />}
            onClick={() => excelOnlineApi.download(warehouse.id, warehouse.code).catch((e) => message.error(e.message))}
          >
            Tải tệp Excel về máy (dự phòng)
          </Button>
          {canUpdate && ms?.connected && (
            <>
              <Button type="primary" icon={<CloudUploadOutlined />} loading={busy} onClick={onExportOnline}>
                Xuất lên Excel Online
              </Button>
              {link?.webUrl && (
                <Button icon={<LinkOutlined />} href={link.webUrl} target="_blank">
                  Mở trên Excel Online
                </Button>
              )}
              <Button icon={<CloudDownloadOutlined />} loading={busy} disabled={!link?.itemId} onClick={onPreviewOnline}>
                Lấy thay đổi từ Excel Online
              </Button>
            </>
          )}
          {canUpdate && (
            <Upload accept=".xlsx" showUploadList={false} beforeUpload={onPreviewFile}>
              <Button icon={<UploadOutlined />} loading={busy}>
                Nạp tệp Excel từ máy (so sánh trước/sau)
              </Button>
            </Upload>
          )}
        </Space>

        {preview && (
          <Card
            size="small"
            title={`So sánh trước / sau – ${preview.fileName}`}
            extra={
              <Button type="primary" disabled={!preview.canApply} loading={busy} onClick={onConfirmApply}>
                Xác nhận áp dụng
              </Button>
            }
          >
            <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
              Người sửa cuối: <strong>{preview.lastModifiedBy || '—'}</strong> · Thời điểm: {preview.lastModifiedAt || '—'}
            </Typography.Paragraph>
            {preview.errors?.length > 0 ? (
              <Alert
                type="error"
                showIcon
                message={`Phát hiện ${preview.errors.length} lỗi ràng buộc – không thể áp dụng`}
                description={
                  <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                    {preview.errors.slice(0, 10).map((e, i) => (
                      <li key={i}>[{e.sheet} dòng {e.row}] {e.message}</li>
                    ))}
                  </ul>
                }
              />
            ) : (
              <Descriptions size="small" bordered column={2}>
                <Descriptions.Item label="Khu">{preview.diff.zones.created.length} thêm · {preview.diff.zones.updated.length} sửa</Descriptions.Item>
                <Descriptions.Item label="Kệ">{preview.diff.racks.created.length} thêm · {preview.diff.racks.updated.length} sửa</Descriptions.Item>
                <Descriptions.Item label="Ô">{preview.diff.bins.created.length} thêm · {preview.diff.bins.updated.length} sửa</Descriptions.Item>
                <Descriptions.Item label="Trạng thái"><Tag color="green">Hợp lệ – sẵn sàng áp dụng</Tag></Descriptions.Item>
              </Descriptions>
            )}
          </Card>
        )}
      </Space>
    </Drawer>
  );
}

/** A5: Modal in danh sách kiểm kê (mặc định đếm mù; in SL sổ sách cần quyền STOCKTAKE approve). */
function StocktakeSheetModal({ open, scope, canIncludeBookQty, onClose }) {
  const { message } = App.useApp();
  const [includeBookQty, setIncludeBookQty] = useState(false);
  const [busy, setBusy] = useState(false);

  const exportFile = async (format) => {
    setBusy(true);
    try {
      await layoutApi.stocktakeSheetExport(
        { ...scope, includeBookQty: includeBookQty && canIncludeBookQty ? 'true' : 'false' },
        format,
      );
      message.success(format === 'pdf' ? 'Đã tạo danh sách kiểm kê PDF.' : 'Đã tải danh sách kiểm kê Excel (nhập ngược được).');
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} title="In / Xuất danh sách phục vụ kiểm kê (A5)" onCancel={onClose} footer={<Button onClick={onClose}>Đóng</Button>}>
      <Space direction="vertical" size={14} style={{ width: '100%' }}>
        <Alert
          type="info"
          showIcon
          message="Sắp xếp theo đường đi: Khu → Kệ → Tầng → Ngăn. Mặc định đếm mù (không in SL sổ sách). File Excel xuất ra có thể điền SL thực tế rồi nhập ngược lại vào phiếu kiểm kê."
        />
        {canIncludeBookQty && (
          <Checkbox checked={includeBookQty} onChange={(e) => setIncludeBookQty(e.target.checked)}>
            In kèm số lượng sổ sách (bản in sẽ ghi rõ "Có SL sổ sách")
          </Checkbox>
        )}
        <Space>
          <Button type="primary" icon={<FilePdfOutlined />} loading={busy} onClick={() => exportFile('pdf')}>
            In PDF (kèm QR ô)
          </Button>
          <Button icon={<FileExcelOutlined />} loading={busy} onClick={() => exportFile('xlsx')}>
            Xuất Excel (nhập ngược được)
          </Button>
        </Space>
      </Space>
    </Modal>
  );
}
