import { useId } from 'react';
import { Button, Empty } from 'antd';

const isRect = (x, y, w, h) => x != null && y != null && w > 0 && h > 0;
const hasZoneRect = (z) => isRect(z.xCm, z.yCm, z.lengthCm, z.widthCm);
const hasRackRect = (r) => isRect(r.xCm, r.yCm, r.footprintW, r.footprintH);
const hasBinRect = (b) => isRect(b.xCm, b.yCm, b.widthCm, b.depthCm);
const actionable = (label, action) => action ? {
  role: 'button', tabIndex: 0, 'aria-label': label, className: 'stock-map-target', onClick: action,
  onKeyDown: (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      action();
    }
  },
} : {};

export function hasWarehouseGeometry(plan) {
  const { warehouse, zones = [], racks = [], floorBins = [] } = plan ?? {};
  return warehouse?.lengthCm >= 100 && warehouse?.widthCm >= 100 &&
    (zones.some(hasZoneRect) || racks.some(hasRackRect) || floorBins.some(hasBinRect) ||
      !!warehouse.doors?.length || !!warehouse.aisles?.length);
}

const demoZones = [
  { id: 1, code: 'NH', name: 'Khu tiếp nhận và QC 01', xCm: 0, yCm: 0, lengthCm: 880, widthCm: 520, displayColor: '#d68c28' },
  { id: 2, code: 'NVL', name: 'Khu nguyên vật liệu 01', xCm: 0, yCm: 720, lengthCm: 1230, widthCm: 700, displayColor: '#26757e' },
  { id: 3, code: 'TP', name: 'Khu thành phẩm 01', xCm: 1490, yCm: 720, lengthCm: 910, widthCm: 700, displayColor: '#527945' },
  { id: 4, code: 'XL', name: 'Khu chờ xử lý 01', xCm: 1120, yCm: 0, lengthCm: 590, widthCm: 520, displayColor: '#a36b94' },
  { id: 5, code: 'XH', name: 'Khu chờ xuất hàng 01', xCm: 1830, yCm: 0, lengthCm: 570, widthCm: 520, displayColor: '#6865a8' },
];
export const warehouseMapExample = {
  warehouse: { lengthCm: 2400, widthCm: 1420,
    doors: [{ wall: 'left', offsetCm: 140, widthCm: 240, type: 'in' }, { wall: 'right', offsetCm: 140, widthCm: 240, type: 'out' }],
    aisles: [{ xCm: 0, yCm: 540, lengthCm: 2400, widthCm: 160 }, { xCm: 1260, yCm: 700, lengthCm: 200, widthCm: 720 }] },
  zones: demoZones,
  racks: [120, 480, 840, 1550, 1810, 2070].map((xCm, index) => ({
    id: index + 1, code: (index < 3 ? 'N' : 'T') + '-0' + (index % 3 + 1), zoneId: index < 3 ? 2 : 3,
    xCm, yCm: 875, footprintW: 160, footprintH: 470, baysPerLevel: 4,
  })),
  floorBins: [180, 420, 1190, 1410, 1900, 2130].map((xCm, index) => ({
    id: index + 1, code: ['NH-01', 'NH-02', 'XL-01', 'XL-02', 'XH-01', 'XH-02'][index],
    zoneId: index < 2 ? 1 : index < 4 ? 4 : 5, xCm, yCm: 205, widthCm: 175, depthCm: 180,
  })),
};

