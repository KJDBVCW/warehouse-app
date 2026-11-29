import CatalogItemSelect from '../../components/CatalogItemSelect.jsx';
import WarehouseMapView from './WarehouseMapView.jsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Card,
  Checkbox,
  Col,
  Descriptions,
  Divider,
  Drawer,
  Dropdown,
  Form,
  InputNumber,
  Modal,
  Row,
  Segmented,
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
  CheckOutlined,
  CompassOutlined,
  CompressOutlined,
  DeleteOutlined,
  DownloadOutlined,
  ExpandOutlined,
  FileExcelOutlined,
  FilePdfOutlined,
  LeftOutlined,
  LinkOutlined,
  PlusOutlined,
  PrinterOutlined,
  ReloadOutlined,
  RightOutlined,
  SettingOutlined,
  UnorderedListOutlined,
  UploadOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
} from '@ant-design/icons';
import {
  MISA_EXCEL_GUIDE_URL,
  WAREHOUSE_TYPE_COLORS,
  layoutApi,
} from '../../api/layout.js';
import { catalogApi } from '../../api/catalog.js';
import { useCan } from '../../auth/usePermission.js';
import { fmtQty } from '../../components/catalog.jsx';
import WarehouseOpsFlowView from './WarehouseOpsFlowView.jsx';

const cmToM = (cm) => (cm ? `${(cm / 100).toFixed(cm % 100 === 0 ? 0 : 1)}m` : '—');

export default function WarehouseLayoutTab() {
  const { can } = useCan();
  const [params, setParams] = useSearchParams();

  const whParam = Number(params.get('warehouseId')) || null;
  const rackParam = Number(params.get('rackId')) || null;
  const binParam = Number(params.get('binId')) || null;

  const [selectedWhId, setSelectedWhId] = useState(whParam);
  const [selectedRackId, setSelectedRackId] = useState(rackParam);
  const [selectedBinId, setSelectedBinId] = useState(binParam);

  useEffect(() => {
    if (whParam) setSelectedWhId(whParam);
    if (rackParam) setSelectedRackId(rackParam);
    if (binParam) setSelectedBinId(binParam);
  }, [whParam, rackParam, binParam]);

  if (!selectedWhId) {
    return (
      <FactorySitePlanLevel1
        canUpload={can('CAT_WAREHOUSE', 'update')}
        canViewReport={can('REPORT', 'view')}
        onSelectWarehouse={(whId) => {
          setSelectedWhId(whId);
          setSelectedRackId(null);
          setParams({ warehouseId: String(whId) });
        }}
      />
    );
  }

  return (
    <WarehouseFloorPlanLevel2
      warehouseId={selectedWhId}
      selectedRackId={selectedRackId}
      selectedBinId={selectedBinId}
      onBack={() => {
        setSelectedWhId(null);
        setSelectedRackId(null);
        setSelectedBinId(null);
        setParams({});
      }}
      onSelectRack={(rkId) => setSelectedRackId(rkId)}
      onSelectBin={(bid) => setSelectedBinId(bid)}
    />
  );
}

// =========================================================================
// Cấp 1 – GĐ6D Phần 1: Sơ đồ tổng quan khuôn viên nhà máy (chỉ xem, tải Excel 1 m/ô)
// =========================================================================

