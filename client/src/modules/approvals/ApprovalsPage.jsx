import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Empty, Space, Table, Tag } from 'antd';
import { CheckSquareOutlined, ReloadOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { DOC_CONFIG, fmtMoney, inventoryApi } from '../../api/inventory.js';
import InventoryDocModal, { DocStatusTag } from '../warehouse/InventoryDocModal.jsx';

/** MH25 – Danh sách chờ duyệt của tôi. */
export default function ApprovalsPage() {
  const qc = useQueryClient();
  const [selected, setSelected] = useState(null);

  const q = useQuery({
    queryKey: ['pending-approvals'],
    queryFn: inventoryApi.pendingApprovals,
  });

  const rows = q.data ?? [];

  return (
    <Card
      title={`Danh sách chờ duyệt của tôi (${rows.length})`}
      extra={
        <Button icon={<ReloadOutlined />} onClick={() => q.refetch()} loading={q.isFetching}>
          Làm mới
        </Button>
      }
    >
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="Chỉ hiển thị các chứng từ thuộc kho bạn được phân quyền, đúng vai trò duyệt đang chờ và không vi phạm quy tắc BR-D1 (không tự duyệt, không duyệt cả 2 cấp)."
      />
      <Table
        rowKey="id"
        size="small"
        loading={q.isLoading}
        dataSource={rows}
        locale={{ emptyText: <Empty description="Không có chứng từ nào đang chờ bạn duyệt." /> }}
        pagination={{ pageSize: 20 }}
        columns={[
          {
            title: 'Số phiếu',
            dataIndex: 'docNo',
            width: 145,
            render: (v, r) => (
              <Button type="link" style={{ padding: 0 }} onClick={() => setSelected(r)}>
                {v}
              </Button>
            ),
          },
          { title: 'Loại chứng từ', dataIndex: 'docTypeName', width: 150 },
          {
            title: 'Ngày',
            dataIndex: 'docDate',
            width: 105,
            render: (v) => dayjs(v).format('DD/MM/YYYY'),
          },
          {
            title: 'Lý do',
            render: (_, r) => DOC_CONFIG[r.docType]?.reasons[r.reason] ?? r.reason,
          },
          {
            title: 'Kho',
            render: (_, r) => `${r.warehouseCode} – ${r.warehouseName}`,
          },
          { title: 'Người lập', dataIndex: 'createdByName', width: 140 },
          {
            title: 'Tổng tiền',
            dataIndex: 'totalAmount',
            width: 130,
            align: 'right',
            render: (v) => fmtMoney(v),
          },
          {
            title: 'Cấp chờ duyệt',
            width: 150,
            render: (_, r) => (
              <Space size={4}>
                <DocStatusTag status={r.status} />
                <Tag color="blue">{r.requiredRoleName}</Tag>
              </Space>
            ),
          },
          {
            title: '',
            width: 120,
            render: (_, r) => (
              <Button type="primary" size="small" icon={<CheckSquareOutlined />} onClick={() => setSelected(r)}>
                Xem & duyệt
              </Button>
            ),
          },
        ]}
      />
      {selected && (
        <InventoryDocModal
          docType={selected.docType}
          docId={selected.id}
          open={!!selected}
          onClose={() => setSelected(null)}
          onChanged={() => qc.invalidateQueries({ queryKey: ['pending-approvals'] })}
        />
      )}
    </Card>
  );
}
