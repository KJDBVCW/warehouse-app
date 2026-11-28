import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Select, Table, Typography } from 'antd';
import { SaveOutlined } from '@ant-design/icons';
import { adminApi } from '../../api/admin.js';
import { useCan } from '../../auth/usePermission.js';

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
    ? roles.data.map((r) => ({ value: r.id, label: r.name }))
    : (configs.data ?? [])
        .flatMap((c) => [c.level1, c.level2])
        .filter((l) => l.roleId)
        .map((l) => ({ value: l.roleId, label: l.roleName }))
        .filter((o, i, a) => a.findIndex((x) => x.value === o.value) === i);

  const set = (docType, field, value) =>
    setDraft((d) => d.map((row) => (row.docType === docType ? { ...row, [field]: value ?? null } : row)));

  const save = async () => {
    setSaving(true);
    try {
      const items = draft.flatMap((r) => [
        { docType: r.docType, level: 1, roleId: r.l1 },
        { docType: r.docType, level: 2, roleId: r.l2 },
      ]);
      await adminApi.saveApprovalConfigs(items);
      message.success('Đã lưu cấu hình duyệt.');
      queryClient.invalidateQueries({ queryKey: ['approval-configs'] });
    } catch (err) {
      message.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const roleSelect = (row, field) => (
    <Select
      allowClear
      disabled={!editable}
      style={{ width: '100%' }}
      placeholder={<Typography.Text type="secondary">Để trống – chưa chốt</Typography.Text>}
      value={row[field] ?? undefined}
      options={roleOptions}
      onChange={(v) => set(row.docType, field, v)}
    />
  );

  return (
    <Card
      title="Cấu hình duyệt 2 cấp"
      extra={
        editable && (
          <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={save}>
            Lưu cấu hình
          </Button>
        )
      }
    >
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="Mọi chứng từ luôn duyệt 2 cấp, duyệt xong cấp 2 thì hệ thống tự ghi sổ. Người lập không được tự duyệt, và một người không được duyệt cả hai cấp của cùng chứng từ."
      />
      <Table
        rowKey="docType"
        size="small"
        loading={configs.isLoading}
        pagination={false}
        dataSource={draft}
        columns={[
          { title: 'Loại chứng từ', dataIndex: 'name', width: 260 },
          { title: 'Duyệt cấp 1', key: 'l1', render: (_, r) => roleSelect(r, 'l1') },
          { title: 'Duyệt cấp 2', key: 'l2', render: (_, r) => roleSelect(r, 'l2') },
        ]}
      />
    </Card>
  );
}