function FactorySitePlanLevel1({ canUpload, canViewReport, onSelectWarehouse }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const overview = useQuery({ queryKey: ['layout-overview'], queryFn: layoutApi.overview });
  const data = overview.data;

  const [factoryExcelOpen, setFactoryExcelOpen] = useState(false);

  const site = data?.site;
  const whList = (data?.warehouses ?? []).map((w) => ({ ...w, warehouseId: w.id }));
  const placedWhs = whList.filter((w) => w.siteXCm != null && w.siteYCm != null);
  const unplacedWhs = whList.filter((w) => w.siteXCm == null || w.siteYCm == null);

  const siteLen = site?.lengthCm || 10000;
  const siteWid = site?.widthCm || 6000;
  const PAD = 48;
  const MAX_W = 860;
  const scale = MAX_W / Math.max(siteLen, 1000);
  const innerW = Math.round(siteLen * scale);
  const innerH = Math.round(siteWid * scale);
  const svgW = innerW + PAD * 2;
  const svgH = innerH + PAD * 2;

  const scaleBarCm = siteLen >= 5000 ? 1000 : 500;
  const scaleBarPx = Math.max(36, Math.round(scaleBarCm * scale));

  return (
    <Card
      size="small"
      style={{ background: '#fff' }}
      title="Sơ đồ tổng quan khuôn viên nhà máy"
      extra={
        <Space wrap>
          {canViewReport && (
            <Button size="small" icon={<UnorderedListOutlined />} onClick={() => navigate('/reports?tab=by-location')}>
              Danh sách hàng
            </Button>
          )}
          {canUpload && (
            <Button type="primary" size="small" icon={<FileExcelOutlined />} onClick={() => setFactoryExcelOpen(true)}>
              Vẽ khuôn viên Excel & Tải lên (1 m/ô)
            </Button>
          )}
          <Button size="small" icon={<ReloadOutlined />} onClick={() => overview.refetch()} loading={overview.isFetching}>
            Làm mới
          </Button>
        </Space>
      }
    >
      <Row gutter={16}>
        <Col xs={24} lg={unplacedWhs.length > 0 ? 18 : 24}>
          <div style={{ overflowX: 'auto', border: '1px solid #f0f0f0', borderRadius: 10, padding: 12, background: '#fff' }}>
            {/* Thanh hướng Bắc + thước tỷ lệ (Điểm nhỏ 1 GĐ6B: không vẽ nhãn cổng cố định ở mép trên) */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <Tag icon={<CompassOutlined />} color="geekblue">
                Hướng Bắc ↑
              </Tag>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#595959' }}>
                <div style={{ width: scaleBarPx, height: 6, borderLeft: '2px solid #262626', borderRight: '2px solid #262626', borderBottom: '2px solid #262626' }} />
                <span>{cmToM(scaleBarCm)} ({cmToM(siteLen)} × {cmToM(siteWid)})</span>
              </div>
            </div>

            <svg
              viewBox={`0 0 ${svgW} ${svgH}`}
              style={{ width: '100%', maxHeight: 540, userSelect: 'none', background: '#fff', display: 'block' }}
            >
              {/* Khung khuôn viên */}
              <rect x={PAD} y={PAD} width={innerW} height={innerH} fill="#ffffff" stroke="#262626" strokeWidth={2.5} rx={6} />

              {/* Cổng vẽ đúng mép biên theo wall & offsetCm từ tệp Excel */}
              {(site?.gates ?? []).map((g, idx) => {
                const off = g.offsetCm * scale;
                const w = Math.max(28, g.widthCm * scale);
                let gx = PAD + off;
                let gy = PAD - 12;
                let gw = w;
                let gh = 18;
                const isVertical = g.wall === 'left' || g.wall === 'right';
                if (g.wall === 'bottom') {
                  gy = PAD + innerH - 6;
                } else if (g.wall === 'left') {
                  gx = PAD - 12;
                  gy = PAD + off;
                  gw = 18;
                  gh = w;
                } else if (g.wall === 'right') {
                  gx = PAD + innerW - 6;
                  gy = PAD + off;
                  gw = 18;
                  gh = w;
                }
                const cx = gx + gw / 2;
                const cy = gy + gh / 2;
                return (
                  <g key={`gate-${idx}`}>
                    <rect x={gx} y={gy} width={gw} height={gh} fill="#262626" rx={3} />
                    <text
                      x={cx}
                      y={cy + 3}
                      textAnchor="middle"
                      fontSize={9}
                      fill="#fff"
                      fontWeight={700}
                      transform={isVertical ? `rotate(-90 ${cx} ${cy})` : undefined}
                    >
                      {g.label}
                    </text>
                  </g>
                );
              })}

              {/* Đường nội bộ */}
              {(site?.roads ?? []).map((rd, idx) => {
                const x = PAD + rd.xCm * scale;
                const y = PAD + rd.yCm * scale;
                const w = rd.lengthCm * scale;
                const h = rd.widthCm * scale;
                return (
                  <g key={`road-${idx}`}>
                    <rect x={x} y={y} width={w} height={h} fill="#e8e8e8" stroke="#bfbfbf" strokeWidth={1.5} />
                    <text x={x + w / 2} y={y + h / 2 + 4} textAnchor="middle" fontSize={10} fill="#595959" fontWeight={600}>
                      {rd.label}
                    </text>
                  </g>
                );
              })}

              {/* Công trình không chứa hàng (xưởng, bãi xe/container, công trình khác) */}
              {(site?.structures ?? []).map((st, idx) => {
                const x = PAD + st.xCm * scale;
                const y = PAD + st.yCm * scale;
                const w = st.lengthCm * scale;
                const h = st.widthCm * scale;
                return (
                  <g key={`struct-${idx}`}>
                    <rect
                      x={x}
                      y={y}
                      width={w}
                      height={h}
                      fill="#f5f5f5"
                      stroke="#8c8c8c"
                      strokeDasharray="6 4"
                      strokeWidth={1.5}
                      rx={4}
                    />
                    <text x={x + w / 2} y={y + h / 2 + 4} textAnchor="middle" fontSize={11} fill="#595959" fontWeight={600}>
                      {st.label}
                    </text>
                  </g>
                );
              })}

              {/* Các khối kho đặt theo tọa độ tệp Excel */}
              {placedWhs.map((w) => {
                const rot = w.siteRotation === 90 ? 90 : 0;
                const fpW = rot === 90 ? w.siteWidthCm : w.siteLengthCm;
                const fpH = rot === 90 ? w.siteLengthCm : w.siteWidthCm;
                const x = PAD + w.siteXCm * scale;
                const y = PAD + w.siteYCm * scale;
                const pw = Math.max(40, fpW * scale);
                const ph = Math.max(36, fpH * scale);
                const color = w.displayColor || WAREHOUSE_TYPE_COLORS[w.type] || '#1677ff';
                const hasAlert = w.expiredLotBins > 0 || w.wrongConditionBins > 0 || w.quarantineLotBins > 0 || w.openReplenishmentCount > 0;
                const barW = Math.max(20, pw - 16);

                return (
                  <g
                    key={`wh-${w.warehouseId}`}
                    style={{ cursor: 'pointer' }}
                    onClick={() => onSelectWarehouse(w.warehouseId)}
                  >
                    <title>{`${w.code} – ${w.name} (${w.usagePct ?? 0}% · ${w.totalBins} ô)`}</title>
                    <rect x={x} y={y + 4} width={pw} height={ph} fill="#00000033" rx={8} />
                    <rect x={x} y={y} width={pw} height={ph} fill={color} stroke="#ffffff" strokeWidth={2} rx={8} />
                    <text x={x + 8} y={y + 18} fontSize={12} fontWeight={700} fill="#fff">
                      {w.code}
                    </text>
                    {ph >= 54 && (
                      <text x={x + 8} y={y + 33} fontSize={10} fill="#ffffffeb">
                        {w.name.slice(0, Math.max(10, Math.floor(pw / 6.5)))}
                      </text>
                    )}
                    {ph >= 46 && (
                      <>
                        <rect x={x + 8} y={y + ph - 16} width={barW} height={6} fill="#ffffff44" rx={3} />
                        <rect x={x + 8} y={y + ph - 16} width={Math.round((barW * (w.usagePct ?? 0)) / 100)} height={6} fill="#fff" rx={3} />
                        <text x={x + pw - 8} y={y + ph - 20} textAnchor="end" fontSize={10} fontWeight={700} fill="#fff">
                          {w.usagePct ?? 0}% ({w.totalBins} ô)
                        </text>
                      </>
                    )}
                    {hasAlert && (
                      <g>
                        <circle cx={x + pw - 12} cy={y + 12} r={8} fill="#faad14" stroke="#fff" strokeWidth={1.5} />
                        <text x={x + pw - 12} y={y + 16} textAnchor="middle" fontSize={11} fontWeight={800} fill="#000">
                          !
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Chú giải loại kho */}
          <div style={{ marginTop: 12, padding: '8px 14px', borderRadius: 10, background: '#fafafa', border: '1px solid #f0f0f0', display: 'flex', flexWrap: 'wrap', gap: 14 }}>
            {(data?.warehouseTypeLegend ?? []).map((t) => (
              <Space key={t.type} size={6}>
                <span style={{ display: 'inline-block', width: 12, height: 12, borderRadius: 3, background: t.color }} />
                <Typography.Text style={{ fontSize: 12 }}>
                  <strong>{t.label}</strong> ({t.totalBins} ô · {t.usagePct}%)
                </Typography.Text>
              </Space>
            ))}
          </div>
        </Col>

        {/* Khay "Chưa xếp vị trí" (chỉ xem & mở kho / danh sách hàng) */}
        {unplacedWhs.length > 0 && (
          <Col xs={24} lg={6}>
            <Card size="small" title={`Chưa xếp vị trí (${unplacedWhs.length})`} style={{ marginBottom: 12 }}>
              <Space direction="vertical" style={{ width: '100%' }}>
                {unplacedWhs.map((w) => (
                  <div
                    key={w.warehouseId}
                    style={{
                      padding: '8px 10px',
                      borderRadius: 8,
                      borderLeft: `5px solid ${w.displayColor}`,
                      background: '#fafafa',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    <div style={{ cursor: 'pointer' }} onClick={() => onSelectWarehouse(w.warehouseId)}>
                      <div style={{ fontWeight: 700, fontSize: 13 }}>{w.code}</div>
                      <div style={{ fontSize: 11, color: '#595959' }}>
                        {w.name} · {w.usagePct}% ({w.totalBins} ô)
                      </div>
                    </div>
                    <Space size={4}>
                      {canViewReport && (
                        <Tooltip title="Danh sách hàng của kho">
                          <Button
                            size="small"
                            icon={<UnorderedListOutlined />}
                            onClick={() => navigate(`/reports?tab=by-location&warehouseIds=${w.warehouseId}`)}
                          />
                        </Tooltip>
                      )}
                      <Button size="small" onClick={() => onSelectWarehouse(w.warehouseId)}>
                        Mở
                      </Button>
                    </Space>
                  </div>
                ))}
              </Space>
            </Card>
          </Col>
        )}
      </Row>

      {factoryExcelOpen && (
        <FactoryExcelUploadDrawer
          currentOverview={data}
          onClose={() => setFactoryExcelOpen(false)}
          onApplied={() => {
            setFactoryExcelOpen(false);
            queryClient.invalidateQueries({ queryKey: ['layout-overview'] });
          }}
        />
      )}
    </Card>
  );
}

// =========================================================================
// Drawer tải lên Excel khuôn viên nhà máy (1 m/ô) – Phần 1 mục 2
// =========================================================================

function FactoryExcelUploadDrawer({ currentOverview, onClose, onApplied }) {
  const { message } = App.useApp();
  const uploadsQ = useQuery({
    queryKey: ['factory-excel-uploads'],
    queryFn: layoutApi.listFactoryExcelUploads,
  });

  const [uploading, setUploading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState(null);

  const handleFile = async (file) => {
    setUploading(true);
    try {
      const res = await layoutApi.uploadFactoryExcel(file);
      setResult(res);
      uploadsQ.refetch();
      if (res.canConfirm) message.success('Tệp Excel khuôn viên hợp lệ. Xem trước thay đổi và bấm Xác nhận để áp dụng.');
      else message.error(`Tệp có ${res.errors.length} lỗi và đã bị từ chối (tệp gốc đã lưu vào lịch sử).`);
    } catch (err) {
      message.error(err.message);
    } finally {
      setUploading(false);
    }
    return false;
  };

  const confirmApply = async () => {
    if (!result?.importId) return;
    setConfirming(true);
    try {
      await layoutApi.confirmFactoryExcelUpload(result.importId);
      message.success('Đã áp dụng sơ đồ khuôn viên nhà máy từ tệp Excel.');
      onApplied?.();
    } catch (err) {
      message.error(err.message);
    } finally {
      setConfirming(false);
    }
  };

  return (
    <Drawer open width={820} title="Vẽ sơ đồ khuôn viên nhà máy bằng Excel & Tải lên (1 m/ô)" onClose={onClose} destroyOnClose>
      <Space direction="vertical" size={14} style={{ width: '100%' }}>
        <Space wrap>
          <Button
            icon={<DownloadOutlined />}
            onClick={() => layoutApi.downloadFactoryExcelTemplate().catch((e) => message.error(e.message))}
          >
            Tải tệp mẫu khuôn viên (kèm hướng dẫn)
          </Button>
          <Upload beforeUpload={handleFile} showUploadList={false} accept=".xlsx">
            <Button type="primary" icon={<UploadOutlined />} loading={uploading}>
              Tải lên tệp Excel (.xlsx)
            </Button>
          </Upload>
        </Space>

        <Alert
          type="info"
          showIcon
          message="Quy ước sheet Khuôn viên (1 ô = 1 m): D1 = Dài (m), F1 = Rộng (m). Gộp ô và ghi: KHO:<mã kho>, CONG:<tên> (đặt ở mép biên), DUONG <bề rộng m>, XUONG:<tên>, BAI:<tên>, KHAC:<tên>. Mã kho phải có sẵn trong danh mục kho."
        />

        {result && !result.canConfirm && (
          <Card size="small" title={<span style={{ color: '#cf1322' }}>Lỗi kiểm tra tệp ({result.errors.length}) – chưa ghi gì vào CSDL</span>}>
            <Table
              rowKey={(_, i) => i}
              size="small"
              pagination={{ pageSize: 8 }}
              dataSource={result.errors}
              columns={[
                { title: 'Địa chỉ ô', dataIndex: 'address', width: 150, render: (v) => <Tag color="red">{v}</Tag> },
                { title: 'Mô tả lỗi', dataIndex: 'message' },
              ]}
            />
          </Card>
        )}

        {result && result.canConfirm && (
          <Card
            size="small"
            title="Xem trước thay đổi khuôn viên trước khi xác nhận"
            extra={
              <Button type="primary" icon={<CheckOutlined />} loading={confirming} onClick={confirmApply}>
                Xác nhận áp dụng sơ đồ khuôn viên
              </Button>
            }
          >
            <Descriptions size="small" bordered column={2} style={{ marginBottom: 12 }}>
              <Descriptions.Item label="Kích thước khuôn viên">
                {cmToM(result.diff?.siteDimensions?.before?.lengthCm)}×{cmToM(result.diff?.siteDimensions?.before?.widthCm)} →{' '}
                <strong>
                  {cmToM(result.diff?.siteDimensions?.after?.lengthCm)}×{cmToM(result.diff?.siteDimensions?.after?.widthCm)}
                </strong>
              </Descriptions.Item>
              <Descriptions.Item label="Kho trên bản vẽ">
                {result.diff?.warehousesCount} kho ({(result.diff?.placedWarehouseCodes ?? []).join(', ') || '—'})
              </Descriptions.Item>
              <Descriptions.Item label="Cổng / Đường / Công trình">
                {result.diff?.gatesCount} cổng · {result.diff?.roadsCount} đường · {result.diff?.structuresCount} công trình
              </Descriptions.Item>
              <Descriptions.Item label="Kho chưa xếp vị trí">
                {(result.diff?.unplacedWarehouseCodes ?? []).join(', ') || 'Không có'}
              </Descriptions.Item>
            </Descriptions>

            <Row gutter={12}>
              <Col span={12}>
                <Typography.Text strong>Khuôn viên hiện tại</Typography.Text>
                <MiniFactorySvg
                  siteLengthCm={currentOverview?.site?.lengthCm}
                  siteWidthCm={currentOverview?.site?.widthCm}
                  warehouses={currentOverview?.placedWarehouses ?? []}
                  roads={currentOverview?.site?.roads ?? []}
                  structures={currentOverview?.site?.structures ?? []}
                />
              </Col>
              <Col span={12}>
                <Typography.Text strong>Khuôn viên mới</Typography.Text>
                <MiniFactorySvg
                  siteLengthCm={result.previewLayout?.siteLengthCm}
                  siteWidthCm={result.previewLayout?.siteWidthCm}
                  warehouses={result.previewLayout?.warehouses ?? []}
                  roads={result.previewLayout?.roads ?? []}
                  structures={result.previewLayout?.structures ?? []}
                />
              </Col>
            </Row>
          </Card>
        )}

        <Typography.Title level={5} style={{ margin: 0 }}>
          Lịch sử các lần tải tệp Excel khuôn viên (lưu mọi lần, kể cả bị từ chối)
        </Typography.Title>
        <Table
          rowKey="id"
          size="small"
          loading={uploadsQ.isLoading}
          dataSource={uploadsQ.data ?? []}
          pagination={{ pageSize: 6 }}
          columns={[
            { title: 'Tệp', dataIndex: 'fileName' },
            { title: 'Người tải', dataIndex: 'uploadedByName', width: 140 },
            { title: 'Thời điểm', dataIndex: 'uploadedAt', width: 150, render: (v) => v?.slice(0, 16).replace('T', ' ') },
            {
              title: 'Trạng thái',
              dataIndex: 'status',
              width: 110,
              render: (s) => (
                <Tag color={s === 'applied' ? 'green' : s === 'rejected' ? 'red' : 'blue'}>
                  {s === 'applied' ? 'Đã áp dụng' : s === 'rejected' ? 'Bị từ chối' : 'Xem trước'}
                </Tag>
              ),
            },
            {
              title: '',
              key: 'dl',
              width: 90,
              render: (_, r) => (
                <Button
                  size="small"
                  icon={<DownloadOutlined />}
                  onClick={() => layoutApi.downloadFactoryExcelUpload(r.id, r.fileName).catch((e) => message.error(e.message))}
                >
                  Tải lại
                </Button>
              ),
            },
          ]}
        />
      </Space>
    </Drawer>
  );
}

function MiniFactorySvg({ siteLengthCm, siteWidthCm, warehouses = [], roads = [], structures = [] }) {
  const w = siteLengthCm || 6000;
  const h = siteWidthCm || 4000;
  const sc = 320 / Math.max(w, 1000);
  const sw = Math.round(w * sc) + 12;
  const sh = Math.round(h * sc) + 12;
  return (
    <svg viewBox={`0 0 ${sw} ${sh}`} style={{ width: '100%', maxHeight: 200, border: '1px solid #d9d9d9', borderRadius: 6, marginTop: 4, background: '#fff' }}>
      <rect x={6} y={6} width={sw - 12} height={sh - 12} fill="#fff" stroke="#595959" strokeWidth={1.5} />
      {roads.map((rd, i) => (
        <rect key={`mr-${i}`} x={6 + (rd.xCm ?? 0) * sc} y={6 + (rd.yCm ?? 0) * sc} width={(rd.lengthCm ?? 0) * sc} height={(rd.widthCm ?? 0) * sc} fill="#e8e8e8" />
      ))}
      {structures.map((st, i) => (
        <rect key={`ms-${i}`} x={6 + (st.xCm ?? 0) * sc} y={6 + (st.yCm ?? 0) * sc} width={(st.lengthCm ?? 0) * sc} height={(st.widthCm ?? 0) * sc} fill="#f5f5f5" stroke="#8c8c8c" strokeDasharray="3 2" />
      ))}
      {warehouses.map((wh, i) => (
        <rect
          key={`mw-${i}`}
          x={6 + (wh.siteXCm ?? 0) * sc}
          y={6 + (wh.siteYCm ?? 0) * sc}
          width={(wh.siteFootprintW ?? wh.siteLengthCm ?? 1000) * sc}
          height={(wh.siteFootprintH ?? wh.siteWidthCm ?? 1000) * sc}
          fill={wh.displayColor || '#1677ff'}
          rx={2}
        />
      ))}
    </svg>
  );
}

// =========================================================================
// Cấp 2 (Mặt bằng kho – chỉ xem, tải Excel 50 cm/ô) → Cấp 3 (Planogram) → Cấp 4
// =========================================================================

function WarehouseFloorPlanLevel2({ warehouseId, selectedRackId, selectedBinId, onBack, onSelectRack, onSelectBin }) {
  const { can } = useCan();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [viewMode, setViewMode] = useState('flow'); // 'flow' (mặc định trực quan) | 'floorplan' (mặt bằng Excel)
  const [pogEditorBinId, setPogEditorBinId] = useState(null);
  const [itemId, setItemId] = useState(undefined);
  const [expiredOnly, setExpiredOnly] = useState(false);
  const [wrongConditionOnly, setWrongConditionOnly] = useState(false);
  const [zoom, setZoom] = useState(1);

  const [genOpen, setGenOpen] = useState(false);
  const [excelOpen, setExcelOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);

  const fpQ = useQuery({
    queryKey: ['layout-floor', warehouseId, itemId, expiredOnly, wrongConditionOnly],
    queryFn: () =>
      layoutApi.floorPlan(warehouseId, {
        itemId,
        expiredOnly: expiredOnly ? 'true' : undefined,
        wrongConditionOnly: wrongConditionOnly ? 'true' : undefined,
      }),
  });

  const fp = fpQ.data;
  const wh = fp?.warehouse;
  const canViewReport = can('REPORT', 'view');
  const selectedRack = useMemo(
    () => (fp?.racks ?? []).find((r) => r.id === selectedRackId) ?? null,
    [fp?.racks, selectedRackId],
  );

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['layout-floor', warehouseId] });
    queryClient.invalidateQueries({ queryKey: ['layout-overview'] });
    queryClient.invalidateQueries({ queryKey: ['layout-bin'] });
  };

  const hasValidFloorPlan = !!(
    wh?.lengthCm &&
    wh?.widthCm &&
    wh.lengthCm >= 100 &&
    wh.widthCm >= 100 &&
    ((fp?.zones ?? []).some((z) => z.xCm != null && (z.lengthCm ?? 0) > 0) || (fp?.racks ?? []).length > 0)
  );

  const setupMenuItems = [
    can('CAT_WAREHOUSE', 'update') && {
      key: 'excel',
      icon: <FileExcelOutlined />,
      label: 'Vẽ & tải sơ đồ kho bằng Excel (50 cm/ô)',
      onClick: () => setExcelOpen(true),
    },
    can('CAT_WAREHOUSE', 'update') && {
      key: 'gen',
      icon: <AppstoreAddOutlined />,
      label: 'Tự sinh sơ đồ mẫu ra Excel',
      onClick: () => setGenOpen(true),
    },
    can('STOCKTAKE', 'view') && {
      key: 'sheet',
      icon: <PrinterOutlined />,
      label: 'In danh sách kiểm kê theo đường đi',
      onClick: () => setSheetOpen(true),
    },
  ].filter(Boolean);

  const whLen = wh?.lengthCm || 2000;
  const whWid = wh?.widthCm || 1200;
  const PAD = 38;
  const BASE_W = 840;
  const scale = (BASE_W / Math.max(whLen, 400)) * zoom;
  const innerW = Math.round(whLen * scale);
  const innerH = Math.round(whWid * scale);
  const svgW = innerW + PAD * 2;
  const svgH = innerH + PAD * 2;
  const INSET = 2;

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      <Card
        size="small"
        style={{ background: '#fff' }}
        title={
          <Space wrap>
            <Button size="small" icon={<ArrowLeftOutlined />} onClick={onBack}>
              Tổng quan nhà máy
            </Button>
            <Tag color={wh?.displayColor}>{wh?.typeLabel}</Tag>
            <strong>
              {wh?.code} – {wh?.name}
            </strong>
            {wh?.lengthCm >= 100 && wh?.widthCm >= 100 && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                ({cmToM(wh?.lengthCm)} × {cmToM(wh?.widthCm)})
              </Typography.Text>
            )}
          </Space>
        }
        extra={
          <Space wrap>
            {wh && <Button size="small" icon={<CompassOutlined />} onClick={() => setMapOpen(true)}>Sơ đồ nền</Button>}
            <Segmented
              size="small"
              value={viewMode}
              onChange={setViewMode}
              options={[
                { value: 'flow', label: 'Luồng kho & Tác vụ' },
                { value: 'floorplan', label: 'Mặt bằng tỷ lệ (Excel)' },
              ]}
            />
            {canViewReport && wh && (
              <Button
                size="small"
                icon={<UnorderedListOutlined />}
                onClick={() => navigate(`/reports?tab=by-location&warehouseIds=${wh.id}`)}
              >
                Danh sách hàng
              </Button>
            )}
            {setupMenuItems.length > 0 && (
              <Dropdown menu={{ items: setupMenuItems }} trigger={['click']}>
                <Button size="small" icon={<SettingOutlined />}>
                  Thiết lập & In
                </Button>
              </Dropdown>
            )}
            {viewMode === 'floorplan' && hasValidFloorPlan && (
              <>
                <Button size="small" icon={<ZoomOutOutlined />} onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.2).toFixed(1))))} />
                <Button size="small" icon={<ZoomInOutlined />} onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.2).toFixed(1))))} />
              </>
            )}
            <Button size="small" icon={<ReloadOutlined />} onClick={refresh} loading={fpQ.isFetching} />
          </Space>
        }
      >
        {viewMode === 'flow' ? (
          <WarehouseOpsFlowView
            fp={fp}
            selectedBinId={selectedBinId}
            selectedRackId={selectedRackId}
            onSelectBin={onSelectBin}
            onSelectRack={onSelectRack}
            onOpenPogEditor={(bid) => setPogEditorBinId(bid)}
            onChanged={refresh}
          />
        ) : !hasValidFloorPlan ? (
          <Alert
            type="info"
            showIcon
            message="Kho này chưa có bản vẽ mặt bằng tỷ lệ Excel (50 cm/ô)"
            description="Để xem bản vẽ kích thước mét thật, hãy tải mẫu Excel sơ đồ kho lên ở mục Thiết lập & In. Trong lúc chưa vẽ Excel, chế độ 'Luồng kho & Tác vụ' vẫn hiển thị đầy đủ Khu, Kệ, Ô và tồn kho."
            action={
              <Space>
                <Button size="small" type="primary" onClick={() => setViewMode('flow')}>
                  Về Luồng kho & Tác vụ
                </Button>
                {can('CAT_WAREHOUSE', 'update') && (
                  <Button size="small" icon={<FileExcelOutlined />} onClick={() => setExcelOpen(true)}>
                    Vẽ & tải sơ đồ Excel
                  </Button>
                )}
              </Space>
            }
          />
        ) : (
          <>
        {/* Bộ lọc A3 & Phần E + lối tắt Danh sách hàng theo từng khu */}
        <Space wrap style={{ marginBottom: 12 }}>
          <CatalogItemSelect
            allowClear
            placeholder="Lọc / tô sáng theo mặt hàng"
            style={{ width: 260 }}
            value={itemId}
            onChange={setItemId}
          />
          <Checkbox title="Chọn chỉ tô ô có lô hết hạn" checked={expiredOnly} onChange={(e) => setExpiredOnly(e.target.checked)}>
            Chỉ tô ô có lô hết hạn
          </Checkbox>
          <Checkbox title="Chọn hàng đang để sai ĐK bảo quản" checked={wrongConditionOnly} onChange={(e) => setWrongConditionOnly(e.target.checked)}>
            Hàng đang để sai ĐK bảo quản
          </Checkbox>
          {fp?.highlightedBinIds?.length > 0 && <Tag color="gold">Khớp {fp.highlightedBinIds.length} ô</Tag>}
          {canViewReport && (fp?.zones?.length ?? 0) > 0 && (
            <>
              <Divider type="vertical" />
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                Danh sách hàng theo khu:
              </Typography.Text>
              {(fp?.zones ?? []).map((z) => (
                <Button
                  key={z.id}
                  size="small"
                  icon={<UnorderedListOutlined />}
                  onClick={() => navigate(`/reports?tab=by-location&warehouseIds=${wh.id}&zoneId=${z.id}`)}
                >
                  Khu {z.code}
                </Button>
              ))}
            </>
          )}
        </Space>

        {/* Mặt bằng kho tỷ lệ thật */}
        <div style={{ overflowX: 'auto', border: '1px solid #f0f0f0', borderRadius: 10, padding: 10, background: '#fff' }}>
          <svg viewBox={`0 0 ${svgW} ${svgH}`} style={{ width: '100%', maxHeight: 520, display: 'block', background: '#fff' }}>
            <rect x={PAD} y={PAD} width={innerW} height={innerH} fill="#ffffff" stroke="#262626" strokeWidth={2.5} rx={4} />

            {/* Cửa nhập / xuất trên mép tường */}
            {(wh?.doors ?? []).map((d, idx) => {
              const off = d.offsetCm * scale;
              const w = Math.max(24, d.widthCm * scale);
              let x = PAD + off;
              let y = PAD - 10;
              let rw = w;
              let rh = 14;
              if (d.wall === 'bottom') y = PAD + innerH - 4;
              else if (d.wall === 'left') {
                x = PAD - 10;
                y = PAD + off;
                rw = 14;
                rh = w;
              } else if (d.wall === 'right') {
                x = PAD + innerW - 4;
                y = PAD + off;
                rw = 14;
                rh = w;
              }
              return (
                <g key={`door-${idx}`}>
                  <rect x={x} y={y} width={rw} height={rh} fill={d.type === 'out' ? '#cf1322' : '#389e0d'} rx={3} />
                  <text x={x + rw / 2} y={y + rh / 2 + 3} textAnchor="middle" fontSize={8} fill="#fff" fontWeight={700}>
                    {d.type === 'out' ? 'CỬA XUẤT' : 'CỬA NHẬP'}
                  </text>
                </g>
              );
            })}

            {/* Khu */}
            {(fp?.zones ?? [])
              .filter((z) => z.xCm != null && z.lengthCm != null)
              .map((z) => {
                const x = PAD + INSET + Math.round(z.xCm * scale);
                const y = PAD + INSET + Math.round(z.yCm * scale);
                const w = Math.max(8, Math.min(innerW - INSET * 2 - (x - PAD - INSET), Math.round(z.lengthCm * scale)));
                const h = Math.max(8, Math.min(innerH - INSET * 2 - (y - PAD - INSET), Math.round(z.widthCm * scale)));
                return (
                  <g key={`z-${z.id}`}>
                    <rect x={x} y={y} width={w} height={h} fill={z.displayColor} fillOpacity={0.14} stroke={z.displayColor} strokeWidth={1.5} strokeDasharray="5 3" rx={4} />
                    <text x={x + 6} y={y + 13} fontSize={10} fontWeight={700} fill="#262626">
                      Khu {z.code} ({z.typeLabel})
                    </text>
                  </g>
                );
              })}

            {/* Lối đi */}
            {(wh?.aisles ?? []).map((a, idx) => {
              const x = PAD + INSET + Math.round((a.xCm ?? 0) * scale);
              const y = PAD + INSET + Math.round((a.yCm ?? 0) * scale);
              const w = Math.max(6, Math.min(innerW - INSET * 2 - (x - PAD - INSET), Math.round((a.lengthCm ?? 100) * scale)));
              const h = Math.max(6, Math.min(innerH - INSET * 2 - (y - PAD - INSET), Math.round((a.widthCm ?? 100) * scale)));
              return (
                <g key={`aisle-${idx}`}>
                  <rect x={x} y={y} width={w} height={h} fill="#e8e8e8" stroke="#bfbfbf" strokeWidth={1} />
                  {w >= 34 && h >= 14 && (
                    <text x={x + w / 2} y={y + h / 2 + 3} textAnchor="middle" fontSize={9} fill="#595959">
                      Lối đi {cmToM(Math.min(a.lengthCm ?? 100, a.widthCm ?? 100))}
                    </text>
                  )}
                </g>
              );
            })}

            {/* Kệ tô màu theo mức đầy */}
            {(fp?.racks ?? []).map((r) => {
              const rx = PAD + INSET + Math.round(r.xCm * scale);
              const ry = PAD + INSET + Math.round(r.yCm * scale);
              const maxW = innerW - INSET * 2 - (rx - PAD - INSET);
              const maxH = innerH - INSET * 2 - (ry - PAD - INSET);
              const rw = Math.max(18, Math.min(maxW, Math.round(r.footprintW * scale)));
              const rh = Math.max(16, Math.min(maxH, Math.round(r.footprintH * scale)));
              const isSelected = r.id === selectedRackId;
              const isHl = r.highlighted;
              const hasAlert = r.alerts?.hasAnyAlert;

              return (
                <g key={`rk-${r.id}`} style={{ cursor: 'pointer' }} onClick={() => onSelectRack(r.id)}>
                  <title>
                    {`Kệ ${r.code} (Khu ${r.zoneCode}) – ${r.levels} tầng × ${r.baysPerLevel} ngăn – Đầy ${r.fillPct}% (${r.usedBins}/${r.totalSlots} ô)`}
                    {r.alerts?.expiredCount ? ` | ${r.alerts.expiredCount} ô hết hạn` : ''}
                    {r.alerts?.wrongConditionCount ? ` | ${r.alerts.wrongConditionCount} ô sai ĐK` : ''}
                    {r.alerts?.openReplenishmentCount ? ` | ${r.alerts.openReplenishmentCount} việc bổ sung` : ''}
                  </title>
                  <rect
                    x={rx}
                    y={ry}
                    width={rw}
                    height={rh}
                    fill={r.statusColor}
                    stroke={isSelected ? '#cf1322' : isHl ? '#faad14' : r.statusBorder}
                    strokeWidth={isSelected ? 3 : isHl ? 2.5 : 1.5}
                    rx={4}
                  />
                  {hasAlert && rw > 22 && rh > 20 && (
                    <rect
                      x={rx + 2}
                      y={ry + 2}
                      width={rw - 4}
                      height={rh - 4}
                      fill="none"
                      stroke="#cf1322"
                      strokeWidth={1.2}
                      strokeDasharray="3 2"
                      rx={3}
                    />
                  )}
                  <text x={rx + rw / 2} y={ry + Math.min(14, rh / 2 + 3)} textAnchor="middle" fontSize={10} fontWeight={700} fill="#1f1f1f">
                    {r.code}
                  </text>
                  {rh >= 28 && rw >= 48 && (
                    <text x={rx + rw / 2} y={ry + rh - 5} textAnchor="middle" fontSize={9} fill="#262626">
                      {r.levels}×{r.baysPerLevel} · {r.fillPct}%
                    </text>
                  )}
                  {hasAlert && (
                    <g>
                      <circle cx={rx + rw - 7} cy={ry + 7} r={6} fill="#cf1322" stroke="#fff" strokeWidth={1} />
                      <text x={rx + rw - 7} y={ry + 10} textAnchor="middle" fontSize={8} fontWeight={800} fill="#fff">
                        !
                      </text>
                    </g>
                  )}
                </g>
              );
            })}

            {/* Ô sàn */}
            {(fp?.floorBins ?? [])
              .filter((fb) => fb.xCm != null && fb.widthCm != null)
              .map((fb) => {
                const fx = PAD + INSET + Math.round(fb.xCm * scale);
                const fy = PAD + INSET + Math.round(fb.yCm * scale);
                const fw = Math.max(16, Math.min(innerW - INSET * 2 - (fx - PAD - INSET), Math.round(fb.widthCm * scale)));
                const fh = Math.max(16, Math.min(innerH - INSET * 2 - (fy - PAD - INSET), Math.round(fb.depthCm * scale)));
                return (
                  <g key={`fb-${fb.id}`} style={{ cursor: 'pointer' }} onClick={() => onSelectBin(fb.id)}>
                    <rect x={fx} y={fy} width={fw} height={fh} fill={fb.statusColor} stroke={fb.highlighted ? '#faad14' : fb.statusBorder} strokeWidth={fb.highlighted ? 2.5 : 1.5} rx={3} />
                    <text x={fx + fw / 2} y={fy + fh / 2 + 3} textAnchor="middle" fontSize={9} fontWeight={600} fill="#262626">
                      {fb.code}
                    </text>
                  </g>
                );
              })}
          </svg>
        </div>

        {/* Chú giải mức đầy kệ */}
        <div style={{ marginTop: 10, padding: '8px 14px', borderRadius: 10, background: '#fafafa', border: '1px solid #f0f0f0', display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'center' }}>
          <Typography.Text strong style={{ fontSize: 12 }}>Mức đầy kệ:</Typography.Text>
          {(fp?.rackFillLegend ?? []).map((it) => (
            <Space key={it.key} size={5}>
              <span style={{ display: 'inline-block', width: 12, height: 12, borderRadius: 3, background: it.color, border: `1px solid ${it.border}` }} />
              <Typography.Text style={{ fontSize: 12 }}>{it.label}</Typography.Text>
            </Space>
          ))}
          <Divider type="vertical" />
          <Space size={5}>
            <span style={{ display: 'inline-flex', width: 14, height: 14, borderRadius: '50%', background: '#cf1322', color: '#fff', fontSize: 10, fontWeight: 700, alignItems: 'center', justifyContent: 'center' }}>!</span>
            <Typography.Text style={{ fontSize: 12 }}>Cảnh báo (hết hạn / sai ĐK / khóa / chờ KT / cần bổ sung)</Typography.Text>
          </Space>
        </div>
          </>
        )}
      </Card>

      {/* Cấp 3: Mặt đứng kệ Planogram (kèm chỉ báo "còn ngăn bên phải" & nút Thu gọn) */}
      {selectedRack && (
        <RackPlanogramLevel3
          rack={selectedRack}
          itemLegend={fp?.itemLegend ?? []}
          canViewReport={canViewReport}
          onSelectBin={(bid) => {
            onSelectBin(bid);
            if (viewMode === 'floorplan') setPogEditorBinId(bid);
          }}
          onOpenRackItems={() =>
            navigate(`/reports?tab=by-location&warehouseIds=${selectedRack.warehouseId}&zoneId=${selectedRack.zoneId}&rackId=${selectedRack.id}`)
          }
          onPrintRackLabel={() =>
            catalogApi.printLocationLabels('rack', [selectedRack.id]).catch((e) => message.error(e.message))
          }
          onPrintRackBinsLabel={() => {
            const binIds = selectedRack.bins.map((b) => b.id);
            if (!binIds.length) return;
            catalogApi.printLocationLabels('bin', binIds).catch((e) => message.error(e.message));
          }}
        />
      )}

      {mapOpen && wh && <WarehouseMapView warehouse={wh} floor={fp} canEdit={can('CAT_WAREHOUSE', 'update')}
        onClose={() => setMapOpen(false)} onLocation={(mark) => {
          if (mark.kind === 'rack') { setMapOpen(false); onSelectRack(mark.locationId); }
          if (mark.kind === 'bin') {
            setMapOpen(false);
            onSelectBin(mark.locationId);
            setPogEditorBinId(mark.locationId);
          }
          if (mark.kind === 'zone' && canViewReport) navigate(`/reports?tab=by-location&warehouseIds=${wh.id}&zoneId=${mark.locationId}`);
        }} />}

      {/* Cấp 4: Drawer chỉnh sửa POG trực tiếp trên ô */}
      {(pogEditorBinId || (viewMode === 'floorplan' && selectedBinId)) && (
        <BinDetailDrawerLevel4
          binId={pogEditorBinId || selectedBinId}
          canEdit={can('CAT_WAREHOUSE', 'update')}
          canPrintLabel={can('CAT_WAREHOUSE', 'print')}
          canViewReport={canViewReport}
          onClose={() => {
            setPogEditorBinId(null);
            if (viewMode === 'floorplan') onSelectBin(null);
          }}
          onChanged={refresh}
        />
      )}

      {/* A4 mới: Tự sinh sơ đồ → CHỈ xuất Excel */}
      {genOpen && wh && (
        <GenerateExcelModalA4
          warehouse={wh}
          zones={fp?.zones ?? []}
          onClose={() => setGenOpen(false)}
        />
      )}

      {/* Phần C: Vẽ sơ đồ kho bằng Excel (50 cm/ô) & Tải lên */}
      {excelOpen && wh && (
        <ExcelUploadDrawerPartC
          warehouse={wh}
          currentFloorPlan={fp}
          onClose={() => setExcelOpen(false)}
          onApplied={() => {
            setExcelOpen(false);
            refresh();
          }}
        />
      )}

      {/* A5: In danh sách kiểm kê */}
      {sheetOpen && wh && (
        <StocktakeSheetModalA5
          warehouse={wh}
          zones={fp?.zones ?? []}
          racks={fp?.racks ?? []}
          canIncludeBookQty={can('STOCKTAKE', 'approve')}
          onClose={() => setSheetOpen(false)}
        />
      )}
    </Space>
  );
}

