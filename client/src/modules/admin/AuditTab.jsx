import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, DatePicker, Input, Modal, Select, Space, Table, Tag, Typography, Upload } from 'antd';
import { CheckCircleOutlined, DownloadOutlined, SafetyCertificateOutlined, UploadOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { adminApi } from '../../api/admin.js';
import { useCan } from '../../auth/usePermission.js';
import AuditDiffView from '../../components/AuditDiffView.jsx';

export const AUDIT_ACTION_LABELS = {
  TEXT_ENCODING_CORRECTION: 'Hiệu chỉnh văn bản',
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
  COMPLETE_BACKUP_CREATE: 'Tạo gói sao lưu đầy đủ',
  COMPLETE_BACKUP_REHEARSE: 'Diễn tập phục hồi gói sao lưu',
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
  LEDGER_CHAIN_APPEND: 'Ghi nhận sự kiện sổ kho bất biến',
  LEDGER_INTEGRITY_VERIFY: 'Kiểm tra toàn vẹn sổ kho (Hash Chain)',
  LEDGER_CHECKPOINT_CREATE: 'Xuất checkpoint hash sổ kho',
  LEDGER_CHECKPOINT_VERIFY: 'Đối chiếu checkpoint sổ kho',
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
  const { message } = App.useApp();
  const qc = useQueryClient();
  const { can } = useCan();
  const [filters, setFilters] = useState({ page: 1, pageSize: 20 });
  const [integrity, setIntegrity] = useState(null);
  const [checkingIntegrity, setCheckingIntegrity] = useState(false);
  const [cpModalOpen, setCpModalOpen] = useState(false);
  const [cpType, setCpType] = useState('shift_end');
  const [cpReason, setCpReason] = useState('');
  const [cpBusy, setCpBusy] = useState(false);
  const [cpResult, setCpResult] = useState(null);
  const logs = useQuery({ queryKey: ['audit-logs', filters], queryFn: () => adminApi.auditLogs(filters) });
  const actions = useQuery({ queryKey: ['audit-actions'], queryFn: adminApi.auditActions });
  const checkpointsQ = useQuery({ queryKey: ['ledger-checkpoints'], queryFn: adminApi.listLedgerCheckpoints });
  const users = useQuery({
    queryKey: ['users', 'all-for-filter'],
    queryFn: () => adminApi.listUsers({ pageSize: 200 }),
    enabled: can('SYS_USER', 'view'),
  });

  const setFilter = (patch) => setFilters((f) => ({ ...f, ...patch, page: 1 }));

  const downloadCheckpointJson = (cp) => {
    const blob = new Blob([JSON.stringify(cp, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${cp.checkpointId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const checkIntegrity = async () => {
    setCheckingIntegrity(true);
    try {
      const data = await adminApi.stockLedgerIntegrity();
      setIntegrity(data);
      qc.invalidateQueries({ queryKey: ['audit-logs'] });
    } catch (err) {
      setIntegrity({ valid: false, error: err.message });
    } finally {
      setCheckingIntegrity(false);
    }
  };

  const createCheckpoint = async () => {
    if (!cpReason.trim()) {
      message.warning('Nhập lý do xuất checkpoint.');
      return;
    }
    setCpBusy(true);
    try {
      const created = await adminApi.createLedgerCheckpoint({
        checkpointType: cpType,
        reason: cpReason.trim(),
      });
      message.success(`Đã xuất checkpoint ${created.checkpointId} (head_seq=${created.headSeq}).`);
      downloadCheckpointJson(created);
      setCpReason('');
      setCpModalOpen(false);
      qc.invalidateQueries({ queryKey: ['ledger-checkpoints'] });
      qc.invalidateQueries({ queryKey: ['audit-logs'] });
    } catch (err) {
      message.error(err.message);
    } finally {
      setCpBusy(false);
    }
  };

  const verifyCheckpointById = async (checkpointId) => {
    setCpBusy(true);
    try {
      const data = await adminApi.verifyLedgerCheckpoint({ checkpointId });
      setCpResult(data);
      qc.invalidateQueries({ queryKey: ['audit-logs'] });
    } catch (err) {
      setCpResult({ valid: false, error: err.message });
    } finally {
      setCpBusy(false);
    }
  };

  const verifyUploadedCheckpoint = async (file) => {
    setCpBusy(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const data = await adminApi.verifyLedgerCheckpoint({ checkpoint: parsed });
      setCpResult(data);
      qc.invalidateQueries({ queryKey: ['audit-logs'] });
    } catch (err) {
      setCpResult({ valid: false, error: err.message || 'Tệp checkpoint JSON không hợp lệ.' });
    } finally {
      setCpBusy(false);
    }
    return false;
  };

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Card
        size="small"
        title="Toàn vẹn sổ kho (Hash Chain) & Đối chiếu Checkpoint độc lập"
        extra={
          <Space wrap>
            <Button icon={<SafetyCertificateOutlined />} loading={checkingIntegrity} onClick={checkIntegrity}>
              Kiểm tra toàn vẹn sổ kho
            </Button>
            <Button icon={<DownloadOutlined />} onClick={() => setCpModalOpen(true)}>
              Xuất Checkpoint cuối ca / ngày
            </Button>
            <Upload accept=".json,application/json" showUploadList={false} beforeUpload={verifyUploadedCheckpoint}>
              <Button icon={<UploadOutlined />} loading={cpBusy}>
                Đối chiếu tệp Checkpoint (.json)
              </Button>
            </Upload>
          </Space>
        }
      >
        {integrity && (
          <Alert
            showIcon
            closable
            onClose={() => setIntegrity(null)}
            style={{ marginBottom: 12 }}
            type={integrity.valid ? 'success' : 'error'}
            message={
              integrity.error
                ? `Lỗi kiểm tra: ${integrity.error}`
                : integrity.valid
                  ? `Sổ kho toàn vẹn: ${integrity.totalEvents} sự kiện đã xác minh (head_seq=${integrity.headSeq}, head_hash=${integrity.headHash?.slice(0, 16)}…).`
                  : `Phát hiện ${integrity.issues?.length ?? 0} bất thường toàn vẹn trên sổ kho!`
            }
            description={
              !integrity.valid && integrity.issues?.length ? (
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {integrity.issues.slice(0, 10).map((issue, idx) => (
                    <li key={idx}>
                      <strong>{issue.type}</strong>: {issue.message}
                    </li>
                  ))}
                </ul>
              ) : null
            }
          />
        )}
        {cpResult && (
          <Alert
            showIcon
            closable
            onClose={() => setCpResult(null)}
            style={{ marginBottom: 12 }}
            type={cpResult.valid ? 'success' : 'error'}
            message={
              cpResult.error
                ? `Lỗi đối chiếu checkpoint: ${cpResult.error}`
                : cpResult.valid
                  ? `Đối chiếu Checkpoint ${cpResult.checkpointId ?? ''} KHỚP: mốc seq=${cpResult.checkpointHeadSeq} nguyên vẹn (phát sinh mới sau mốc: ${cpResult.newEventsSinceCheckpoint} sự kiện).`
                  : `Đối chiếu Checkpoint ${cpResult.checkpointId ?? ''} LỆCH — phát hiện ${cpResult.issues?.length ?? 0} bất thường!`
            }
            description={
              !cpResult.valid && cpResult.issues?.length ? (
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {cpResult.issues.slice(0, 10).map((issue, idx) => (
                    <li key={idx}>
                      <strong>{issue.type}</strong>: {issue.message}
                    </li>
                  ))}
                </ul>
              ) : null
            }
          />
        )}
        <Table
          rowKey="checkpointId"
          size="small"
          pagination={{ pageSize: 5 }}
          loading={checkpointsQ.isLoading}
          dataSource={checkpointsQ.data ?? []}
          locale={{ emptyText: 'Chưa có checkpoint độc lập nào được xuất ngoài SQLite.' }}
          columns={[
            { title: 'Mã Checkpoint', dataIndex: 'checkpointId', width: 230 },
            {
              title: 'Loại mốc',
              dataIndex: 'checkpointType',
              width: 120,
              render: (v) => (
                <Tag color={v === 'period_lock' ? 'blue' : 'default'}>
                  {v === 'period_lock' ? 'Khóa kỳ' : v === 'day_end' ? 'Cuối ngày' : v === 'shift_end' ? 'Cuối ca' : 'Thủ công'}
                </Tag>
              ),
            },
            { title: 'Thời điểm', dataIndex: 'createdAt', width: 155, render: (v) => (v ? dayjs(v).format('DD/MM/YYYY HH:mm') : '—') },
            { title: 'Mốc seq', dataIndex: 'headSeq', width: 85, align: 'right' },
            { title: 'Head Hash', dataIndex: 'headHash', width: 150, render: (v) => (v ? <code>{v.slice(0, 16)}…</code> : '—') },
            { title: 'Lý do', dataIndex: 'reason', ellipsis: true },
            {
              title: 'Thao tác',
              key: 'act',
              width: 180,
              render: (_, r) => (
                <Space size="small">
                  <Button size="small" icon={<CheckCircleOutlined />} loading={cpBusy} onClick={() => verifyCheckpointById(r.checkpointId)}>
                    Đối chiếu
                  </Button>
                  <Button size="small" icon={<DownloadOutlined />} onClick={() => downloadCheckpointJson(r)}>
                    Tải JSON
                  </Button>
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        title="Xuất Checkpoint hash sổ kho độc lập"
        open={cpModalOpen}
        onCancel={() => setCpModalOpen(false)}
        onOk={createCheckpoint}
        confirmLoading={cpBusy}
        okText="Xuất & tải tệp JSON"
        cancelText="Đóng"
      >
        <Space direction="vertical" style={{ width: '100%' }}>
          <Typography.Text type="secondary">
            Tệp checkpoint sẽ được lưu riêng ngoài tệp SQLite ở chế độ chỉ đọc và tải về bản sao JSON để lưu trữ độc lập (kế toán/kiểm toán).
          </Typography.Text>
          <Select
            style={{ width: '100%' }}
            value={cpType}
            onChange={setCpType}
            options={[
              { value: 'shift_end', label: 'Cuối ca làm việc' },
              { value: 'day_end', label: 'Cuối ngày' },
              { value: 'manual', label: 'Kiểm tra đột xuất / bàn giao' },
            ]}
          />
          <Input.TextArea
            rows={3}
            placeholder="Nhập lý do / tên ca (VD: Chốt ca chiều 29/12/2026 kho NVL)"
            value={cpReason}
            onChange={(e) => setCpReason(e.target.value)}
          />
        </Space>
      </Modal>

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
          expandedRowRender: (r) => <AuditDiffView beforeJson={r.beforeJson} afterJson={r.afterJson} />,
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
    </Space>
  );
}