function ZoneGroups({ zones, racks, bins, onSelectRack, onSelectBin }) {
  return <div className="stock-map-zones">
    {zones.map((zone) => {
      const zoneRacks = racks.filter((rack) => rack.zoneId === zone.id);
      const zoneBins = bins.filter((bin) => bin.zoneId === zone.id);
      return <section className="stock-map-zone-card" style={{ '--zone-color': zone.displayColor ?? '#54748b' }} key={zone.id}>
        <div className="stock-map-zone-title"><span>{zone.code}</span><strong>{zone.name}</strong></div>
        <div className="stock-map-zone-tiles">
          {zoneRacks.map((r) => <button type="button" key={r.id} onClick={() => onSelectRack(r.id)} data-highlighted={r.highlighted || undefined}>
            <span className="stock-map-mini-rack" aria-hidden="true" />
            <span><strong>Kệ {r.code}</strong><small>{r.usedBins}/{r.totalSlots} ô đang dùng</small></span>
          </button>)}
          {zoneBins.map((b) => <button type="button" key={b.id} onClick={() => onSelectBin(b.id)} data-highlighted={b.highlighted || undefined}>
            <span className="stock-map-mini-bin" aria-hidden="true" />
            <span><strong>Ô {b.code}</strong><small>{b.stocks?.length ? 'Có hàng' : 'Trống'}</small></span>
          </button>)}
          {!zoneRacks.length && !zoneBins.length && <small>Chưa có kệ hoặc ô.</small>}
        </div>
      </section>;
    })}
  </div>;
}