// =========================================================================
// Cấp 3 – Mặt đứng kệ Planogram (Điểm nhỏ 2 GĐ6B: báo "còn ngăn bên phải" + Thu gọn)
// =========================================================================

function PackageBlockSvg({ shape, x, y, w, h, color }) {
  const stroke = '#26262666';
  if (shape === 'bag') {
    return <rect x={x} y={y} width={w} height={h} rx={Math.min(7, h / 2)} fill={color} stroke={stroke} strokeWidth={1} />;
  }
  if (shape === 'roll') {
    const r = Math.min(w, h) / 2 - 1;
    const cx = x + w / 2;
    const cy = y + h / 2;
    return (
      <g>
        <circle cx={cx} cy={cy} r={Math.max(3, r)} fill={color} stroke={stroke} strokeWidth={1} />
        <circle cx={cx} cy={cy} r={Math.max(1.5, r * 0.35)} fill="#fff" />
      </g>
    );
  }
  if (shape === 'tube') {
    return <rect x={x} y={y + h * 0.25} width={w} height={Math.max(4, h * 0.5)} rx={3} fill={color} stroke={stroke} strokeWidth={1} />;
  }
  if (shape === 'bottle') {
    return (
      <g>
        <rect x={x + w * 0.32} y={y} width={w * 0.36} height={h * 0.25} fill={color} stroke={stroke} strokeWidth={0.8} />
        <rect x={x + 1} y={y + h * 0.22} width={w - 2} height={h * 0.78} rx={3} fill={color} stroke={stroke} strokeWidth={1} />
      </g>
    );
  }
  if (shape === 'drum') {
    return (
      <g>
        <rect x={x + 1} y={y} width={w - 2} height={h} rx={3} fill={color} stroke={stroke} strokeWidth={1} />
        <line x1={x + 1} y1={y + h * 0.33} x2={x + w - 1} y2={y + h * 0.33} stroke="#ffffff99" strokeWidth={1} />
        <line x1={x + 1} y1={y + h * 0.66} x2={x + w - 1} y2={y + h * 0.66} stroke="#ffffff99" strokeWidth={1} />
      </g>
    );
  }
  if (shape === 'pallet') {
    return (
      <g>
        <rect x={x} y={y} width={w} height={Math.max(4, h - 4)} fill={color} stroke={stroke} strokeWidth={1} />
        <rect x={x} y={y + h - 4} width={w} height={4} fill="#8c6239" />
      </g>
    );
  }
  return <rect x={x} y={y} width={w} height={h} rx={1.5} fill={color} stroke={stroke} strokeWidth={1} />;
}

