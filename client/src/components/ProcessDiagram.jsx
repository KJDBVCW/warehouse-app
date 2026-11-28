import { Card, Tooltip } from 'antd';
import { useNavigate } from 'react-router-dom';

const GREEN = '#27500a';
const MUTED = '#888780';

function DiagramNode({ node, onSelect }) {
  const { Icon } = node;
  const active = !!node.allowed && !node.disabled;
  const tip = node.tooltip || (node.disabled ? 'Ngoài phạm vi kho vận / mở rộng sau' : active ? node.actionHint || `Mở ${node.label}` : 'Bạn không có quyền thực hiện');

  return (
    <Tooltip title={tip}>
      <div
        role="button"
        tabIndex={active ? 0 : -1}
        aria-disabled={!active}
        className="process-node"
        onClick={() => active && onSelect?.(node)}
        onKeyDown={(e) => active && e.key === 'Enter' && onSelect?.(node)}
        style={{
          position: 'absolute',
          left: node.x,
          top: node.y,
          transform: 'translate(-50%, -50%)',
          width: 146,
          textAlign: 'center',
          cursor: active ? 'pointer' : 'default',
          opacity: active ? 1 : 0.48,
          userSelect: 'none',
        }}
      >
        <div
          className="process-tile"
          style={{
            width: 56,
            height: 56,
            margin: '0 auto 6px',
            borderRadius: 12,
            background: active ? '#f2f7ec' : '#f4f4f2',
            border: `1px solid ${active ? '#c0dd97' : '#e0dfd9'}`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 25,
            color: active ? GREEN : MUTED,
            transition: 'background 0.15s',
          }}
        >
          <Icon />
        </div>
        <div style={{ fontSize: 13, fontWeight: 500, lineHeight: 1.3, color: active ? '#1f2d30' : MUTED }}>
          {node.label}
        </div>
      </div>
    </Tooltip>
  );
}

/**
 * Sơ đồ Quy trình nghiệp vụ trục ngang dùng chung cho Mua hàng, Bán hàng, Hóa đơn
 * (đồng bộ hoàn toàn phong cách với tab Quy trình của phân hệ Kho).
 */
export default function ProcessDiagram({
  title,
  nodes = [],
  shortcuts = [],
  width = 860,
  height = 370,
  axisY = 185,
  axisStartX = 60,
  leftBracket = null,
  onSelectNode,
}) {
  const navigate = useNavigate();
  const line = { stroke: '#b4b2a9', strokeWidth: 1.5, fill: 'none' };

  return (
    <div style={{ maxWidth: 920, margin: '0 auto' }}>
      <Card title={<div style={{ textAlign: 'center', fontWeight: 700 }}>{title}</div>} styles={{ body: { padding: 12 } }}>
        <div style={{ overflowX: 'auto' }}>
          <div style={{ position: 'relative', width, height, margin: '0 auto' }}>
            <svg width={width} height={height} style={{ position: 'absolute', inset: 0 }} aria-hidden="true">
              <defs>
                <marker id="proc-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="8" markerHeight="8" orient="auto">
                  <path d="M0,0 L10,5 L0,10" fill="none" stroke="#b4b2a9" strokeWidth="1.5" />
                </marker>
              </defs>

              {leftBracket && (
                <path
                  d={`M${leftBracket.x1},${leftBracket.topY} H${leftBracket.x2} V${leftBracket.bottomY} H${leftBracket.x1}`}
                  {...line}
                />
              )}

              <path d={`M${axisStartX},${axisY} H${width - 24}`} {...line} markerEnd="url(#proc-arrow)" />

              {nodes
                .filter((n) => n.tick)
                .map((n) => (
                  <path
                    key={n.key}
                    d={n.tick === 'up' ? `M${n.x},${axisY - 40} V${axisY}` : `M${n.x},${axisY} V${axisY + 40}`}
                    {...line}
                  />
                ))}
            </svg>

            {nodes.map((n) => (
              <DiagramNode key={n.key} node={n} onSelect={onSelectNode} />
            ))}
          </div>
        </div>
      </Card>

      {shortcuts.length > 0 && (
        <Card styles={{ body: { padding: 0 } }} style={{ marginTop: 12 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap' }}>
            {shortcuts.map((s, i) => {
              const allowed = !!s.allowed && !s.disabled;
              const { Icon } = s;
              return (
                <Tooltip
                  key={s.key}
                  title={s.tooltip || (allowed ? `Mở ${s.label}` : 'Bạn không có quyền xem')}
                >
                  <div
                    role="button"
                    tabIndex={allowed ? 0 : -1}
                    aria-disabled={!allowed}
                    className="process-shortcut"
                    onClick={() => allowed && (s.onClick ? s.onClick() : navigate(s.to))}
                    onKeyDown={(e) => allowed && e.key === 'Enter' && (s.onClick ? s.onClick() : navigate(s.to))}
                    style={{
                      flex: 1,
                      minWidth: 140,
                      padding: '14px 8px',
                      textAlign: 'center',
                      borderLeft: i ? '1px solid #f0f0f0' : 'none',
                      cursor: allowed ? 'pointer' : 'default',
                      opacity: allowed ? 1 : 0.45,
                      userSelect: 'none',
                    }}
                  >
                    <Icon style={{ fontSize: 22, color: allowed ? GREEN : MUTED }} />
                    <div style={{ marginTop: 6, fontSize: 13, color: allowed ? '#222' : MUTED }}>{s.label}</div>
                  </div>
                </Tooltip>
              );
            })}
          </div>
        </Card>
      )}
    </div>
  );
}
