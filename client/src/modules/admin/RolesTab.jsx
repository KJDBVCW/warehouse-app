import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Checkbox, Col, List, Row, Space, Table, Tag, Typography } from 'antd';
import { SaveOutlined } from '@ant-design/icons';
import { adminApi } from '../../api/admin.js';
import { useCan } from '../../auth/usePermission.js';
import { MODULES } from '../registry.jsx';

const key = (code, action) => `${code}:${action}`;

export default function RolesTab() {
  const { can } = useCan();
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const roles = useQuery({ queryKey: ['roles'], queryFn: adminApi.listRoles });
  const catalog = useQuery({ queryKey: ['permission-catalog'], queryFn: adminApi.permissionCatalog, staleTime: Infinity });
  const [roleId, setRoleId] = useState(null);
  const selectedId = roleId ?? roles.data?.[0]?.id;
  const role = useQuery({ queryKey: ['role', selectedId], queryFn: () => adminApi.getRole(selectedId), enabled: !!selectedId });

  const [checked, setChecked] = useState(new Set());
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (role.data) setChecked(new Set(role.data.permissions.map((p) => key(p.functionCode, p.action))));
  }, [role.data]);

  const actions = catalog.data ? Object.entries(catalog.data.actions) : [];
  const readOnly = !can('SYS_ROLE', 'update') || role.data?.fullAccess;
  const dirty = useMemo(() => {
    const orig = new Set((role.data?.permissions ?? []).map((p) => key(p.functionCode, p.action)));
    return orig.size !== checked.size || [...checked].some((k) => !orig.has(k));
  }, [checked, role.data]);

  // Gom chức năng theo phân hệ để hiển thị nhóm
  const rows = useMemo(() => {
    if (!catalog.data) return [];
    return MODULES.flatMap((m) => {
      const fns = catalog.data.functions.filter((f) => f.module === m.key);
      if (!fns.length) return [];
      return [{ rowKey: `m-${m.key}`, isGroup: true, name: m.label }, ...fns.map((f) => ({ ...f, rowKey: f.code }))];
    });
  }, [catalog.data]);

  const toggle = (k, on) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (on) next.add(k);
      else next.delete(k);
      return next;
    });

  const toggleRow = (fn, on) =>
    setChecked((prev) => {
      const next = new Set(prev);
      fn.actions.forEach((a) => (on ? next.add(key(fn.code, a)) : next.delete(key(fn.code, a))));
      return next;
    });

  const save = async () => {
    setSaving(true);
    try {
      const permissions = [...checked].map((k) => {
        const [functionCode, action] = k.split(':');
        return { functionCode, action };
      });
      await adminApi.setRolePermissions(selectedId, permissions);
      message.success('Đã lưu quyền của vai trò.');
      queryClient.invalidateQueries({ queryKey: ['role', selectedId] });
      queryClient.invalidateQueries({ queryKey: ['roles'] });
    } catch (err) {
      message.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const columns = [
    {
      title: 'Chức năng',
      dataIndex: 'name',
      width: 240,
      fixed: 'left',
      onCell: (r) => (r.isGroup ? { colSpan: actions.length + 1 } : {}),
      render: (name, r) => {
        if (r.isGroup) return <Typography.Text strong>{name}</Typography.Text>;
        const all = r.actions.every((a) => role.data?.fullAccess || checked.has(key(r.code, a)));
        return (
          <Space>
            <Checkbox title="Chọn chức năng" disabled={readOnly} checked={all} onChange={(e) => toggleRow(r, e.target.checked)} />
            <span>{name}</span>
          </Space>
        );
      },
    },
    ...actions.map(([action, label]) => ({
      title: label,
      key: action,
      align: 'center',
      width: 92,
      onCell: (r) => (r.isGroup ? { colSpan: 0 } : {}),
      render: (_, r) =>
        r.isGroup || !r.actions.includes(action) ? null : (
          <Checkbox title="Chọn"
            disabled={readOnly}
            checked={role.data?.fullAccess || checked.has(key(r.code, action))}
            onChange={(e) => toggle(key(r.code, action), e.target.checked)}
          />
        ),
    })),
  ];

  return (
    <Row gutter={16}>
      <Col xs={24} lg={6}>
        <Card title="Vai trò" size="small">
          <List
            loading={roles.isLoading}
            dataSource={roles.data ?? []}
            renderItem={(r) => (
              <List.Item
                onClick={() => setRoleId(r.id)}
                style={{
                  cursor: 'pointer',
                  paddingInline: 8,
                  borderRadius: 6,
                  background: r.id === selectedId ? '#e6f4f5' : undefined,
                }}
              >
                <List.Item.Meta
                  title={r.name}
                  description={`${r.userCount} người dùng · ${r.code === 'ADMIN' ? 'toàn quyền' : `${r.permissionCount} quyền`}`}
                />
              </List.Item>
            )}
          />
        </Card>
      </Col>
      <Col xs={24} lg={18}>
        <Card
          size="small"
          title={
            <Space>
              <span>Ma trận quyền: {role.data?.name}</span>
              {role.data?.fullAccess && <Tag color="gold">Toàn quyền</Tag>}
            </Space>
          }
          extra={
            !readOnly && (
              <Button type="primary" icon={<SaveOutlined />} disabled={!dirty} loading={saving} onClick={save}>
                Lưu quyền
              </Button>
            )
          }
        >
          {role.data?.fullAccess && (
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 12 }}
              message="Vai trò Quản trị hệ thống luôn có toàn quyền và không chỉnh được."
            />
          )}
          <Table
            rowKey="rowKey"
            size="small"
            loading={catalog.isLoading || role.isLoading}
            columns={columns}
            dataSource={rows}
            pagination={false}
            scroll={{ x: 240 + actions.length * 92 }}
            rowClassName={(r) => (r.isGroup ? 'perm-group-row' : '')}
          />
        </Card>
      </Col>
    </Row>
  );
}