function RackPlanogramLevel3({
  rack,
  itemLegend,
  canViewReport,
  onSelectBin,
  onOpenRackItems,
  onPrintRackLabel,
  onPrintRackBinsLabel,
}) {
  const { can } = useCan();
  const [selectedBay, setSelectedBay] = useState(1);
  const [compact, setCompact] = useState(false);
  const scrollRef = useRef(null);
  const [scrollInfo, setScrollInfo] = useState({ canLeft: false, canRight: false });

  const updateScrollInfo = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const canLeft = el.scrollLeft > 4;
    const canRight = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setScrollInfo((prev) => (prev.canLeft === canLeft && prev.canRight === canRight ? prev : { canLeft, canRight }));
  }, []);

  useEffect(() => {
    updateScrollInfo();
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(updateScrollInfo);
    ro.observe(el);
    return () => ro.disconnect();
  }, [rack.id, rack.baysPerLevel, compact, updateScrollInfo]);

  const scrollByStep = (delta) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollBy({ left: delta, behavior: 'smooth' });
  };

  const binMatrix = useMemo(() => {
    const m = new Map();
    for (const b of rack.bins ?? []) {
      m.set(`${b.levelNo}-${b.bayNo}`, b);
    }
    return m;
  }, [rack.bins]);

  const levelsDesc = Array.from({ length: rack.levels }, (_, i) => rack.levels - i);
  const bays = Array.from({ length: rack.baysPerLevel }, (_, i) => i + 1);
  const bayMinW = compact ? 112 : 155;

  return (
    <Card
      size="small"
      title={
        <Space wrap>
          <span>Mặt đứng kệ (Planogram):</span>
          <Tag color="blue">{rack.code}</Tag>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {rack.levels} tầng × {rack.baysPerLevel} ngăn · Cao {rack.heightCm} cm
          </Typography.Text>
          {scrollInfo.canRight && (
            <Tag color="orange" icon={<RightOutlined />}>
              Còn ngăn bên phải (cuộn ngang hoặc bấm Thu gọn)
            </Tag>
          )}
        </Space>
      }
      extra={
        <Space wrap>
          <Button
            size="small"
            icon={compact ? <ExpandOutlined /> : <CompressOutlined />}
            onClick={() => setCompact((v) => !v)}
          >
            {compact ? 'Phóng to ngăn' : 'Thu gọn vừa khung'}
          </Button>
          {canViewReport && (
            <Button size="small" icon={<UnorderedListOutlined />} onClick={onOpenRackItems}>
              Danh sách hàng
            </Button>
          )}
          {can('CAT_WAREHOUSE', 'print') && (
            <>
              <Button size="small" icon={<PrinterOutlined />} onClick={onPrintRackLabel}>
                In nhãn kệ
              </Button>
              <Button size="small" icon={<PrinterOutlined />} onClick={onPrintRackBinsLabel}>
                In nhãn các ô trên kệ
              </Button>
            </>
          )}
        </Space>
      }
    >
      <div style={{ position: 'relative' }}>
        <div ref={scrollRef} onScroll={updateScrollInfo} style={{ overflowX: 'auto', paddingBottom: 4 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'stretch', minWidth: 680 }}>
            {/* Thước bên trái: số tầng & chiều cao từng tầng (cm) */}
            <div style={{ width: 66, flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 28 }}>
              {levelsDesc.map((lv) => (
                <div
                  key={`ruler-${lv}`}
                  style={{
                    height: 92,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'center',
                    alignItems: 'flex-end',
                    paddingRight: 6,
                    borderRight: '2px solid #8c8c8c',
                    fontSize: 11,
                  }}
                >
                  <strong>Tầng {lv}</strong>
                  <span style={{ color: '#595959' }}>{rack.levelHeightsCm?.[lv - 1] ?? rack.levelHeightCm} cm</span>
                </div>
              ))}
            </div>

            {/* Các khoang kệ */}
            {bays.map((bay) => {
              const bayBins = levelsDesc.map((lv) => binMatrix.get(`${lv}-${bay}`)).filter(Boolean);
              const usedInBay = bayBins.filter((b) => b.stocks.length > 0).length;
              const isSel = selectedBay === bay;
              return (
                <div
                  key={`bay-${bay}`}
                  onClick={() => setSelectedBay(bay)}
                  style={{
                    flex: `1 0 ${bayMinW}px`,
                    border: isSel ? '2.5px solid #cf1322' : '1.5px solid #d9d9d9',
                    borderRadius: 8,
                    padding: 6,
                    background: '#fff',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <div style={{ textAlign: 'center', fontWeight: 700, fontSize: 12, color: isSel ? '#cf1322' : '#262626' }}>
                    {rack.code}-{String(bay).padStart(2, '0')} · {usedInBay}/{rack.levels}
                  </div>

                  {levelsDesc.map((lv) => {
                    const b = binMatrix.get(`${lv}-${bay}`);
                    if (!b) {
                      return (
                        <div key={`e-${lv}-${bay}`} style={{ height: 92, background: '#fafafa', borderRadius: 4, border: '1px dashed #d9d9d9' }} />
                      );
                    }
                    const hasPogEmpty = b.hasPogEmpty;
                    const firstStock = b.stocks[0] ?? null;

                    const visualBlocks = [];
                    for (const s of b.stocks) {
                      if (s.shape === 'bulk') {
                        visualBlocks.push({ type: 'bulk', color: s.color, widthPct: s.fillWidthPct ?? 60, itemCode: s.itemCode, qty: s.qty, unit: s.baseUnitCode });
                      } else {
                        for (let k = 0; k < s.blockCount; k++) {
                          visualBlocks.push({ type: 'pack', shape: s.shape, color: s.color });
                        }
                      }
                    }
                    const emptySlots = Math.min(12, b.emptyPackSlots ?? 0);

                    return (
                      <Tooltip
                        key={b.id}
                        title={
                          <div>
                            <div><strong>{b.code}</strong> ({b.widthCm ?? '—'}×{b.depthCm ?? '—'}×{b.heightCm ?? '—'} cm)</div>
                            {b.pogMaxPacks != null && <div>POG: {b.currentPacks ?? 0}/{b.pogMaxPacks} kiện (min {b.pogMinPacks ?? 0})</div>}
                            {b.stocks.map((s, i) => (
                              <div key={i}>
                                {s.itemCode}: {fmtQty(s.qty)} {s.baseUnitCode}
                                {s.packCount != null ? ` (${s.packCount} ${s.packTypeLabel})` : ''}
                              </div>
                            ))}
                          </div>
                        }
                      >
                        <div
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedBay(bay);
                            onSelectBin(b.id);
                          }}
                          style={{
                            height: 92,
                            borderRadius: 5,
                            padding: 4,
                            cursor: 'pointer',
                            background: b.status === 'locked' ? '#f0f0f0' : '#ffffff',
                            border: hasPogEmpty
                              ? '1.5px dashed #1677ff'
                              : b.hasExpiredLot || b.hasWrongCondition
                                ? '1.5px solid #cf1322'
                                : '1px solid #d9d9d9',
                            display: 'flex',
                            flexDirection: 'column',
                            justifyContent: 'space-between',
                            position: 'relative',
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 10 }}>
                            <span style={{ fontWeight: 700, color: '#262626' }}>{b.code}</span>
                            {b.status === 'locked' && <Tag color="orange" style={{ margin: 0, fontSize: 9, lineHeight: '14px', paddingInline: 4 }}>Khóa</Tag>}
                          </div>

                          <div style={{ flex: 1, display: 'flex', alignItems: 'flex-end', justifyContent: 'center', overflow: 'hidden' }}>
                            {b.stocks.length === 0 ? (
                              <span style={{ fontSize: 10, color: '#8c8c8c', marginBottom: 10 }}>
                                {hasPogEmpty ? `Trống (POG: ${b.pogItems[0]?.itemCode})` : 'Trống'}
                              </span>
                            ) : visualBlocks[0]?.type === 'bulk' ? (
                              <svg viewBox="0 0 120 42" style={{ width: '100%', height: 42 }}>
                                <rect
                                  x={4}
                                  y={6}
                                  width={Math.max(14, Math.round((112 * visualBlocks[0].widthPct) / 100))}
                                  height={30}
                                  rx={4}
                                  fill={visualBlocks[0].color}
                                  stroke="#26262655"
                                />
                              </svg>
                            ) : (
                              <svg viewBox="0 0 126 44" style={{ width: '100%', height: 44 }}>
                                {(() => {
                                  const totalToDraw = visualBlocks.length + emptySlots;
                                  const cols = Math.max(4, Math.min(8, Math.ceil(totalToDraw / 2)));
                                  const cellW = Math.floor(120 / cols);
                                  const cellH = totalToDraw > cols ? 18 : 30;
                                  const nodes = [];
                                  visualBlocks.forEach((blk, idx) => {
                                    const rIdx = Math.floor(idx / cols);
                                    const cIdx = idx % cols;
                                    const x = 3 + cIdx * cellW;
                                    const y = 41 - (rIdx + 1) * (cellH + 2);
                                    if (y >= 0) {
                                      nodes.push(
                                        <PackageBlockSvg
                                          key={`p-${idx}`}
                                          shape={blk.shape}
                                          x={x}
                                          y={y}
                                          w={Math.max(6, cellW - 2)}
                                          h={cellH}
                                          color={blk.color}
                                        />,
                                      );
                                    }
                                  });
                                  for (let e = 0; e < emptySlots; e++) {
                                    const idx = visualBlocks.length + e;
                                    const rIdx = Math.floor(idx / cols);
                                    const cIdx = idx % cols;
                                    const x = 3 + cIdx * cellW;
                                    const y = 41 - (rIdx + 1) * (cellH + 2);
                                    if (y >= 0) {
                                      nodes.push(
                                        <rect
                                          key={`em-${e}`}
                                          x={x}
                                          y={y}
                                          width={Math.max(6, cellW - 2)}
                                          height={cellH}
                                          rx={2}
                                          fill="none"
                                          stroke="#bfbfbf"
                                          strokeDasharray="2 2"
                                          strokeWidth={1}
                                        />,
                                      );
                                    }
                                  }
                                  return nodes;
                                })()}
                              </svg>
                            )}
                          </div>

                          <div style={{ fontSize: 10, display: 'flex', justifyContent: 'space-between', color: '#434343' }}>
                            {firstStock ? (
                              <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                <strong>{firstStock.itemCode}</strong> × {firstStock.packCount != null ? `${firstStock.packCount} ${firstStock.packTypeLabel}` : `${fmtQty(firstStock.qty)} ${firstStock.baseUnitCode}`}
                              </span>
                            ) : (
                              <span style={{ color: '#bfbfbf' }}>{b.widthCm ? `${b.widthCm}×${b.depthCm}cm` : ''}</span>
                            )}
                            {b.pogMaxPacks != null && (
                              <span style={{ color: '#8c8c8c' }}>{b.currentPacks ?? 0}/{b.pogMaxPacks}</span>
                            )}
                          </div>
                        </div>
                      </Tooltip>
                    );
                  })}

                  <div style={{ textAlign: 'center', fontSize: 11, color: '#595959', borderTop: '1px solid #d9d9d9', paddingTop: 2 }}>
                    ↔ {rack.bayWidthCm} cm
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Điểm nhỏ 2 GĐ6B: Bóng mờ và nút chỉ báo cuộn ngang khi còn ngăn bên trái / bên phải */}
        {scrollInfo.canLeft && (
          <div
            style={{
              position: 'absolute',
              top: 0,
              bottom: 4,
              left: 0,
              width: 44,
              background: 'linear-gradient(to right, rgba(255,255,255,0.95), rgba(255,255,255,0))',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'flex-start',
              pointerEvents: 'none',
            }}
          >
            <Button
              size="small"
              shape="circle"
              icon={<LeftOutlined />}
              style={{ pointerEvents: 'auto', boxShadow: '0 2px 6px rgba(0,0,0,0.18)' }}
              onClick={() => scrollByStep(-340)}
              title="Cuộn sang trái"
            />
          </div>
        )}
        {scrollInfo.canRight && (
          <div
            style={{
              position: 'absolute',
              top: 0,
              bottom: 4,
              right: 0,
              width: 110,
              background: 'linear-gradient(to left, rgba(255,255,255,0.96) 35%, rgba(255,255,255,0))',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'flex-end',
              paddingRight: 4,
              pointerEvents: 'none',
            }}
          >
            <Button
              size="small"
              type="primary"
              icon={<RightOutlined />}
              iconPosition="end"
              style={{ pointerEvents: 'auto', boxShadow: '0 2px 8px rgba(0,0,0,0.2)' }}
              onClick={() => scrollByStep(340)}
            >
              Còn ngăn
            </Button>
          </div>
        )}
      </div>

      {itemLegend.length > 0 && (
        <div style={{ marginTop: 10, padding: '8px 12px', borderRadius: 8, background: '#fafafa', display: 'flex', flexWrap: 'wrap', gap: 14 }}>
          {itemLegend.map((it) => (
            <Space key={it.itemId} size={6}>
              <span style={{ display: 'inline-block', width: 12, height: 12, borderRadius: it.shape === 'bag' ? 6 : 2, background: it.color }} />
              <Typography.Text style={{ fontSize: 12 }}>
                <strong>{it.itemCode}</strong> – {it.itemName}
                {it.packQty ? ` (${it.packTypeLabel} ${it.packQty} ${it.baseUnitCode})` : it.spec ? ` (${it.spec})` : ''}
              </Typography.Text>
            </Space>
          ))}
        </div>
      )}
    </Card>
  );
}

// =========================================================================
// Cấp 4 – Chi tiết ô + Sửa POG trực tiếp trên ô (G2)
// =========================================================================

function BinDetailDrawerLevel4({ binId, canEdit, canPrintLabel, canViewReport, onClose, onChanged }) {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const binQ = useQuery({ queryKey: ['layout-bin', binId], queryFn: () => layoutApi.binDetail(binId) });
  const b = binQ.data;

  const [pogRows, setPogRows] = useState([]);
  const [savingPog, setSavingPog] = useState(false);

  useEffect(() => {
    if (b?.pogItems) {
      setPogRows(
        b.pogItems.map((p) => ({
          itemId: p.itemId,
          priority: p.priority,
          maxPacks: p.rawMaxPacks ?? p.maxPacks ?? null,
          minPacks: p.minPacks ?? null,
          suggestedMaxPacks: p.suggestedMaxPacks,
        })),
      );
    }
  }, [b]);

  const savePog = async () => {
    setSavingPog(true);
    try {
      await layoutApi.updateBinPog(
        binId,
        pogRows.filter((r) => r.itemId).map((r) => ({ itemId: r.itemId, priority: r.priority ?? 1, maxPacks: r.maxPacks ?? null, minPacks: r.minPacks ?? null })),
      );
      message.success('Đã cập nhật POG cho ô.');
      binQ.refetch();
      onChanged?.();
    } catch (err) {
      message.error(err.message);
    } finally {
      setSavingPog(false);
    }
  };

  return (
    <Drawer
      open
      width={620}
      title={b ? `Chi tiết ô ${b.code}` : 'Đang tải...'}
      onClose={onClose}
      extra={
        b && (
          <Space>
            {canViewReport && (
              <Button
                size="small"
                icon={<UnorderedListOutlined />}
                onClick={() =>
                  navigate(
                    `/reports?tab=by-location&warehouseIds=${b.warehouseId}&zoneId=${b.zoneId}${b.rackId ? `&rackId=${b.rackId}` : ''}&binId=${b.id}`,
                  )
                }
              >
                Danh sách hàng
              </Button>
            )}
            {canPrintLabel && (
              <Button size="small" icon={<PrinterOutlined />} onClick={() => catalogApi.printLocationLabels('bin', [b.id]).catch((e) => message.error(e.message))}>
                In nhãn ô
              </Button>
            )}
            <Button size="small" onClick={() => navigate(`/general/stock-card?warehouseId=${b.warehouseId}`)}>
              Thẻ kho
            </Button>
          </Space>
        )
      }
    >
      {b && (
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          <Descriptions size="small" bordered column={2}>
            <Descriptions.Item label="Kho / Khu">{b.warehouseCode} / {b.zoneCode}</Descriptions.Item>
            <Descriptions.Item label="Kệ / Tầng / Ngăn">{b.rackCode ? `${b.rackCode} (T${b.levelNo} – N${b.bayNo})` : 'Ô sàn'}</Descriptions.Item>
            <Descriptions.Item label="Kích thước (R×S×C)">{b.widthCm ?? '—'} × {b.depthCm ?? '—'} × {b.heightCm ?? '—'} cm</Descriptions.Item>
            <Descriptions.Item label="Trạng thái"><Tag color={b.statusBorder}>{b.statusLabel}</Tag></Descriptions.Item>
            <Descriptions.Item label="Sức chứa POG (kiện)" span={2}>
              {b.pogMaxPacks != null ? `${b.currentPacks ?? 0} / ${b.pogMaxPacks} kiện (${b.fillPct ?? 0}%)` : 'Chưa đặt POG'}
            </Descriptions.Item>
          </Descriptions>

          <Typography.Title level={5} style={{ margin: 0 }}>Hàng đang chứa trong ô</Typography.Title>
          <Table
            rowKey={(r, i) => `${r.itemId}-${r.lotId ?? i}`}
            size="small"
            pagination={false}
            dataSource={b.stocks}
            locale={{ emptyText: 'Ô hiện đang trống' }}
            columns={[
              { title: 'Mặt hàng', key: 'it', render: (_, r) => `${r.itemCode} – ${r.itemName}` },
              { title: 'Lô / HSD', key: 'l', render: (_, r) => (r.lotNo ? `${r.lotNo}${r.expDate ? ` (${r.expDate})` : ''}` : '—') },
              {
                title: 'Số lượng',
                key: 'q',
                render: (_, r) => (
                  <span>
                    {fmtQty(r.qty)} {r.baseUnitCode}
                    {r.packCount != null ? <Tag color="blue" style={{ marginLeft: 4 }}>{r.packCount} {r.packTypeLabel}</Tag> : null}
                  </span>
                ),
              },
              {
                title: 'Cảnh báo',
                key: 'w',
                render: (_, r) => (
                  <Space size={4}>
                    {r.isExpired && <Tag color="red">Hết hạn</Tag>}
                    {!r.conditionOk && <Tag color="magenta">Sai ĐK</Tag>}
                  </Space>
                ),
              },
            ]}
          />

          <Typography.Title level={5} style={{ margin: 0 }}>POG của ô (Phần G2)</Typography.Title>
          <Table
            rowKey={(_, i) => i}
            size="small"
            pagination={false}
            dataSource={pogRows}
            columns={[
              {
                title: 'Mặt hàng',
                key: 'it',
                render: (_, r, i) => (
                  <CatalogItemSelect placeholder="Chọn mặt hàng"
                    style={{ width: 220 }}
                    disabled={!canEdit}
                    value={r.itemId}
                    onChange={(v) => setPogRows((rows) => rows.map((x, j) => (j === i ? { ...x, itemId: v } : x)))}
                  />
                ),
              },
              {
                title: 'Ưu tiên',
                key: 'p',
                width: 75,
                render: (_, r, i) => (
                  <InputNumber placeholder="Nhập ưu tiên" min={1} max={99} size="small" style={{ width: '100%' }} disabled={!canEdit} value={r.priority}
                    onChange={(v) => setPogRows((rows) => rows.map((x, j) => (j === i ? { ...x, priority: v } : x)))} />
                ),
              },
              {
                title: 'Tối đa (kiện)',
                key: 'max',
                width: 95,
                render: (_, r, i) => (
                  <InputNumber min={1} precision={0} size="small" style={{ width: '100%' }} disabled={!canEdit} placeholder={r.suggestedMaxPacks ? `≤ ${r.suggestedMaxPacks}` : 'Gợi ý'} value={r.maxPacks}
                    onChange={(v) => setPogRows((rows) => rows.map((x, j) => (j === i ? { ...x, maxPacks: v ?? null } : x)))} />
                ),
              },
              {
                title: 'Tối thiểu',
                key: 'min',
                width: 85,
                render: (_, r, i) => (
                  <InputNumber min={0} precision={0} size="small" style={{ width: '100%' }} disabled={!canEdit} placeholder="0" value={r.minPacks}
                    onChange={(v) => setPogRows((rows) => rows.map((x, j) => (j === i ? { ...x, minPacks: v ?? null } : x)))} />
                ),
              },
              {
                title: '',
                key: 'd',
                width: 40,
                render: (_, __, i) => canEdit && <Button size="small" icon={<DeleteOutlined />} onClick={() => setPogRows((rows) => rows.filter((_, j) => j !== i))} />,
              },
            ]}
          />
          {canEdit && (
            <Space>
              <Button size="small" icon={<PlusOutlined />} onClick={() => setPogRows((r) => [...r, { itemId: undefined, priority: r.length + 1, maxPacks: null, minPacks: null }])}>
                Thêm mặt hàng POG
              </Button>
              <Button size="small" type="primary" loading={savingPog} onClick={savePog}>
                Lưu POG của ô
              </Button>
            </Space>
          )}
        </Space>
      )}
    </Drawer>
  );
}

// =========================================================================
// A4 mới: Tự sinh sơ đồ → CHỈ xem trước & tải tệp Excel đúng mẫu Phần C
// =========================================================================

function GenerateExcelModalA4({ warehouse, zones, onClose }) {
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);

  const runPreview = async () => {
    const v = await form.validateFields();
    setBusy(true);
    try {
      const res = await layoutApi.previewGenerate({ ...v, warehouseId: warehouse.id });
      setPreview(res);
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const downloadExcel = async () => {
    const v = await form.validateFields();
    setBusy(true);
    try {
      await layoutApi.exportGeneratedExcel({ ...v, warehouseId: warehouse.id }, `tu-sinh-so-do-${warehouse.code}.xlsx`);
      message.success('Đã tải tệp Excel tự sinh đúng mẫu (chưa ghi vào CSDL). Hãy chỉnh sửa rồi tải lên ở mục "Vẽ Excel & Tải lên".');
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open width={720} title={`Tự sinh sơ đồ ra tệp Excel – Kho ${warehouse.code} (A4)`} onCancel={onClose} footer={null} destroyOnClose>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message="Tự sinh chỉ tính toán, xem trước và xuất tệp Excel đúng mẫu (không ghi thẳng vào CSDL). Nhân viên mở tệp Excel để chỉnh theo thực tế rồi tải lên."
      />
      <Form
        form={form}
        layout="vertical"
        initialValues={{
          warehouseLengthCm: warehouse.lengthCm ?? undefined,
          warehouseWidthCm: warehouse.widthCm ?? undefined,
        }}
      >
        <Row gutter={12}>
          <Col span={8}>
            <Form.Item name="zoneId" label="Khu" rules={[{ required: true, message: 'Chọn khu.' }]}>
              <Select placeholder="Chọn khu" options={zones.map((z) => ({ value: z.id, label: `${z.code} – ${z.name}` }))} />
            </Form.Item>
          </Col>
          <Col span={8}>
            <Form.Item name="warehouseLengthCm" label="Chiều dài kho (cm)" rules={[{ required: true, message: 'Nhập chiều dài kho.' }]}>
              <InputNumber placeholder="Nhập chiều dài kho (cm)" min={100} precision={0} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
          <Col span={8}>
            <Form.Item name="warehouseWidthCm" label="Chiều rộng kho (cm)" rules={[{ required: true, message: 'Nhập chiều rộng kho.' }]}>
              <InputNumber placeholder="Nhập chiều rộng kho (cm)" min={100} precision={0} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
        </Row>
        <Row gutter={12}>
          <Col span={6}><Form.Item name="rackLengthCm" label="Dài kệ (cm)" rules={[{ required: true, message: 'Bắt buộc.' }]}><InputNumber placeholder="Nhập dài kệ (cm)" min={50} precision={0} style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={6}><Form.Item name="rackDepthCm" label="Sâu kệ (cm)" rules={[{ required: true, message: 'Bắt buộc.' }]}><InputNumber placeholder="Nhập sâu kệ (cm)" min={50} precision={0} style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={6}><Form.Item name="rackHeightCm" label="Cao kệ (cm)" rules={[{ required: true, message: 'Bắt buộc.' }]}><InputNumber placeholder="Nhập cao kệ (cm)" min={50} precision={0} style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={6}>
            <Form.Item name="orientation" label="Hướng kệ" rules={[{ required: true, message: 'Bắt buộc.' }]}>
              <Select placeholder="Chọn hướng kệ" options={[{ value: 'horizontal', label: 'Ngang' }, { value: 'vertical', label: 'Dọc' }]} />
            </Form.Item>
          </Col>
        </Row>
        <Row gutter={12}>
          <Col span={6}><Form.Item name="levels" label="Số tầng" rules={[{ required: true, message: 'Bắt buộc.' }]}><InputNumber placeholder="Nhập số tầng" min={1} max={30} precision={0} style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={6}><Form.Item name="baysPerLevel" label="Số ngăn / tầng" rules={[{ required: true, message: 'Bắt buộc.' }]}><InputNumber placeholder="Nhập số ngăn / tầng" min={1} max={100} precision={0} style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={6}><Form.Item name="aisleWidthCm" label="Rộng lối đi (cm)" rules={[{ required: true, message: 'Bắt buộc.' }]}><InputNumber placeholder="Nhập rộng lối đi (cm)" min={50} precision={0} style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={6}><Form.Item name="binWidthCm" label="Rộng ô (cm)" rules={[{ required: true, message: 'Bắt buộc.' }]}><InputNumber placeholder="Nhập rộng ô (cm)" min={20} precision={0} style={{ width: '100%' }} /></Form.Item></Col>
        </Row>
        <Row gutter={12}>
          <Col span={6}><Form.Item name="binDepthCm" label="Sâu ô (cm)" rules={[{ required: true, message: 'Bắt buộc.' }]}><InputNumber placeholder="Nhập sâu ô (cm)" min={20} precision={0} style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={6}><Form.Item name="binHeightCm" label="Cao ô (cm)" rules={[{ required: true, message: 'Bắt buộc.' }]}><InputNumber placeholder="Nhập cao ô (cm)" min={20} precision={0} style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={12}>
            <Form.Item name="pogItemIds" label="Gợi ý POG sẵn vào sheet POG (tùy chọn)">
              <CatalogItemSelect placeholder="Chọn gợi ý POG sẵn vào sheet POG (tùy chọn)" mode="multiple" allowClear />
            </Form.Item>
          </Col>
        </Row>
        <Space>
          <Button onClick={runPreview} loading={busy}>Xem trước số kệ / ô</Button>
          <Button type="primary" icon={<DownloadOutlined />} onClick={downloadExcel} loading={busy}>
            Xuất tệp Excel (.xlsx)
          </Button>
        </Space>
      </Form>

      {preview && (
        <Alert
          style={{ marginTop: 12 }}
          type="success"
          showIcon
          message={`Xếp vừa ${preview.rackCount} kệ · ${preview.binCount} ô (mã mẫu: ${preview.sampleBinCodes.slice(0, 4).join(', ')}...)`}
          description={preview.note}
        />
      )}
    </Modal>
  );
}

// =========================================================================
// Phần C: Vẽ sơ đồ kho bằng Excel (50 cm/ô) & Tải lên + Xem trước + Lịch sử
// =========================================================================

function ExcelUploadDrawerPartC({ warehouse, currentFloorPlan, onClose, onApplied }) {
  const { message } = App.useApp();
  const uploadsQ = useQuery({
    queryKey: ['layout-excel-uploads', warehouse.id],
    queryFn: () => layoutApi.listExcelUploads(warehouse.id),
  });

  const [uploading, setUploading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState(null);

  const handleFile = async (file) => {
    setUploading(true);
    try {
      const res = await layoutApi.uploadExcel(warehouse.id, file);
      setResult(res);
      uploadsQ.refetch();
      if (res.canConfirm) message.success('Tệp Excel hợp lệ. Xem trước thay đổi và bấm Xác nhận để áp dụng.');
      else message.error(`Tệp có ${res.errors.length} lỗi và đã bị từ chối (tệp gốc đã lưu vào lịch sử).`);
    } catch (err) {
      message.error(err.message);
    } finally {
      setUploading(false);
    }
    return false;
  };

  const confirmApply = async () => {
    if (!result?.importId) return;
    setConfirming(true);
    try {
      await layoutApi.confirmExcelUpload(warehouse.id, result.importId);
      message.success('Đã áp dụng sơ đồ kho từ tệp Excel.');
      onApplied?.();
    } catch (err) {
      message.error(err.message);
    } finally {
      setConfirming(false);
    }
  };

  return (
    <Drawer open width={820} title={`Vẽ sơ đồ kho bằng Excel & Tải lên – Kho ${warehouse.code}`} onClose={onClose} destroyOnClose>
      <Space direction="vertical" size={14} style={{ width: '100%' }}>
        <Space wrap>
          <Button
            icon={<DownloadOutlined />}
            onClick={() => layoutApi.downloadExcelTemplate(warehouse.id, warehouse.code).catch((e) => message.error(e.message))}
          >
            Tải tệp mẫu (kèm dữ liệu hiện tại)
          </Button>
          <Upload beforeUpload={handleFile} showUploadList={false} accept=".xlsx">
            <Button type="primary" icon={<UploadOutlined />} loading={uploading}>
              Tải lên tệp Excel (.xlsx)
            </Button>
          </Upload>
          <Button type="link" icon={<LinkOutlined />} href={MISA_EXCEL_GUIDE_URL} target="_blank" rel="noopener noreferrer">
            Hướng dẫn vẽ sơ đồ kho bằng Excel (MISA)
          </Button>
        </Space>

        <Alert
          type="info"
          showIcon
          message="Quy ước sheet Mặt bằng (1 ô = 50 cm): gộp ô và ghi KHU:<mã> <loại>, KE:<mã kệ>, SAN:<mã ô sàn>, LOIDI <bề rộng cm>, CUA:NHAP / CUA:XUAT. Khớp với sheet Kệ, Ô sàn và POG."
        />

        {result && !result.canConfirm && (
          <Card size="small" title={<span style={{ color: '#cf1322' }}>Lỗi kiểm tra tệp ({result.errors.length}) – chưa ghi gì vào CSDL</span>}>
            <Table
              rowKey={(_, i) => i}
              size="small"
              pagination={{ pageSize: 8 }}
              dataSource={result.errors}
              columns={[
                { title: 'Địa chỉ ô', dataIndex: 'address', width: 150, render: (v) => <Tag color="red">{v}</Tag> },
                { title: 'Mô tả lỗi', dataIndex: 'message' },
              ]}
            />
          </Card>
        )}

        {result && result.canConfirm && (
          <Card
            size="small"
            title="Xem trước thay đổi trước khi xác nhận"
            extra={
              <Button type="primary" icon={<CheckOutlined />} loading={confirming} onClick={confirmApply}>
                Xác nhận áp dụng sơ đồ mới
              </Button>
            }
          >
            <Descriptions size="small" bordered column={2} style={{ marginBottom: 12 }}>
              <Descriptions.Item label="Kích thước kho">
                {cmToM(result.diff?.warehouseDimensions?.before?.lengthCm)}×{cmToM(result.diff?.warehouseDimensions?.before?.widthCm)} →{' '}
                <strong>{cmToM(result.diff?.warehouseDimensions?.after?.lengthCm)}×{cmToM(result.diff?.warehouseDimensions?.after?.widthCm)}</strong>
              </Descriptions.Item>
              <Descriptions.Item label="Khu / Kệ / Ô sàn">
                {result.diff?.zonesCount} khu · {result.diff?.racksCount} kệ · {result.diff?.floorBinsCount} ô sàn
              </Descriptions.Item>
              <Descriptions.Item label="Ô tạo mới / cập nhật">
                +{result.diff?.binsToCreateCount} mới · {result.diff?.binsToUpdateCount} giữ/cập nhật
              </Descriptions.Item>
              <Descriptions.Item label="Ô trống ngừng theo dõi">
                {result.diff?.binsToDeactivateCount} ô
              </Descriptions.Item>
              <Descriptions.Item label="Dòng POG">
                {result.diff?.hasPogSheet ? `${result.diff?.pogCount} dòng` : 'Giữ nguyên (không có sheet POG)'}
              </Descriptions.Item>
            </Descriptions>

            <Row gutter={12}>
              <Col span={12}>
                <Typography.Text strong>Mặt bằng hiện tại ({currentFloorPlan?.racks?.length ?? 0} kệ)</Typography.Text>
                <MiniLayoutSvg layout={{ warehouse: currentFloorPlan?.warehouse, zones: currentFloorPlan?.zones ?? [], racks: currentFloorPlan?.racks ?? [] }} />
              </Col>
              <Col span={12}>
                <Typography.Text strong>Mặt bằng mới ({result.previewLayout?.racks?.length ?? 0} kệ)</Typography.Text>
                <MiniLayoutSvg layout={result.previewLayout} />
              </Col>
            </Row>
          </Card>
        )}

        <Typography.Title level={5} style={{ margin: 0 }}>Lịch sử các lần tải tệp Excel (lưu mọi lần, kể cả bị từ chối)</Typography.Title>
        <Table
          rowKey="id"
          size="small"
          loading={uploadsQ.isLoading}
          dataSource={uploadsQ.data ?? []}
          pagination={{ pageSize: 6 }}
          columns={[
            { title: 'Tệp', dataIndex: 'fileName' },
            { title: 'Người tải', dataIndex: 'uploadedByName', width: 140 },
            { title: 'Thời điểm', dataIndex: 'uploadedAt', width: 150, render: (v) => v?.slice(0, 16).replace('T', ' ') },
            {
              title: 'Trạng thái',
              dataIndex: 'status',
              width: 110,
              render: (s) => (
                <Tag color={s === 'applied' ? 'green' : s === 'rejected' ? 'red' : 'blue'}>
                  {s === 'applied' ? 'Đã áp dụng' : s === 'rejected' ? 'Bị từ chối' : 'Xem trước'}
                </Tag>
              ),
            },
            {
              title: '',
              key: 'dl',
              width: 90,
              render: (_, r) => (
                <Button
                  size="small"
                  icon={<DownloadOutlined />}
                  onClick={() => layoutApi.downloadExcelUpload(warehouse.id, r.id, r.fileName).catch((e) => message.error(e.message))}
                >
                  Tải lại
                </Button>
              ),
            },
          ]}
        />
      </Space>
    </Drawer>
  );
}

function MiniLayoutSvg({ layout }) {
  const w = layout?.warehouse?.lengthCm || 2000;
  const h = layout?.warehouse?.widthCm || 1200;
  const sc = 320 / Math.max(w, 400);
  const sw = Math.round(w * sc) + 12;
  const sh = Math.round(h * sc) + 12;
  return (
    <svg viewBox={`0 0 ${sw} ${sh}`} style={{ width: '100%', maxHeight: 200, border: '1px solid #d9d9d9', borderRadius: 6, marginTop: 4, background: '#fff' }}>
      <rect x={6} y={6} width={sw - 12} height={sh - 12} fill="#fff" stroke="#595959" strokeWidth={1.5} />
      {(layout?.zones ?? []).map((z, i) => (
        <rect key={`mz-${i}`} x={6 + (z.xCm ?? 0) * sc} y={6 + (z.yCm ?? 0) * sc} width={(z.lengthCm ?? 0) * sc} height={(z.widthCm ?? 0) * sc} fill="#95de6433" stroke="#52c41a" strokeWidth={1} />
      ))}
      {(layout?.racks ?? []).map((r, i) => (
        <rect key={`mr-${i}`} x={6 + r.xCm * sc} y={6 + r.yCm * sc} width={(r.footprintW ?? r.lengthCm) * sc} height={(r.footprintH ?? r.depthCm) * sc} fill="#91caff" stroke="#1677ff" strokeWidth={1} />
      ))}
    </svg>
  );
}

// =========================================================================
// A5: Modal in danh sách kiểm kê theo đường đi (đếm mù mặc định)
// =========================================================================

function StocktakeSheetModalA5({ warehouse, zones, racks, canIncludeBookQty, onClose }) {
  const { message } = App.useApp();
  const [zoneId, setZoneId] = useState(undefined);
  const [rackId, setRackId] = useState(undefined);
  const [includeBookQty, setIncludeBookQty] = useState(false);

  const exportFile = async (format) => {
    try {
      await layoutApi.stocktakeSheetExport(
        { warehouseId: warehouse.id, zoneId, rackId, includeBookQty: includeBookQty ? 'true' : 'false' },
        format,
      );
    } catch (err) {
      message.error(err.message);
    }
  };

  return (
    <Modal open title={`In danh sách kiểm kê theo đường đi – Kho ${warehouse.code}`} onCancel={onClose} footer={null}>
      <Space direction="vertical" style={{ width: '100%' }} size={12}>
        <Select allowClear placeholder="Tất cả khu trong kho" style={{ width: '100%' }} value={zoneId} onChange={setZoneId}
          options={zones.map((z) => ({ value: z.id, label: `${z.code} – ${z.name}` }))} />
        <Select allowClear placeholder="Tất cả kệ" style={{ width: '100%' }} value={rackId} onChange={setRackId}
          options={racks.filter((r) => !zoneId || r.zoneId === zoneId).map((r) => ({ value: r.id, label: `${r.code} (Khu ${r.zoneCode})` }))} />
        {canIncludeBookQty ? (
          <Checkbox title="Chọn" checked={includeBookQty} onChange={(e) => setIncludeBookQty(e.target.checked)}>
            In kèm số lượng sổ sách (mặc định đếm mù – chỉ người có quyền Duyệt kiểm kê)
          </Checkbox>
        ) : (
          <Typography.Text type="secondary">Mặc định đếm mù (không in số lượng sổ sách).</Typography.Text>
        )}
        <Space>
          <Button type="primary" icon={<FilePdfOutlined />} onClick={() => exportFile('pdf')}>
            In PDF
          </Button>
          <Button icon={<FileExcelOutlined />} onClick={() => exportFile('xlsx')}>
            Xuất Excel (nhập ngược được)
          </Button>
        </Space>
      </Space>
    </Modal>
  );
}