function FloorDrawing({ plan, onSelectRack, onSelectBin, selectedRackId, zoom }) {
  const id = useId();
  const { warehouse, zones, racks, floorBins } = plan;
  const s = Math.min(960 / warehouse.lengthCm, 590 / warehouse.widthCm);
  const pad = 32;
  const w = warehouse.lengthCm * s;
  const h = warehouse.widthCm * s;
  const rect = (xCm, yCm, widthCm, depthCm) => ({ x: pad + xCm * s, y: pad + yCm * s, width: widthCm * s, height: depthCm * s });
  const colorOf = (zoneId) => zones.find((zone) => zone.id === zoneId)?.displayColor ?? '#52738a';

  return <div className="stock-map-scroll">
    <svg viewBox={`0 0 ${w + pad * 2} ${h + pad * 2}`} className="stock-map-svg"
      style={{ width: `${zoom * 100}%`, minWidth: `${520 * zoom}px` }} aria-label="Mặt bằng nhìn từ trên xuống">
      <defs><marker id={id + '-aisle'} markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto-start-reverse">
        <path d="M0 0 L6 3 L0 6 Z" fill="#715238" />
      </marker></defs>
      <rect x={pad} y={pad} width={w} height={h} fill="#fffdf8" stroke="#423833" strokeWidth="2" />
      {zones.filter(hasZoneRect).map((z) => {
        const box = rect(z.xCm, z.yCm, z.lengthCm, z.widthCm);
        return <g key={z.id}>
          <title>{z.code + ' · ' + z.name}</title>
          <rect {...box} fill={z.displayColor} fillOpacity=".16" stroke={z.displayColor} strokeOpacity=".85" strokeWidth="1.5" />
        </g>;
      })}
      {(warehouse.aisles ?? []).filter((a) => isRect(a.xCm, a.yCm, a.lengthCm, a.widthCm)).map((a, index) => {
        const box = rect(a.xCm, a.yCm, a.lengthCm, a.widthCm);
        const vertical = box.height > box.width;
        const cx = box.x + box.width / 2;
        const cy = box.y + box.height / 2;
        const canDraw = Math.max(box.width, box.height) > 45 && Math.min(box.width, box.height) > 12;
        return <g key={index}>
          <rect {...box} fill="#f1e7d8" />
          {canDraw && <>
            <line x1={vertical ? cx : box.x + 12} x2={vertical ? cx : box.x + box.width - 12}
              y1={vertical ? box.y + 12 : cy} y2={vertical ? box.y + box.height - 12 : cy}
              stroke="#715238" strokeWidth="1.5" markerStart={`url(#${id}-aisle)`} markerEnd={`url(#${id}-aisle)`} />
            {Math.max(box.width, box.height) > 95 && <text x={cx} y={cy + 4} textAnchor="middle" fontSize="12"
              transform={vertical ? `rotate(-90 ${cx} ${cy})` : undefined}
              fill="#503522" stroke="#f1e7d8" strokeWidth="6" paintOrder="stroke" fontWeight="700">Lối đi</text>}
          </>}
        </g>;
      })}
      {zones.filter(hasZoneRect).map((z) => {
        const { x, y, width, height } = rect(z.xCm, z.yCm, z.lengthCm, z.widthCm);
        const title = width > 160 ? z.code + ' · ' + z.name : z.code;
        const capacity = Math.max(4, Math.floor((width - 17) / 7));
        const label = title.length > capacity ? title.slice(0, capacity - 1) + '…' : title;
        return width > 38 && height > 22 && <text key={z.id} x={x + 9} y={y + 18} fontSize="13"
          fill="#302a26" fontWeight="700" stroke="#fffdf8" strokeWidth="3" paintOrder="stroke">{label}</text>;
      })}
      {racks.filter(hasRackRect).map((r) => {
        const box = rect(r.xCm, r.yCm, r.footprintW, r.footprintH);
        const vertical = box.height > box.width;
        const segments = Math.min(45, r.baysPerLevel ?? 1);
        const stroke = r.alerts?.hasAnyAlert ? '#b42e24' : r.id === selectedRackId || r.highlighted ? '#1f5598' : '#fffdf8';
        const label = `Kệ ${r.code}${r.fillPct != null ? ` · ${r.fillPct}% ô đang dùng` : ''}`;
        return <g key={r.id} {...actionable(label, onSelectRack && (() => onSelectRack(r.id)))}>
          <title>{label}</title>
          <rect {...box} rx="3" fill={colorOf(r.zoneId)} stroke={stroke} strokeWidth={r.alerts?.hasAnyAlert || r.highlighted || r.id === selectedRackId ? 3 : 1} />
          {Array.from({ length: Math.max(0, segments - 1) }, (_, index) => {
            const fraction = (index + 1) / segments;
            const x = box.x + (vertical ? 0 : box.width * fraction);
            const y = box.y + (vertical ? box.height * fraction : 0);
            return <line key={index} x1={x} y1={y} x2={x + (vertical ? box.width : 0)} y2={y + (vertical ? 0 : box.height)}
              stroke="#fff" strokeOpacity=".65" />;
          })}
          {box.width > 28 && box.height > 17 && <text x={box.x + box.width / 2} y={box.y + 14}
            fill="white" stroke="#29312e" strokeWidth="2.5" paintOrder="stroke" textAnchor="middle" fontSize="11" fontWeight="700">{r.code}</text>}
        </g>;
      })}
      {floorBins.filter(hasBinRect).map((b) => {
        const box = rect(b.xCm, b.yCm, b.widthCm, b.depthCm);
        return <g key={b.id} {...actionable('Ô ' + b.code, onSelectBin && (() => onSelectBin(b.id)))}>
          <title>Ô {b.code}</title>
          <rect {...box} rx="3" fill={colorOf(b.zoneId)} fillOpacity={b.stocks?.length ? '.95' : '.56'}
            stroke={b.highlighted ? '#1f5598' : b.hasExpiredLot || b.hasWrongCondition || b.hasQuarantineLot ? '#b42e24' : '#fffdf8'}
            strokeWidth={b.highlighted || b.hasExpiredLot || b.hasWrongCondition || b.hasQuarantineLot ? 3 : 1.4} />
          {box.width > 35 && box.height > 20 && <text x={box.x + box.width / 2} y={box.y + box.height / 2 + 4}
            fill="white" stroke="#29312e" strokeWidth="2.5" paintOrder="stroke" textAnchor="middle" fontSize="11" fontWeight="700">Ô {b.code}</text>}
        </g>;
      })}
      {(warehouse.doors ?? []).map((door, index) => {
        const vertical = door.wall === 'left' || door.wall === 'right';
        const offset = door.offsetCm * s;
        const span = door.widthCm * s;
        const x = vertical ? (door.wall === 'left' ? pad - 6 : pad + w - 6) : pad + offset;
        const y = vertical ? pad + offset : door.wall === 'bottom' ? pad + h - 6 : pad - 6;
        const label = door.type === 'out' ? 'Cửa xuất' : 'Cửa nhập';
        const width = vertical ? 12 : span;
        const height = vertical ? span : 12;
        const cx = x + width / 2;
        const cy = y + height / 2;
        return <g key={index}>
          <title>{label}</title>
          <rect x={x} y={y} width={width} height={height} fill={door.type === 'out' ? '#9d352e' : '#235b51'} />
          {span >= 48 && <text x={cx} y={cy + 3} fill="#fff" textAnchor="middle" fontSize="9" fontWeight="700"
            transform={vertical ? `rotate(-90 ${cx} ${cy})` : undefined}>{label}</text>}
        </g>;
      })}
    </svg>
  </div>;
}

