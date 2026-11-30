import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card, DatePicker, Select, Space, Table, Typography } from 'antd';
import dayjs from 'dayjs';
import { adminApi } from '../../api/admin.js';
import { useCan } from '../../auth/usePermission.js';

export const AUDIT_ACTION_LABELS = {
  LOGIN: 'Đăng nhập',
  LOGIN_FAILED: 'Đăng nhập sai',
  LOGIN_LOCKED: 'Đăng nhập khi bị khóa',
  LOGOUT: 'Đăng xuất',
  CHANGE_PASSWORD: 'Đổi mật khẩu',
  USER_CREATE: 'Thêm người dùng',
  USER_UPDATE: 'Sửa người dùng',
  USER_RESET_PASSWORD: 'Đặt lại mật khẩu',
  ROLE_PERMISSIONS_UPDATE: 'Sửa quyền vai trò',
  APPROVAL_CONFIG_UPDATE: 'Sửa cấu hình duyệt',
  COMPANY_UPDATE: 'Sửa thông tin doanh nghiệp',
  BACKUP_CREATE: 'Sao lưu dữ liệu',
  BACKUP_RESTORE: 'Phục hồi dữ liệu',
  FACTORY_EXCEL_PREVIEW: 'Tải lên sơ đồ mặt bằng (xem trước)',
  FACTORY_EXCEL_REJECTED: 'Sơ đồ mặt bằng Excel bị từ chối',
  FACTORY_EXCEL_APPLY: 'Áp dụng sơ đồ mặt bằng từ Excel',
  REPORT_LOCATION_EXPORT: 'Xuất báo cáo tồn theo vị trí',
  REPORT_AGING_EXPORT: 'Xuất báo cáo tuổi tồn kho',
  QR_GENERATE: 'Tạo ảnh / in tem QR',
  DOCUMENT_EXTRA_FIELD_CONFIG: 'Cấu hình trường chứng từ',
  DOCUMENT_EXTRA_VALUES_UPDATE: 'Cập nhật thông tin bổ sung chứng từ',
  DOCUMENT_LINE_TABLE_UPDATE: 'Cập nhật cột bổ sung trong bảng dòng hàng',
  OPS_ENV_CHECK_CREATE: 'Ghi đo nhiệt độ / độ ẩm khu kho',
  OPS_SAFETY_CHECK_CREATE: 'Kiểm tra an toàn kho & PCCC',
  OPS_DAMAGE_CREATE: 'Báo cáo hàng hư hỏng / hàng lỗi',
  OPS_DAMAGE_RESOLVE: 'Xử lý phiếu hàng hư hỏng',
  OPS_DAMAGE_CANCEL: 'Hủy phiếu hàng hư hỏng',
  OPS_CONTROL_EXPORT: 'Xuất báo cáo kiểm soát kho',
  OPS_HANDOVER_CREATE: 'Lập phiếu bàn giao ca',
  OPS_HANDOVER_CONFIRM: 'Xác nhận nhận bàn giao ca',
  OPS_HANDOVER_CANCEL: 'Hủy phiếu bàn giao ca',
  OPS_DELIVERY_CREATE: 'Tạo chuyến giao hàng',
  OPS_DELIVERY_STATUS: 'Cập nhật tiến độ giao hàng',
  SHIFT_BOARD_ASSIGN: 'Phân công điều hành ca',
  RECEIPT_TEMPLATE_SAVE: 'Lưu mẫu phiếu nhập',
  OPS_DELIVERY_CANCEL: 'Hủy chuyến giao hàng',
  OPS_DELIVERY_EXPORT: 'Xuất báo cáo giao nhận hàng',
};

const label = (a) => AUDIT_ACTION_LABELS[a] ?? a;

function JsonBlock({ title, json }) {
  if (!json) return null;
  let pretty = json;
  try {
    pretty = JSON.stringify(JSON.parse(json), null, 2);
  } catch {
    // giữ nguyên
  }
  return (
    <div style={{ flex: 1, minWidth: 280 }}>
      <Typography.Text strong>{title}</Typography.Text>
      <pre style={{ background: '#f6f8f9', padding: 8, borderRadius: 6, maxHeight: 280, overflow: 'auto', fontSize: 12 }}>
        {pretty}
      </pre>
    </div>
  );
}

export default function AuditTab() {
  const { can } = useCan();
  const [filters, setFilters] = useState({ page: 1, pageSize: 20 });
  const logs = useQuery({ queryKey: ['audit-logs', filters], queryFn: () => adminApi.auditLogs(filters) });
  const actions = useQuery({ queryKey: ['audit-actions'], queryFn: adminApi.auditActions });
  const users = useQuery({
    queryKey: ['users', 'all-for-filter'],
    queryFn: () => adminApi.listUsers({ pageSize: 200 }),
    enabled: can('SYS_USER', 'view'),
  });

  const setFilter = (patch) => setFilters((f) => ({ ...f, ...patch, page: 1 }));

  return (
    <Card title="Nhật ký thao tác">
      <Space wrap style={{ marginBottom: 16 }}>
        {can('SYS_USER', 'view') && (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="Người thao tác"
            style={{ width: 220 }}
            options={(users.data?.data ?? []).map((u) => ({ value: u.id, label: `${u.fullName} (${u.username})` }))}
            onChange={(userId) => setFilter({ userId })}
          />
        )}
        <Select
          allowClear
          placeholder="Hành động"
          style={{ width: 240 }}
          options={(actions.data ?? []).map((a) => ({ value: a, label: label(a) }))}
          onChange={(action) => setFilter({ action })}
        />
        <DatePicker.RangePicker placeholder={["Từ ngày (dd/mm/yyyy)","Đến ngày (dd/mm/yyyy)"]}
          format="DD/MM/YYYY"
          onChange={(r) =>
            setFilter({ from: r?.[0]?.format('YYYY-MM-DD'), to: r?.[1]?.format('YYYY-MM-DD') })
          }
        />
      </Space>
      <Table
        rowKey="id"
        size="small"
        loading={logs.isLoading}
        dataSource={logs.data?.data ?? []}
        columns={[
          { title: 'Thời điểm', dataIndex: 'occurredAt', width: 170, render: (v) => dayjs(v).format('DD/MM/YYYY HH:mm:ss') },
          {
            title: 'Người thao tác',
            key: 'user',
            render: (_, r) => (r.username ? `${r.fullName} (${r.username})` : <Typography.Text type="secondary">—</Typography.Text>),
          },
          { title: 'Hành động', dataIndex: 'action', render: label },
          { title: 'Đối tượng', key: 'entity', render: (_, r) => (r.entity ? `${r.entity}${r.entityId ? ` #${r.entityId}` : ''}` : '') },
          { title: 'IP', dataIndex: 'ip', width: 140 },
        ]}
        expandable={{
          rowExpandable: (r) => !!(r.beforeJson || r.afterJson),
          expandedRowRender: (r) => (
            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
              <JsonBlock title="Trước" json={r.beforeJson} />
              <JsonBlock title="Sau" json={r.afterJson} />
            </div>
          ),
        }}
        pagination={{
          current: filters.page,
          pageSize: filters.pageSize,
          total: logs.data?.total ?? 0,
          showTotal: (t) => `${t} dòng`,
          onChange: (page, pageSize) => setFilters((f) => ({ ...f, page, pageSize })),
        }}
      />
    </Card>
  );
}
