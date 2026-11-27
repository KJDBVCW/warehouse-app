import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  App,
  Badge,
  Button,
  Card,
  Col,
  Descriptions,
  Divider,
  Empty,
  Input,
  Progress,
  Row,
  Segmented,
  Select,
  Space,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import {
  AlertOutlined,
  ArrowRightOutlined,
  DownloadOutlined,
  EditOutlined,
  ExportOutlined,
  ImportOutlined,
  InboxOutlined,
  QrcodeOutlined,
  SearchOutlined,
  SwapOutlined,
  UnorderedListOutlined,
} from '@ant-design/icons';
import { apiFetch } from '../../api/client.js';
import { qrApi } from '../../api/qr.js';
import { useCan } from '../../auth/usePermission.js';
import { fmtQty } from '../../components/catalog.jsx';
import InventoryDocModal from '../warehouse/InventoryDocModal.jsx';

const TASK_MODES = [
  { value: 'overview', label: 'Tổng quan sức chứa' },
  { value: 'putaway', label: 'Tìm ô cất hàng (Putaway)' },
  { value: 'picking', label: 'Tìm ô lấy hàng (FEFO)' },
  { value: 'alerts', label: 'Soát lỗi & Rủi ro' },
];

function isBinWrongPog(bin) {
  if (!bin?.stocks?.length) return false;
  if (!bin?.pogItems?.length) return false;
  const allowed = new Set(bin.pogItems.map((p) => p.itemId));
  return bin.stocks.some((s) => !allowed.has(s.itemId));
}

function binHasAlert(bin) {
  return !!(
    bin.hasExpiredLot ||
    bin.hasWrongCondition ||
    bin.hasQuarantineLot ||
    bin.status === 'locked' ||
    (bin.openReplenishmentCount ?? 0) > 0 ||
    isBinWrongPog(bin)
  );
}

function binAlertTags(bin) {
  const tags = [];
  if (bin.status === 'locked') tags.push({ key: 'locked', label: 'Đang khóa', color: 'default' });
  if (bin.hasExpiredLot) tags.push({ key: 'exp', label: 'Lô hết hạn', color: 'red' });
  if (bin.hasWrongCondition) tags.push({ key: 'cond', label: 'Sai ĐK bảo quản', color: 'volcano' });
  if (isBinWrongPog(bin)) tags.push({ key: 'pog', label: 'Sai ô POG', color: 'magenta' });
  if (bin.hasQuarantineLot) tags.push({ key: 'quar', label: 'Cách ly / chờ KT', color: 'purple' });
  if ((bin.openReplenishmentCount ?? 0) > 0) tags.push({ key: 'repl', label: 'Cần bổ sung', color: 'orange' });
  return tags;
}

function binSurfaceStyle(bin, { selected, taskMode, putawayInfo, fefoRank, dim }) {
  let bg = '#ffffff';
  let border = '#d9d9d9';
  let accent = '#8c8c8c';

  if (taskMode === 'putaway') {
    if (putawayInfo && !putawayInfo.disabled) {
      bg = '#f6ffed';
      border = '#52c41a';
      accent = '#389e0d';
    } else {
      bg = '#fafafa';
      border = '#e8e8e8';
    }
  } else if (taskMode === 'picking') {
    if (fefoRank != null) {
      bg = fefoRank === 1 ? '#e6f4ff' : '#f0f5ff';
      border = fefoRank === 1 ? '#1677ff' : '#69b1ff';
      accent = '#1677ff';
    } else {
      bg = '#fafafa';
      border = '#e8e8e8';
    }
  } else if (taskMode === 'alerts') {
    if (binHasAlert(bin)) {
      bg = '#fff2f0';
      border = '#ff4d4f';
      accent = '#cf1322';
    } else {
      bg = '#fafafa';
      border = '#e8e8e8';
    }
  } else {
    if (bin.status === 'locked') {
      bg = '#f5f5f5';
      border = '#8c8c8c';
      accent = '#595959';
    } else if (bin.hasExpiredLot || bin.hasWrongCondition) {
      bg = '#fff2f0';
      border = '#ff4d4f';
      accent = '#cf1322';
    } else if (bin.stocks?.length) {
      const pct = bin.fillPct ?? 50;
      if (pct >= 80) {
        bg = '#fff7e6';
        border = '#fa8c16';
        accent = '#d46b08';
      } else {
        bg = '#e6f4ff';
        border = '#69b1ff';
        accent = '#1677ff';
      }
    } else {
      bg = '#f6ffed';
      border = '#b7eb8f';
      accent = '#389e0d';
    }
  }

  return {
    background: bg,
    border: selected ? '2.5px solid #1677ff' : `1.5px solid ${border}`,
    boxShadow: selected ? '0 0 0 3px rgba(22,119,255,0.22)' : '0 1px 2px rgba(0,0,0,0.03)',
    borderRadius: 8,
    padding: '8px 9px',
    cursor: 'pointer',
    opacity: dim && !selected ? 0.32 : 1,
    transition: 'all 0.16s ease',
    minHeight: 82,
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'space-between',
    position: 'relative',
    accent,
  };
}

