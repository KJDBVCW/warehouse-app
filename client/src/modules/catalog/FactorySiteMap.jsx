import { useId } from 'react';
import { STRUCTURE_KIND_LABELS, WAREHOUSE_TYPE_COLORS } from '../../api/layout.js';

const structureColors = {
  factory: '#8771a0',
  parking: '#7e878c',
  staging_in: '#bd863d',
  staging_out: '#ab7661',
  office: '#a96180',
  other: '#847565',
};
const gateColor = '#305b4b';
const roadColor = '#a38a70';
const meterFormat = new Intl.NumberFormat('vi-VN');
const formatMeters = (cm) => `${meterFormat.format(cm / 100)} m`;

function readLabel(label, width, fontSize) {
  const limit = Math.max(1, Math.floor(width / (fontSize * 0.72)));
  return label.length > limit ? `${label.slice(0, limit - 1)}…` : label;
}

const sampleWarehouse = (code, name, type, x, y, w, h) => ({
  id: code, code, name, type, typeLabel: name,
  siteXCm: x, siteYCm: y, siteFootprintW: w, siteFootprintH: h,
});

export const factorySiteExample = {
  site: {
    lengthCm: 10000, widthCm: 6200, hasConfiguredDimensions: true,
    gates: [
      { wall: 'left', offsetCm: 2480, widthCm: 950, label: 'Cổng nhận' },
      { wall: 'right', offsetCm: 2480, widthCm: 950, label: 'Cổng xuất' },
    ],
    roads: [
      { xCm: 0, yCm: 2480, lengthCm: 10000, widthCm: 950, label: 'Đường nội bộ' },
      { xCm: 4970, yCm: 3430, lengthCm: 1020, widthCm: 2770, label: 'Lối xe nâng' },
    ],
    structures: [
      { kind: 'staging_in', label: 'Khu nhận hàng', xCm: 400, yCm: 450, lengthCm: 1750, widthCm: 1580 },
      { kind: 'factory', label: 'Xưởng sản xuất', xCm: 4270, yCm: 450, lengthCm: 3100, widthCm: 1580 },
      { kind: 'office', label: 'Văn phòng', xCm: 7750, yCm: 450, lengthCm: 1850, widthCm: 1580 },
      { kind: 'staging_out', label: 'Khu bàn giao', xCm: 7890, yCm: 3850, lengthCm: 1710, widthCm: 1900 },
    ],
  },
  warehouses: [
    sampleWarehouse('K-NVL', 'Kho nguyên vật liệu', 'raw', 2450, 450, 1510, 1580),
    sampleWarehouse('K-TP', 'Kho thành phẩm', 'finished', 400, 3850, 2650, 1900),
    sampleWarehouse('K-XL', 'Kho xử lý', 'processing', 3350, 3850, 1340, 1900),
    sampleWarehouse('K-HUY', 'Kho hàng hủy', 'disposal', 6280, 3850, 1300, 1900),
  ],
};

