import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Select, Table, Typography } from 'antd';
import { SaveOutlined } from '@ant-design/icons';
import { adminApi } from '../../api/admin.js';
import { useCan } from '../../auth/usePermission.js';

const modeOptions = [
  { value: 'level1', label: 'Chỉ cấp 1' },
  { value: 'level2', label: 'Chỉ cấp 2' },
  { value: 'both', label: 'Cấp 1 và cấp 2' },
];

export default function ApprovalTab() {
  const { can } = useCan();
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const configs = useQuery({ queryKey: ['approval-configs'], queryFn: adminApi.approvalConfigs });
  const roles = useQuery({ queryKey: ['roles'], queryFn: adminApi.listRoles, enabled: can('SYS_ROLE', 'view') });
  const [draft, setDraft] = useState([]);
  const [saving, setSaving] = useState(false);
  const editable = can('SYS_APPROVAL_CONFIG', 'update');

  useEffect(() => {
    if (configs.data) setDraft(configs.data.map((c) => ({ ...c, l1: c.level1.roleId, l2: c.level2.roleId })));
  }, [configs.data]);

  // Khi không có quyền xem vai trò, dùng tên vai trò đi kèm cấu hình
  const roleOptions = roles.data
    ? roles.data.filter((r) => r.code !== 'ADMIN').map((r) => ({ value: r.id, label: r.name }))
    : (configs.data ?? [])
        .flatMap((c) => [c.level1, c.level2])
        .filter((l) => l.roleId)
        .map((l) => ({ value: l.roleId, label: l.roleName }))
        .filter((o, i, a) => a.findIndex((x) => x.value === o.value) === i);

  const set = (docType, field, value) =>
    setDraft((d) => d.map((row) => (row.docType === docType ? { ...row, [field]: value ?? null } : row)));

  const changes = draft.flatMap((row) => {
    const original = configs.data?.find((item) => item.docType === row.docType);
    if (!original) return [];
    const activeLevels = row.mode === 'both' ? [1, 2] : row.mode === 'level1' ? [1] : [2];
    const items = activeLevels.flatMap((level) => row[`l${level}`] === original[`level${level}`].roleId ? [] : [
      { docType: row.docType, level, roleId: row[`l${level}`] },
    ]);
    const mode = row.mode === original.mode ? null : { docType: row.docType, mode: row.mode };
    return items.length || mode ? [{ items, mode }] : [];
  });

  const save = async () => {
    setSaving(true);
    try {
      const items = changes.flatMap((change) => change.items);
      const modes = changes.flatMap((change) => change.mode ? [change.mode] : []);
      const saved = await adminApi.saveApprovalConfigs(items, modes);
      queryClient.setQueryData(['approval-configs'], saved);
      message.success('Đã lưu cấu hình duyệt.');
    } catch (err) {
      message.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const roleSelect = (row, level) => row.mode !== 'both' && row.mode !== `level${level}` ?
    <Typography.Text type="secondary">Bỏ qua</Typography.Text> : (
    <Select
      allowClear
      disabled={!editable}
      aria-label={`${row.name} – Vai trò duyệt cấp ${level}`}
      style={{ width: '100%' }}
      placeholder={<Typography.Text type="secondary">Để trống – chưa chốt</Typography.Text>}
      value={row[`l${level}`] ?? undefined}
      options={roleOptions}
      onChange={(v) => set(row.docType, `l${level}`, v)}
    />
  );

  return (
    <Card
      title="Cấu hình cấp duyệt theo chứng từ"
      extra={
        editable && (
          <Button type="primary" icon={<SaveOutlined />} loading={saving} disabled={!changes.length} onClick={save}>
            Lưu cấu hình
          </Button>
        )
      }
    >
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="Cấp duyệt cuối hoàn tất duyệt và tự ghi sổ với phiếu kho. Lựa chọn cấp duyệt áp dụng từ lần gửi duyệt tiếp theo."
        description="Người lập hoặc sửa phiếu không được duyệt. Khi chọn cả hai cấp, mỗi cấp cần một người duyệt khác nhau. Biên bản kiểm kê hai vòng theo luồng phê duyệt riêng."
      />
      <Table
        rowKey="docType"
        size="small"
        loading={configs.isLoading}
        pagination={false}
        scroll={{ x: 760 }}
        dataSource={draft}
        columns={[
          { title: 'Loại chứng từ', dataIndex: 'name', width: 260 },
          { title: 'Cấp áp dụng', key: 'mode', width: 170, render: (_, row) => (
            <Select disabled={!editable} aria-label={`${row.name} – Cấp áp dụng`} style={{ width: '100%' }}
              options={modeOptions} value={row.mode} onChange={(mode) => set(row.docType, 'mode', mode)} />
          ) },
          { title: 'Vai trò cấp 1', key: 'l1', render: (_, r) => roleSelect(r, 1) },
          { title: 'Vai trò cấp 2', key: 'l2', render: (_, r) => roleSelect(r, 2) },
        ]}
      />
    </Card>
  );
}