function BinCard({ bin, selected, taskMode, putawayInfo, fefoRank, dim, onSelect, cardRef }) {
  const { accent, ...boxStyle } = binSurfaceStyle(bin, { selected, taskMode, putawayInfo, fefoRank, dim });
  const hasStock = (bin.stocks?.length ?? 0) > 0;
  const firstStock = bin.stocks?.[0];
  const extraStockCount = Math.max(0, (bin.stocks?.length ?? 0) - 1);
  const alerts = binAlertTags(bin);
  const pct = bin.fillPct != null ? Math.min(100, Math.round(bin.fillPct)) : hasStock ? 50 : 0;

  return (
    <div ref={cardRef} onClick={() => onSelect(bin)} style={boxStyle} role="button" tabIndex={0}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
        <Typography.Text strong style={{ fontSize: 12.5, color: '#141414' }} ellipsis>
          {bin.code}
        </Typography.Text>
        <Space size={3}>
          {selected && (
            <Tag color="blue" style={{ margin: 0, fontSize: 10, lineHeight: '16px', padding: '0 4px' }}>
              Đang chọn
            </Tag>
          )}
          {taskMode === 'picking' && fefoRank != null && (
            <Tag color={fefoRank === 1 ? 'blue' : 'geekblue'} style={{ margin: 0, fontWeight: 700, fontSize: 11 }}>
              #{fefoRank}
            </Tag>
          )}
          {taskMode === 'putaway' && putawayInfo && !putawayInfo.disabled && (
            <Tag color="green" style={{ margin: 0, fontSize: 10, lineHeight: '16px', padding: '0 4px' }}>
              {putawayInfo.freePacks != null ? `+${putawayInfo.freePacks} kiện` : 'Hợp lệ'}
            </Tag>
          )}
          {alerts.length > 0 && taskMode !== 'putaway' && (
            <Tooltip title={alerts.map((a) => a.label).join(' · ')}>
              <span
                style={{
                  display: 'inline-flex',
                  width: 16,
                  height: 16,
                  borderRadius: '50%',
                  background: '#cf1322',
                  color: '#fff',
                  fontSize: 10,
                  fontWeight: 700,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                !
              </span>
            </Tooltip>
          )}
        </Space>
      </div>

      <div style={{ margin: '4px 0' }}>
        {hasStock ? (
          <Typography.Text style={{ fontSize: 11.5, color: '#262626', display: 'block' }} ellipsis>
            <b>{firstStock.itemCode}</b> · {fmtQty(firstStock.qty)} {firstStock.baseUnitCode}
            {extraStockCount > 0 ? ` (+${extraStockCount})` : ''}
          </Typography.Text>
        ) : (
          <Typography.Text type="secondary" style={{ fontSize: 11.5, display: 'block' }} ellipsis>
            {bin.pogItems?.length ? `Trống · POG: ${bin.pogItems[0].itemCode}` : 'Ô trống'}
          </Typography.Text>
        )}
        {hasStock && firstStock.lotNo && (
          <Typography.Text type={firstStock.isExpired ? 'danger' : 'secondary'} style={{ fontSize: 10.5, display: 'block' }} ellipsis>
            Lô {firstStock.lotNo}
            {firstStock.expDate ? ` · HSD ${firstStock.expDate}` : ''}
          </Typography.Text>
        )}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <Progress
          percent={pct}
          showInfo={false}
          size="small"
          strokeColor={accent}
          trailColor="rgba(0,0,0,0.06)"
          style={{ flex: 1, margin: 0 }}
        />
        <Typography.Text type="secondary" style={{ fontSize: 10.5, whiteSpace: 'nowrap' }}>
          {bin.pogMaxPacks != null
            ? `${bin.currentPacks ?? 0}/${bin.pogMaxPacks} kiện`
            : bin.fillPct != null
              ? `${Math.round(bin.fillPct)}%`
              : hasStock
                ? 'Có hàng'
                : '0%'}
        </Typography.Text>
      </div>
    </div>
  );
}

/**
 * Sơ đồ kho trực quan kết hợp Phương án 1 (Luồng 3 làn: Đầu vào → Lưu trữ Tầng×Ngăn → Đầu ra/Cảnh báo)
 * và Phương án 2 (4 chế độ Tác vụ WMS: Tổng quan / Putaway / FEFO / Soát rủi ro) + Bảng Chi tiết & Thao tác Ô bên phải.
 */
export default function WarehouseOpsFlowView({
  fp,
  itemsList = [],
  selectedBinId,
  selectedRackId,
  onSelectBin,
  onSelectRack,
  onOpenPogEditor,
  onChanged,
}) {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const { can } = useCan();

  const wh = fp?.warehouse;
  const allBins = fp?.bins ?? [];
  const zones = fp?.zones ?? [];
  const racks = fp?.racks ?? [];

  const [taskMode, setTaskMode] = useState('overview'); // 'overview' | 'putaway' | 'picking' | 'alerts'
  const [taskItemId, setTaskItemId] = useState(null);
  const [quickFilter, setQuickFilter] = useState('all'); // 'all' | 'in_use' | 'empty' | 'alerts'
  const [searchText, setSearchText] = useState('');
  const [docModal, setDocModal] = useState({ open: false, docType: 'NK', initialValues: null });
  const [qrDownloading, setQrDownloading] = useState(false);

  const selectedCardRef = useRef(null);

  // Tự động cuộn tới đúng thẻ Ô khi đi từ Quét QR hoặc bấm chọn ô
  useEffect(() => {
    if (selectedBinId && selectedCardRef.current) {
      selectedCardRef.current.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    }
  }, [selectedBinId]);

  // API Putaway: lọc đúng ô POG & sức chứa còn trống cho mặt hàng đang chọn
  const putawayQ = useQuery({
    queryKey: ['layout-task-putaway', wh?.id, taskItemId],
    queryFn: () => apiFetch(`/bins/for-item?warehouseId=${wh.id}&itemId=${taskItemId}&mode=inbound`),
    enabled: !!(wh?.id && taskMode === 'putaway' && taskItemId),
  });

  const putawayByBinId = useMemo(() => {
    const map = new Map();
    for (const b of putawayQ.data?.bins ?? []) map.set(b.id, b);
    return map;
  }, [putawayQ.data]);

  // Tính thứ tự ưu tiên xuất FEFO (#1, #2, #3...) cho mặt hàng đang chọn ngay từ tồn kho các ô
  const fefoRankByBinId = useMemo(() => {
    const map = new Map();
    if (taskMode !== 'picking' || !taskItemId) return map;
    const candidates = allBins
      .filter((b) => b.status !== 'locked' && b.stocks.some((s) => s.itemId === taskItemId && !s.isExpired && !s.isQuarantine))
      .map((b) => {
        const matching = b.stocks.filter((s) => s.itemId === taskItemId && !s.isExpired && !s.isQuarantine);
        const earliestExp = matching
          .map((s) => s.expDate || '9999-12-31')
          .sort()[0];
        return { id: b.id, earliestExp, code: b.code };
      })
      .sort((a, b) => a.earliestExp.localeCompare(b.earliestExp) || a.code.localeCompare(b.code));
    candidates.forEach((c, idx) => map.set(c.id, idx + 1));
    return map;
  }, [allBins, taskMode, taskItemId]);

  const kpi = useMemo(() => {
    const total = allBins.length;
    const inUse = allBins.filter((b) => (b.stocks?.length ?? 0) > 0).length;
    const empty = allBins.filter((b) => (b.stocks?.length ?? 0) === 0 && b.status !== 'locked').length;
    const alerts = allBins.filter(binHasAlert).length;
    const usagePct = total > 0 ? Math.round((inUse / total) * 100) : 0;
    return { total, inUse, empty, alerts, usagePct };
  }, [allBins]);

  const selectedBin = useMemo(
    () => allBins.find((b) => b.id === selectedBinId) ?? null,
    [allBins, selectedBinId],
  );

  // Phân loại khu thành 3 làn luồng hàng: Đầu vào (receiving) → Lưu trữ (storage/other) → Đầu ra (shipping/dispatch)
  const lanes = useMemo(() => {
    const racksByZone = new Map();
    for (const r of racks) {
      if (!racksByZone.has(r.zoneId)) racksByZone.set(r.zoneId, []);
      racksByZone.get(r.zoneId).push(r);
    }
    const looseBinsByZone = new Map();
    for (const b of allBins) {
      if (b.rackId) continue;
      if (!looseBinsByZone.has(b.zoneId)) looseBinsByZone.set(b.zoneId, []);
      looseBinsByZone.get(b.zoneId).push(b);
    }

    const enrichedZones = zones.map((z) => ({
      ...z,
      racks: racksByZone.get(z.id) ?? [],
      looseBins: looseBinsByZone.get(z.id) ?? [],
      allZoneBins: allBins.filter((b) => b.zoneId === z.id),
    }));

    const inboundZones = enrichedZones.filter((z) => ['receiving', 'inbound', 'staging_in'].includes(z.type));
    const outboundZones = enrichedZones.filter((z) => ['shipping', 'outbound', 'dispatch', 'staging_out'].includes(z.type));
    const storageZones = enrichedZones.filter(
      (z) => !['receiving', 'inbound', 'staging_in', 'shipping', 'outbound', 'dispatch', 'staging_out'].includes(z.type),
    );
    const alertBins = allBins.filter(binHasAlert);

    return { inboundZones, storageZones, outboundZones, alertBins };
  }, [zones, racks, allBins]);

  const searchLower = searchText.trim().toLowerCase();

  const matchesSearchAndQuick = (bin) => {
    if (quickFilter === 'in_use' && (bin.stocks?.length ?? 0) === 0) return false;
    if (quickFilter === 'empty' && ((bin.stocks?.length ?? 0) > 0 || bin.status === 'locked')) return false;
    if (quickFilter === 'alerts' && !binHasAlert(bin)) return false;
    if (!searchLower) return true;
    if (bin.code.toLowerCase().includes(searchLower)) return true;
    if ((bin.zoneCode || '').toLowerCase().includes(searchLower)) return true;
    if ((bin.rackCode || '').toLowerCase().includes(searchLower)) return true;
    if (bin.stocks.some((s) => s.itemCode.toLowerCase().includes(searchLower) || s.itemName.toLowerCase().includes(searchLower) || (s.lotNo || '').toLowerCase().includes(searchLower))) {
      return true;
    }
    if (bin.pogItems.some((p) => p.itemCode.toLowerCase().includes(searchLower))) return true;
    return false;
  };

  const isDimmed = (bin) => {
    if (!matchesSearchAndQuick(bin)) return true;
    if (taskMode === 'putaway' && taskItemId) {
      const p = putawayByBinId.get(bin.id);
      return !(p && !p.disabled);
    }
    if (taskMode === 'picking' && taskItemId) {
      return !fefoRankByBinId.has(bin.id);
    }
    if (taskMode === 'alerts') {
      return !binHasAlert(bin);
    }
    return false;
  };

  const openQuickDoc = (docType, bin) => {
    if (!wh || !bin) return;
    if (docType === 'NK') {
      const suggestedItem =
        (taskMode === 'putaway' && taskItemId) || bin.pogItems?.[0]?.itemId || bin.stocks?.[0]?.itemId || null;
      setDocModal({
        open: true,
        docType: 'NK',
        initialValues: {
          warehouseId: wh.id,
          reason: 'other',
          lines: [{ itemId: suggestedItem, binId: bin.id, qty: 1 }],
        },
      });
      return;
    }
    if (docType === 'XK') {
      const first = (taskMode === 'picking' && taskItemId
        ? bin.stocks.find((s) => s.itemId === taskItemId)
        : bin.stocks[0]) ?? null;
      setDocModal({
        open: true,
        docType: 'XK',
        initialValues: {
          warehouseId: wh.id,
          reason: 'other',
          lines: [
            {
              itemId: first?.itemId ?? null,
              lotId: first?.lotId ?? null,
              binId: bin.id,
              qty: first?.qty ?? 1,
            },
          ],
        },
      });
      return;
    }
    if (docType === 'CK') {
      const first = bin.stocks?.[0] ?? null;
      setDocModal({
        open: true,
        docType: 'CK',
        initialValues: {
          warehouseId: wh.id,
          reason: 'relocate',
          lines: [
            {
              itemId: first?.itemId ?? null,
              lotId: first?.lotId ?? null,
              binId: bin.id,
              qty: first?.qty ?? 1,
            },
          ],
        },
      });
    }
  };

  const handleDownloadBinQr = async (bin) => {
    setQrDownloading(true);
    try {
      const { fileName } = await qrApi.downloadPng({ type: 'bin', id: bin.id, errorCorrectionLevel: 'M' });
      message.success(`Đã tải ảnh QR ô ${bin.code}: ${fileName}`);
    } catch (err) {
      message.error(err?.message || 'Không tải được ảnh QR ô.');
    } finally {
      setQrDownloading(false);
    }
  };

  const renderZoneBlock = (z) => {
    const usedCount = z.allZoneBins.filter((b) => (b.stocks?.length ?? 0) > 0).length;
    return (
      <Card
        key={z.id}
        size="small"
        style={{
          marginBottom: 12,
          borderLeft: `4px solid ${z.displayColor || '#1677ff'}`,
          background: '#fff',
        }}
        title={
          <Space wrap size={6}>
            <Typography.Text strong>
              Khu {z.code} – {z.name}
            </Typography.Text>
            <Tag>{z.typeLabel}</Tag>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              ({usedCount}/{z.allZoneBins.length} ô có hàng)
            </Typography.Text>
          </Space>
        }
        extra={
          can('REPORT', 'view') && (
            <Button
              size="small"
              type="link"
              icon={<UnorderedListOutlined />}
              onClick={() => navigate(`/reports?tab=by-location&warehouseIds=${wh.id}&zoneId=${z.id}`)}
            >
              Tồn khu
            </Button>
          )
        }
      >
        {/* Các kệ chia rõ theo Tầng (cao xuống thấp) × Ngăn (trái sang phải) */}
        {z.racks.map((rk) => {
          const levels = [];
          for (let lv = rk.levels; lv >= 1; lv -= 1) {
            const lvBins = rk.bins
              .filter((b) => (b.levelNo ?? 1) === lv)
              .sort((a, b) => (a.bayNo ?? 0) - (b.bayNo ?? 0) || a.code.localeCompare(b.code));
            levels.push({ levelNo: lv, bins: lvBins });
          }
          const isRackSelected = selectedRackId === rk.id;
          return (
            <div
              key={rk.id}
              style={{
                border: isRackSelected ? '1.5px solid #1677ff' : '1px solid #f0f0f0',
                borderRadius: 8,
                padding: 10,
                marginBottom: 10,
                background: '#fcfcfd',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 6 }}>
                <Space size={6}>
                  <Tag color="geekblue" style={{ margin: 0 }}>
                    Kệ {rk.code}
                  </Tag>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {rk.levels} tầng × {rk.baysPerLevel} ngăn · Đầy {rk.fillPct}%
                  </Typography.Text>
                </Space>
                <Button size="small" type="link" onClick={() => onSelectRack(isRackSelected ? null : rk.id)}>
                  {isRackSelected ? 'Ẩn mặt đứng Planogram' : 'Xem mặt đứng Planogram'}
                </Button>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {levels.map(({ levelNo, bins: lvBins }) => (
                  <div key={levelNo} style={{ display: 'flex', alignItems: 'stretch', gap: 8 }}>
                    <div
                      style={{
                        width: 48,
                        flexShrink: 0,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        background: '#f0f5ff',
                        borderRadius: 6,
                        fontSize: 11,
                        fontWeight: 600,
                        color: '#2f54eb',
                      }}
                    >
                      Tầng {levelNo}
                    </div>
                    <div
                      style={{
                        flex: 1,
                        display: 'grid',
                        gridTemplateColumns: `repeat(auto-fill, minmax(156px, 1fr))`,
                        gap: 8,
                      }}
                    >
                      {lvBins.map((b) => (
                        <BinCard
                          key={b.id}
                          bin={b}
                          selected={selectedBinId === b.id}
                          taskMode={taskMode}
                          putawayInfo={putawayByBinId.get(b.id)}
                          fefoRank={fefoRankByBinId.get(b.id)}
                          dim={isDimmed(b)}
                          onSelect={(clicked) => onSelectBin(clicked.id)}
                          cardRef={selectedBinId === b.id ? selectedCardRef : null}
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        })}

        {/* Các ô sàn / ô chưa gắn kệ */}
        {z.looseBins.length > 0 && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(168px, 1fr))',
              gap: 8,
            }}
          >
            {z.looseBins.map((b) => (
              <BinCard
                key={b.id}
                bin={b}
                selected={selectedBinId === b.id}
                taskMode={taskMode}
                putawayInfo={putawayByBinId.get(b.id)}
                fefoRank={fefoRankByBinId.get(b.id)}
                dim={isDimmed(b)}
                onSelect={(clicked) => onSelectBin(clicked.id)}
                cardRef={selectedBinId === b.id ? selectedCardRef : null}
              />
            ))}
          </div>
        )}

        {z.racks.length === 0 && z.looseBins.length === 0 && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            Khu này chưa có ô nào. Tạo ô trong mục "Kho, khu, ô" hoặc tải tệp Excel sơ đồ kho.
          </Typography.Text>
        )}
      </Card>
    );
  };

  if (!allBins.length && !zones.length) {
    return (
      <Card>
        <Empty
          description={
            <div>
              <Typography.Paragraph strong style={{ marginBottom: 4 }}>
                Kho {wh?.code} chưa có Khu và Ô nào để hiển thị
              </Typography.Paragraph>
              <Typography.Text type="secondary">
                Bước 1: Tạo Khu & Ô trong tab "Kho, khu, ô" hoặc tải sơ đồ Excel (50 cm/ô) → Bước 2: Gán POG mặt hàng → Bước 3: Nhập hàng và điều hành trực tiếp trên sơ đồ.
              </Typography.Text>
            </div>
          }
        />
      </Card>
    );
  }

  return (
    <Space direction="vertical" size={12} style={{ width: '100%' }}>
      {/* Dải 4 thẻ KPI nghiệp vụ bấm lọc nhanh được ngay */}
      <Row gutter={[10, 10]}>
        {[
          { key: 'all', label: 'Tổng số ô', value: `${kpi.total} ô`, sub: `${zones.length} khu · ${racks.length} kệ`, color: '#1677ff', bg: '#f0f5ff' },
          { key: 'in_use', label: 'Đang chứa hàng', value: `${kpi.inUse} ô (${kpi.usagePct}%)`, sub: 'Bấm để chỉ xem ô có hàng', color: '#0958d9', bg: '#e6f4ff' },
          { key: 'empty', label: 'Ô còn trống', value: `${kpi.empty} ô`, sub: 'Sẵn sàng tiếp nhận hàng mới', color: '#389e0d', bg: '#f6ffed' },
          { key: 'alerts', label: 'Cảnh báo cần xử lý', value: `${kpi.alerts} ô`, sub: 'Hết hạn · sai ĐK · sai POG · khóa', color: kpi.alerts > 0 ? '#cf1322' : '#595959', bg: kpi.alerts > 0 ? '#fff2f0' : '#fafafa' },
        ].map((card) => {
          const active = quickFilter === card.key;
          return (
            <Col xs={12} md={6} key={card.key}>
              <div
                onClick={() => setQuickFilter(card.key)}
                role="button"
                tabIndex={0}
                style={{
                  background: card.bg,
                  border: active ? `2px solid ${card.color}` : '1px solid #f0f0f0',
                  borderRadius: 10,
                  padding: '10px 14px',
                  cursor: 'pointer',
                }}
              >
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {card.label}
                </Typography.Text>
                <div style={{ fontSize: 20, fontWeight: 700, color: card.color, lineHeight: 1.3 }}>{card.value}</div>
                <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                  {card.sub}
                </Typography.Text>
              </div>
            </Col>
          );
        })}
      </Row>

      {/* Phương án 2: Thanh chọn Chế độ Tác vụ WMS ("Bạn đang muốn làm gì?") */}
      <Card size="small" bodyStyle={{ padding: '10px 14px' }}>
        <Space wrap style={{ width: '100%', justifyContent: 'space-between' }}>
          <Space wrap>
            <Typography.Text strong style={{ fontSize: 12.5 }}>
              Chế độ làm việc:
            </Typography.Text>
            <Segmented
              options={TASK_MODES}
              value={taskMode}
              onChange={(val) => {
                setTaskMode(val);
                if (val === 'alerts') setQuickFilter('all');
              }}
            />
          </Space>
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder="Tìm mã ô, mặt hàng, số lô..."
            style={{ width: 230 }}
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
          />
        </Space>

        {(taskMode === 'putaway' || taskMode === 'picking') && (
          <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px dashed #f0f0f0', display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
            <Typography.Text strong style={{ fontSize: 12.5 }}>
              {taskMode === 'putaway' ? 'Chọn mặt hàng cần cất lên kệ:' : 'Chọn mặt hàng cần lấy xuất (FEFO):'}
            </Typography.Text>
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder="Chọn mặt hàng để sơ đồ tự chỉ dẫn ô..."
              style={{ width: 320 }}
              value={taskItemId}
              onChange={setTaskItemId}
              options={itemsList.map((it) => ({ value: it.id, label: `${it.code} – ${it.name}` }))}
            />
            {taskMode === 'putaway' && taskItemId && (
              <Tag color="green">
                Gợi ý {(putawayQ.data?.bins ?? []).filter((b) => !b.disabled).length} ô còn chỗ trống
              </Tag>
            )}
            {taskMode === 'picking' && taskItemId && (
              <Tag color="blue">
                Tìm thấy {fefoRankByBinId.size} ô khả dụng (xếp #1 → #{fefoRankByBinId.size} theo hạn dùng sớm nhất)
              </Tag>
            )}
          </div>
        )}
      </Card>

      {/* Phương án 1 + Split Panel: Luồng 3 làn bên trái & Chi tiết + Thao tác Ô bên phải */}
      <Row gutter={[14, 14]} align="top">
        <Col xs={24} xl={selectedBin ? 16 : 24}>
          {/* Thanh minh họa luồng đi của hàng trong kho */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              flexWrap: 'wrap',
              padding: '7px 12px',
              marginBottom: 10,
              borderRadius: 8,
              background: '#fafafa',
              border: '1px solid #f0f0f0',
              fontSize: 12,
            }}
          >
            <Tag color="green" style={{ margin: 0 }}>① Đầu vào (Khu nhận)</Tag>
            <ArrowRightOutlined style={{ color: '#8c8c8c' }} />
            <Tag color="blue" style={{ margin: 0 }}>② Lưu trữ (Khu · Kệ · Tầng × Ngăn)</Tag>
            <ArrowRightOutlined style={{ color: '#8c8c8c' }} />
            <Tag color="orange" style={{ margin: 0 }}>③ Đầu ra & Cảnh báo cần xử lý</Tag>
            <Typography.Text type="secondary" style={{ marginLeft: 'auto', fontSize: 11.5 }}>
              Bấm vào bất kỳ ô nào để xem lô hàng & thao tác Nhập / Xuất / Chuyển vị trí
            </Typography.Text>
          </div>

          <Row gutter={[12, 12]}>
            {/* Làn 1: Đầu vào (chỉ chiếm cột riêng khi kho có khu nhận hàng) */}
            {lanes.inboundZones.length > 0 && (
              <Col xs={24} lg={6}>
                <div style={{ marginBottom: 6 }}>
                  <Tag color="green">① ĐẦU VÀO – NHẬN HÀNG</Tag>
                </div>
                {lanes.inboundZones.map(renderZoneBlock)}
              </Col>
            )}

            {/* Làn 2: Khu lưu trữ chính (kệ & ô) */}
            <Col
              xs={24}
              lg={
                lanes.inboundZones.length > 0 && (lanes.outboundZones.length > 0 || lanes.alertBins.length > 0)
                  ? 12
                  : lanes.inboundZones.length > 0 || lanes.outboundZones.length > 0 || lanes.alertBins.length > 0
                    ? 17
                    : 24
              }
            >
              <div style={{ marginBottom: 6 }}>
                <Tag color="blue">② LƯU TRỮ – KHU, KỆ & Ô</Tag>
              </div>
              {lanes.storageZones.length > 0 ? (
                lanes.storageZones.map(renderZoneBlock)
              ) : (
                <Alert type="info" showIcon message="Kho này chỉ có khu nhận/xuất, chưa khai báo khu lưu trữ." />
              )}
            </Col>

            {/* Làn 3: Đầu ra & Cảnh báo xử lý ngay */}
            {(lanes.outboundZones.length > 0 || lanes.alertBins.length > 0) && (
              <Col xs={24} lg={lanes.inboundZones.length > 0 ? 6 : 7}>
                <div style={{ marginBottom: 6 }}>
                  <Tag color="orange">③ ĐẦU RA & CẦN XỬ LÝ</Tag>
                </div>
                {lanes.outboundZones.map(renderZoneBlock)}
                {lanes.alertBins.length > 0 && (
                  <Card
                    size="small"
                    style={{ borderLeft: '4px solid #cf1322' }}
                    title={
                      <Space size={6}>
                        <AlertOutlined style={{ color: '#cf1322' }} />
                        <span>Cần kiểm tra ({lanes.alertBins.length} ô)</span>
                      </Space>
                    }
                  >
                    <Space direction="vertical" size={6} style={{ width: '100%' }}>
                      {lanes.alertBins.slice(0, 12).map((b) => (
                        <div
                          key={b.id}
                          onClick={() => onSelectBin(b.id)}
                          role="button"
                          tabIndex={0}
                          style={{
                            padding: '6px 8px',
                            borderRadius: 6,
                            border: selectedBinId === b.id ? '1.5px solid #1677ff' : '1px solid #ffccc7',
                            background: '#fff2f0',
                            cursor: 'pointer',
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <Typography.Text strong style={{ fontSize: 12 }}>
                              {b.code}
                            </Typography.Text>
                            <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                              Khu {b.zoneCode}
                            </Typography.Text>
                          </div>
                          <Space size={4} wrap style={{ marginTop: 4 }}>
                            {binAlertTags(b).map((t) => (
                              <Tag key={t.key} color={t.color} style={{ margin: 0, fontSize: 10 }}>
                                {t.label}
                              </Tag>
                            ))}
                          </Space>
                        </div>
                      ))}
                    </Space>
                  </Card>
                )}
              </Col>
            )}
          </Row>
        </Col>

        {/* Bảng Chi tiết Ô & Nút thao tác nghiệp vụ cố định bên phải */}
        {selectedBin && (
          <Col xs={24} xl={8}>
            <Card
              size="small"
              style={{ position: 'sticky', top: 12, borderColor: '#91caff', boxShadow: '0 4px 16px rgba(22,119,255,0.08)' }}
              title={
                <Space>
                  <InboxOutlined style={{ color: '#1677ff' }} />
                  <span>Ô {selectedBin.code}</span>
                  <Tag color={selectedBin.status === 'locked' ? 'default' : selectedBin.stocks.length ? 'blue' : 'green'}>
                    {selectedBin.statusLabel}
                  </Tag>
                </Space>
              }
              extra={
                <Button size="small" type="text" onClick={() => onSelectBin(null)}>
                  Đóng
                </Button>
              }
            >
              <Descriptions size="small" column={1} bordered style={{ marginBottom: 12 }}>
                <Descriptions.Item label="Vị trí">
                  Kho {wh?.code} › Khu {selectedBin.zoneCode}
                  {selectedBin.rackCode ? ` › Kệ ${selectedBin.rackCode} (T${selectedBin.levelNo ?? '—'}–N${selectedBin.bayNo ?? '—'})` : ' (Ô sàn)'}
                </Descriptions.Item>
                <Descriptions.Item label="Sức chứa">
                  {selectedBin.pogMaxPacks != null
                    ? `${selectedBin.currentPacks ?? 0} / ${selectedBin.pogMaxPacks} kiện (còn ${selectedBin.emptyPackSlots ?? 0} kiện)`
                    : selectedBin.capacity
                      ? `${selectedBin.load ?? 0} / ${selectedBin.capacity} ${selectedBin.capacityUnit}`
                      : 'Chưa giới hạn sức chứa'}
                </Descriptions.Item>
                <Descriptions.Item label="Quy hoạch POG">
                  {selectedBin.pogItems?.length
                    ? selectedBin.pogItems.map((p) => `${p.itemCode} (tối đa ${p.maxPacks ?? '—'} kiện)`).join(', ')
                    : 'Chưa gắn mặt hàng cố định'}
                </Descriptions.Item>
              </Descriptions>

              {binAlertTags(selectedBin).length > 0 && (
                <Alert
                  type="error"
                  showIcon
                  style={{ marginBottom: 12 }}
                  message={binAlertTags(selectedBin).map((t) => t.label).join(' · ')}
                />
              )}

              <Typography.Text strong style={{ display: 'block', marginBottom: 6 }}>
                Hàng đang có trong ô ({selectedBin.stocks.length} dòng):
              </Typography.Text>
              {selectedBin.stocks.length > 0 ? (
                <Space direction="vertical" size={6} style={{ width: '100%', marginBottom: 12 }}>
                  {selectedBin.stocks.map((s, idx) => (
                    <div
                      key={`${s.itemId}-${s.lotId ?? 'nolot'}-${idx}`}
                      style={{ padding: '7px 10px', borderRadius: 6, background: '#fafafa', border: '1px solid #f0f0f0' }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                        <Typography.Text strong style={{ fontSize: 12.5 }}>
                          {s.itemCode} – {s.itemName}
                        </Typography.Text>
                        <Tag color="blue" style={{ margin: 0 }}>
                          {fmtQty(s.qty)} {s.baseUnitCode}
                        </Tag>
                      </div>
                      <Space size={8} wrap style={{ marginTop: 4, fontSize: 11.5 }}>
                        {s.lotNo && <span>Lô: <b>{s.lotNo}</b></span>}
                        {s.expDate && (
                          <Tag color={s.isExpired ? 'red' : 'green'} style={{ margin: 0, fontSize: 11 }}>
                            HSD: {s.expDate}{s.isExpired ? ' (Hết hạn)' : ''}
                          </Tag>
                        )}
                      </Space>
                    </div>
                  ))}
                </Space>
              ) : (
                <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 12 }}>
                  Ô đang trống — có thể bấm "Nhập hàng vào ô này" bên dưới.
                </Typography.Paragraph>
              )}

              <Divider style={{ margin: '10px 0' }} />
              <Typography.Text strong style={{ display: 'block', marginBottom: 8 }}>
                Thao tác nghiệp vụ tại ô này:
              </Typography.Text>
              <Space direction="vertical" size={8} style={{ width: '100%' }}>
                <Row gutter={[8, 8]}>
                  {can('INV_RECEIPT', 'create') && (
                    <Col span={12}>
                      <Button
                        type="primary"
                        icon={<ImportOutlined />}
                        block
                        disabled={selectedBin.status === 'locked'}
                        onClick={() => openQuickDoc('NK', selectedBin)}
                      >
                        Nhập vào ô
                      </Button>
                    </Col>
                  )}
                  {can('INV_ISSUE', 'create') && (
                    <Col span={12}>
                      <Button
                        icon={<ExportOutlined />}
                        block
                        disabled={!selectedBin.stocks.length || selectedBin.status === 'locked'}
                        onClick={() => openQuickDoc('XK', selectedBin)}
                      >
                        Xuất từ ô
                      </Button>
                    </Col>
                  )}
                  {can('INV_TRANSFER', 'create') && (
                    <Col span={12}>
                      <Button
                        icon={<SwapOutlined />}
                        block
                        disabled={!selectedBin.stocks.length || selectedBin.status === 'locked'}
                        onClick={() => openQuickDoc('CK', selectedBin)}
                      >
                        Chuyển vị trí
                      </Button>
                    </Col>
                  )}
                  <Col span={12}>
                    <Button
                      icon={<QrcodeOutlined />}
                      block
                      loading={qrDownloading}
                      onClick={() => handleDownloadBinQr(selectedBin)}
                    >
                      Tải QR ô
                    </Button>
                  </Col>
                </Row>

                <Space wrap style={{ width: '100%', justifyContent: 'space-between' }}>
                  {can('CAT_WAREHOUSE', 'update') && (
                    <Button size="small" icon={<EditOutlined />} onClick={() => onOpenPogEditor(selectedBin.id)}>
                      Chỉnh POG & Chi tiết
                    </Button>
                  )}
                  {can('REPORT', 'view') && (
                    <Button
                      size="small"
                      icon={<UnorderedListOutlined />}
                      onClick={() => navigate(`/reports?tab=by-location&warehouseIds=${wh.id}&binId=${selectedBin.id}`)}
                    >
                      Báo cáo tồn ô
                    </Button>
                  )}
                </Space>
              </Space>
            </Card>
          </Col>
        )}
      </Row>

      {docModal.open && (
        <InventoryDocModal
          docType={docModal.docType}
          docId={null}
          initialValues={docModal.initialValues}
          open={docModal.open}
          onClose={() => setDocModal({ open: false, docType: 'NK', initialValues: null })}
          onChanged={() => {
            setDocModal({ open: false, docType: 'NK', initialValues: null });
            onChanged?.();
          }}
        />
      )}
    </Space>
  );
}