export default function FactorySiteMap({ site, warehouses, onSelectWarehouse, previewLabel }) {
  const id = useId();
  const { lengthCm, widthCm, gates, roads, structures } = site;
  const scale = Math.min(860 / lengthCm, 475 / widthCm);
  const width = lengthCm * scale;
  const height = widthCm * scale;
  const pad = 46;
  const box = (x, y, w, h) => ({ x: pad + x * scale, y: pad + y * scale, width: w * scale, height: h * scale });
  const scaleCm = [10000, 5000, 1000, 500, 100, 50, 10].find((n) => n * scale <= width / 5);
  const legend = new Map();
  const addLegend = (label, color) => legend.set(`${label}.${color}`, { label, color });
  if (gates.length) addLegend('Cổng ra / vào', gateColor);
  if (roads.length) addLegend('Đường nội bộ', roadColor);
  for (const structure of structures) {
    addLegend(STRUCTURE_KIND_LABELS[structure.kind] || 'Công trình khác', structureColors[structure.kind] || structureColors.other);
  }
  for (const warehouse of warehouses) {
    const color = warehouse.displayColor || WAREHOUSE_TYPE_COLORS[warehouse.type] || '#1677ff';
    addLegend(warehouse.typeLabel, color);
  }

  return (
    <section className="stock-map-board factory-site-board" aria-label="Mặt bằng khuôn viên">
      <div className="stock-map-heading">
        <div>
          <h3>{previewLabel ?? 'Mặt bằng khuôn viên'}</h3>
          <span>{site.hasConfiguredDimensions ? 'Kích thước khuôn viên' : 'Kích thước khung mặc định'} · {formatMeters(lengthCm)} × {formatMeters(widthCm)}</span>
        </div>
        {!previewLabel && <span>{onSelectWarehouse ? 'Chọn kho để xem khu, kệ và ô' : 'Bố trí minh họa'}</span>}
      </div>
      <div className="stock-map-scroll">
        <svg className="stock-map-svg factory-site-svg"
          viewBox={`0 0 ${width + pad * 2} ${height + pad * 2}`}
          role="group" aria-label="Sơ đồ mặt bằng nhìn từ trên xuống">
          <defs>
            <pattern id={`${id}-yard`} width="12" height="12" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="0.8" fill="#e7dccb" />
            </pattern>
          </defs>
          <g transform="translate(46 23)" aria-label="Hướng Bắc">
            <path d="M0 8 L6 -7 L12 8 L6 4 Z" fill="#6a4739" />
            <text x="18" y="5" fontSize="12" fontWeight="700" fill="#594336">Bắc</text>
          </g>
          {scaleCm && (
            <g transform={`translate(${pad + width - scaleCm * scale} ${pad - 15})`}>
              <path d={`M0 -5 v5 h${scaleCm * scale} v-5`} fill="none" stroke="#594336" strokeWidth="1.5" />
              <text x={scaleCm * scale / 2} y="-8" textAnchor="middle" fontSize="11" fill="#594336">{formatMeters(scaleCm)}</text>
            </g>
          )}
          <rect x={pad} y={pad} width={width} height={height} fill="#fffdf8" />
          <rect x={pad} y={pad} width={width} height={height} fill={`url(#${id}-yard)`} stroke="#7c5d49" strokeWidth="2.5" />

          {roads.map((road, index) => {
            const rect = box(road.xCm, road.yCm, road.lengthCm, road.widthCm);
            const { x, y, width: w, height: h } = rect;
            const isHorizontal = w >= h;
            const cx = x + w / 2;
            const cy = y + h / 2;
            return (
              <g key={index}>
                <title>{road.label}</title>
                <rect {...rect} fill="#eee4d5" stroke={roadColor} />
                <line x1={isHorizontal ? x : cx} y1={isHorizontal ? cy : y}
                  x2={isHorizontal ? x + w : cx} y2={isHorizontal ? cy : y + h}
                  stroke={roadColor} strokeDasharray="9 5" />
                {Math.min(w, h) >= 19 && (
                  <text className="factory-site-road-label" x={cx} y={cy} dominantBaseline="central"
                    textAnchor="middle" fontSize="12" transform={isHorizontal ? undefined : `rotate(-90 ${cx} ${cy})`}>
                    {readLabel(road.label, Math.max(w, h) - 14, 12)}
                  </text>
                )}
              </g>
            );
          })}

          {structures.map((structure, index) => {
            const rect = box(structure.xCm, structure.yCm, structure.lengthCm, structure.widthCm);
            const color = structureColors[structure.kind] || structureColors.other;
            return (
              <g key={index}>
                <title>{structure.label}</title>
                <rect {...rect} className="factory-site-footprint" style={{ '--site-color': color }} />
                {rect.width >= 48 && rect.height >= 24 && (
                  <text x={rect.x + rect.width / 2} y={rect.y + rect.height / 2} dominantBaseline="central"
                    textAnchor="middle" fontSize="12" fontWeight="700" fill="#372b23">
                    {readLabel(structure.label, rect.width - 10, 12)}
                  </text>
                )}
              </g>
            );
          })}

          {warehouses.map((warehouse) => {
            const rect = box(warehouse.siteXCm, warehouse.siteYCm, warehouse.siteFootprintW, warehouse.siteFootprintH);
            const color = warehouse.displayColor || WAREHOUSE_TYPE_COLORS[warehouse.type] || '#1677ff';
            const hasAlert = [warehouse.expiredLotBins, warehouse.wrongConditionBins, warehouse.quarantineLotBins, warehouse.openReplenishmentCount].some((count) => count > 0);
            const title = `${warehouse.code} · ${warehouse.name}${warehouse.totalBins == null ? '' : ` · ${warehouse.totalBins} ô · ${warehouse.usagePct}% ô có hàng`}${hasAlert ? ' · Có cảnh báo' : ''}`;
            const open = onSelectWarehouse ? () => onSelectWarehouse(warehouse.id) : undefined;
            const labelWidth = rect.width - (hasAlert ? 34 : 16);
            return (
              <g key={warehouse.id} className={open ? 'stock-map-target' : undefined}
                role={open ? 'button' : undefined} tabIndex={open ? 0 : undefined} aria-label={open ? `Mở kho ${title}` : undefined}
                onClick={open} onKeyDown={open ? (event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    open();
                  }
                } : undefined}>
                <title>{title}</title>
                <rect {...rect} className="factory-site-footprint" style={{ '--site-color': color }} />
                <path d={`M${rect.x} ${rect.y} h${rect.width} v${Math.min(rect.height, 5)} H${rect.x} Z`}
                  fill={color} pointerEvents="none" />
                {labelWidth >= 24 && rect.height >= 26 && (
                  <text x={rect.x + 8} y={rect.y + 23} fill="#30241f" fontSize="14" fontWeight="750">
                    {readLabel(warehouse.code, labelWidth, 14)}
                  </text>
                )}
                {labelWidth >= 34 && rect.height >= 46 && (
                  <text x={rect.x + 8} y={rect.y + 41} fill="#47372e" fontSize="12">
                    {readLabel(warehouse.name, labelWidth, 12)}
                  </text>
                )}
                {warehouse.totalBins != null && rect.width >= 105 && rect.height >= 68 && (
                  <text x={rect.x + 8} y={rect.y + rect.height - 9} fontSize="10" fill="#47372e">
                    {readLabel(`${warehouse.totalBins} ô · ${warehouse.usagePct}% có hàng`, rect.width - 16, 10)}
                  </text>
                )}
                {hasAlert && rect.width >= 34 && rect.height >= 26 && (
                  <text x={rect.x + rect.width - 12} y={rect.y + 22} textAnchor="middle" fontSize="15" fontWeight="800" fill="#913617">!</text>
                )}
              </g>
            );
          })}

          {gates.map((gate, index) => {
            const vertical = gate.wall === 'left' || gate.wall === 'right';
            const offset = gate.offsetCm * scale;
            const size = gate.widthCm * scale;
            const cx = vertical ? pad + (gate.wall === 'right' ? width : 0) : pad + offset + size / 2;
            const cy = vertical ? pad + offset + size / 2 : pad + (gate.wall === 'bottom' ? height : 0);
            return (
              <g key={index} transform={`translate(${cx} ${cy})${vertical ? ' rotate(-90)' : ''}`}>
                <title>{gate.label}</title>
                <rect x={-size / 2} y="-10" width={size} height="20" fill={gateColor} />
                {size >= 26 && (
                  <text y="4" textAnchor="middle" fontSize="10" fontWeight="700" fill="#fff">
                    {readLabel(gate.label, size - 4, 10)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
      {legend.size > 0 && (
        <div className="stock-map-legend" aria-label="Chú giải khuôn viên">
          {[...legend.entries()].map(([key, { label, color }]) => (
            <span key={key}><i style={{ background: color }} />{label}</span>
          ))}
        </div>
      )}
    </section>
  );
}
