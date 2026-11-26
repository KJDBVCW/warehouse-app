import { useQuery } from '@tanstack/react-query';
import { Popover, Space, Spin, Tag, Tooltip, Typography } from 'antd';
import { LinkOutlined } from '@ant-design/icons';
import { documentApi } from '../api/inventory.js';
import { useReferenceModal } from './ReferenceModalHost.jsx';

function SingleRef({ refItem }) {
  const { openReference } = useReferenceModal();
  const tip = refItem.canOpen
    ? `${refItem.relationLabel || refItem.typeLabel}${refItem.statusLabel ? ` – ${refItem.statusLabel}` : ''}`
    : refItem.denyReason || 'Bạn không có quyền xem chứng từ này';

  if (!refItem.canOpen) {
    return (
      <Tooltip title={tip}>
        <Typography.Text
          type="secondary"
          style={{ cursor: 'not-allowed', fontSize: 12, textDecoration: 'underline dotted' }}
          onClick={(e) => e.stopPropagation()}
        >
          {refItem.docNo}
        </Typography.Text>
      </Tooltip>
    );
  }

  return (
    <Tooltip title={tip}>
      <Typography.Link
        style={{ fontSize: 12, fontWeight: 500 }}
        onClick={(e) => {
          e.stopPropagation();
          openReference(refItem);
        }}
      >
        {refItem.docNo}
      </Typography.Link>
    </Tooltip>
  );
}

/**
 * Hiển thị danh sách mã chứng từ tham chiếu (trong cột Tham chiếu hoặc trên form chứng từ).
 * - Có quyền xem → link xanh dương bấm mở modal xếp chồng.
 * - Không có quyền xem → chữ xám mờ + tooltip báo không có quyền.
 */
export default function ReferenceLinks({ references = [], maxVisible = 3, emptyText = '—' }) {
  if (!references || references.length === 0) {
    return <Typography.Text type="secondary">{emptyText}</Typography.Text>;
  }
  const visible = references.slice(0, maxVisible);
  const rest = references.slice(maxVisible);

  return (
    <Space size={[6, 2]} wrap onClick={(e) => e.stopPropagation()}>
      {visible.map((r, idx) => (
        <span key={`${r.type}-${r.docNo}-${idx}`}>
          <SingleRef refItem={r} />
          {idx < visible.length - 1 || rest.length > 0 ? <span style={{ color: '#bfbfbf' }}>,</span> : null}
        </span>
      ))}
      {rest.length > 0 && (
        <Popover
          trigger="click"
          title={`Tất cả tham chiếu (${references.length})`}
          content={
            <Space direction="vertical" size={4} style={{ maxHeight: 240, overflowY: 'auto' }}>
              {references.map((r, idx) => (
                <Space key={`${r.type}-${r.docNo}-pop-${idx}`} size={6}>
                  <SingleRef refItem={r} />
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    ({r.relationLabel || r.typeLabel}
                    {r.statusLabel ? ` – ${r.statusLabel}` : ''})
                  </Typography.Text>
                </Space>
              ))}
            </Space>
          }
        >
          <Tag color="blue" style={{ cursor: 'pointer', marginInlineEnd: 0 }}>
            +{rest.length}
          </Tag>
        </Popover>
      )}
    </Space>
  );
}

/**
 * Dòng "Tham chiếu" tự tải từ GET /api/documents/:type/:id/references để đặt ngay trên form chứng từ (B1 & D2).
 */
export function DocumentReferencesBar({ docType, docId, label = 'Tham chiếu' }) {
  const q = useQuery({
    queryKey: ['doc-references', docType, docId],
    queryFn: () => documentApi.references(docType, docId),
    enabled: !!docType && !!docId,
  });

  if (!docId) return null;

  return (
    <Space size={8} wrap align="center" style={{ fontSize: 13 }}>
      <Typography.Text type="secondary">
        <LinkOutlined style={{ marginRight: 4 }} />
        {label}:
      </Typography.Text>
      {q.isLoading ? <Spin size="small" /> : <ReferenceLinks references={q.data ?? []} maxVisible={8} emptyText="Chưa có" />}
    </Space>
  );
}