export default function WarehouseFloorMap({ plan, example, onSelectRack, onSelectBin, selectedRackId, zoom = 1, onOpenExample }) {
  const drawn = hasWarehouseGeometry(plan);
  const { warehouse, zones = [], racks = [], floorBins = [] } = plan;
  const leftRacks = drawn ? racks.filter((rack) => !hasRackRect(rack)) : racks;
  const leftBins = drawn ? floorBins.filter((bin) => !hasBinRect(bin)) : floorBins;
  const leftZones = drawn ? zones.filter((zone) => !hasZoneRect(zone) ||
    leftRacks.some((rack) => rack.zoneId === zone.id) || leftBins.some((bin) => bin.zoneId === zone.id)) : zones;
  const outside = [...leftRacks, ...leftBins].filter((location) => !leftZones.some((zone) => zone.id === location.zoneId));
  const logicalZones = outside.length ? [...leftZones, { id: null, code: '—', name: 'Vị trí ngoài khu' }] : leftZones;
  const unassigned = (locations) => locations.map((location) =>
    outside.includes(location) ? { ...location, zoneId: null } : location);

  return <section className={example ? 'stock-map-board stock-map-example' : 'stock-map-board'}
    aria-label={example ? 'Sơ đồ mẫu' : 'Sơ đồ kho'}>
    <div className="stock-map-heading">
      <div><h3>{example ? 'Mặt bằng minh họa' : drawn ? 'Mặt bằng kho' : 'Sơ đồ theo khu'}</h3>
        <span>{drawn ? `${warehouse.lengthCm / 100} × ${warehouse.widthCm / 100} m` : 'Chưa có mặt bằng theo tỷ lệ'}</span></div>
      {!drawn && onOpenExample && <Button onClick={onOpenExample}>Xem mặt bằng minh họa</Button>}
    </div>
    {drawn && <FloorDrawing plan={plan} onSelectRack={onSelectRack} onSelectBin={onSelectBin} selectedRackId={selectedRackId} zoom={zoom} />}
    {logicalZones.length > 0 && <>
      {drawn && <h4>Vị trí chưa đặt trên mặt bằng</h4>}
      <ZoneGroups zones={logicalZones} racks={unassigned(leftRacks)} bins={unassigned(leftBins)} onSelectRack={onSelectRack} onSelectBin={onSelectBin} />
    </>}
    {!drawn && logicalZones.length === 0 && <Empty description="Kho chưa có khu, kệ hoặc ô." />}
    {(drawn || zones.length > 0) && <div className="stock-map-legend" aria-label="Chú giải">
      {zones.map((zone) => <span key={zone.id}><i style={{ background: zone.displayColor }} />{zone.code} · {zone.name}</span>)}
      {drawn && !!warehouse.aisles?.length && <span><i style={{ background: '#f1e7d8' }}>↔</i>Lối đi</span>}
      {drawn && !example && <span><i style={{ border: '2px solid #b42e24' }} />Vị trí có cảnh báo</span>}
    </div>}
  </section>;
}
