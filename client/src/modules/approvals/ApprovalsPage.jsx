import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Empty, Space, Table, Tag } from 'antd';
import { CheckSquareOutlined, ReloadOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { DOC_CONFIG, fmtMoney, inventoryApi } from '../../api/inventory.js';
import { useAuth } from '../../auth/AuthContext.jsx';
import InventoryDocModal, { DocStatusTag } from '../warehouse/InventoryDocModal.jsx';
import ProductionOrderModal from '../warehouse/ProductionOrderModal.jsx';
import StocktakeModal from '../warehouse/StocktakeModal.jsx';
import PurchaseOrderModal from '../purchasing/PurchaseOrderModal.jsx';
import SalesOrderModal from '../sales/SalesOrderModal.jsx';

/** MH25 – Danh sách chờ duyệt của tôi (hỗ trợ NK, XK, CK, LR, DK, LSX, KK, DMH, DBH). */
export default function ApprovalsPage() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const isOverview = user?.isAdmin;
  const scope = isOverview ? 'all' : 'mine';
  const [selected, setSelected] = useState(null);

  const q = useQuery({
    queryKey: ['pending-approvals', scope],
    queryFn: () => inventoryApi.pendingApprovals(scope),
  });

  const rows = q.data ?? [];
  const refresh = () => qc.invalidateQueries({ queryKey: ['pending-approvals'] });

  return (
    <Card
      title={`${isOverview ? 'Theo dõi chứng từ chờ duyệt' : 'Danh sách chờ duyệt của tôi'} (${rows.length})`}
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
        message={isOverview ? 'Quản trị hệ thống theo dõi trạng thái. Người được phân vai thực hiện duyệt chứng từ.' :
          'Danh sách hiển thị chứng từ thuộc kho và vai trò bạn được phân quyền duyệt.'}
      />
      {q.isError && <Alert type="error" showIcon message={q.error.message} />}
      <Table
        rowKey={(r) => `${r.docType}-${r.id}`}
        size="small"
        loading={q.isLoading}
        dataSource={rows}
        locale={{ emptyText: <Empty description={isOverview ? 'Chưa có chứng từ chờ duyệt.' : 'Không có chứng từ nào đang chờ bạn duyệt.'} /> }}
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
          { title: 'Loại chứng từ', dataIndex: 'docTypeName', width: 155 },
          {
            title: 'Ngày',
            dataIndex: 'docDate',
            width: 105,
            render: (v) => dayjs(v).format('DD/MM/YYYY'),
          },
          {
            title: 'Lý do / Nội dung',
            render: (_, r) => DOC_CONFIG[r.docType]?.reasons?.[r.reason] ?? r.reason,
          },
          {
            title: 'Kho',
            render: (_, r) => (r.warehouseCode ? `${r.warehouseCode} – ${r.warehouseName}` : 'Toàn công ty'),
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
            width: 160,
            render: (_, r) => (
              <Space size={4}>
                <DocStatusTag status={r.status} />
                <Tag color="blue">{r.requiredRoleName ?? 'Chưa phân vai'}</Tag>
              </Space>
            ),
          },
          {
            title: '',
            width: 120,
            render: (_, r) => (
              <Button type="primary" size="small" icon={<CheckSquareOutlined />} onClick={() => setSelected(r)}>
                {isOverview ? 'Xem phiếu' : 'Xem & duyệt'}
              </Button>
            ),
          },
        ]}
      />
      {selected && selected.docType === 'LSX' && (
        <ProductionOrderModal orderId={selected.id} open onClose={() => setSelected(null)} onChanged={refresh} />
      )}
      {selected && selected.docType === 'KK' && (
        <StocktakeModal stocktakeId={selected.id} open onClose={() => setSelected(null)} onChanged={refresh} />
      )}
      {selected && selected.docType === 'DMH' && (
        <PurchaseOrderModal orderId={selected.id} open onClose={() => setSelected(null)} onChanged={refresh} />
      )}
      {selected && selected.docType === 'DBH' && (
        <SalesOrderModal orderId={selected.id} open onClose={() => setSelected(null)} onChanged={refresh} />
      )}
      {selected && !['LSX', 'KK', 'DMH', 'DBH'].includes(selected.docType) && (
        <InventoryDocModal
          docType={selected.docType}
          docId={selected.id}
          open
          onClose={() => setSelected(null)}
          onChanged={refresh}
        />
      )}
    </Card>
  );
}
