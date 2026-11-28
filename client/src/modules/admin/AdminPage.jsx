import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useCan } from '../../auth/usePermission.js';
import ScrollableModuleTabs from '../../components/ScrollableModuleTabs.jsx';
import UsersTab from './UsersTab.jsx';
import RolesTab from './RolesTab.jsx';
import ApprovalTab from './ApprovalTab.jsx';
import AuditTab from './AuditTab.jsx';
import SystemTab from './SystemTab.jsx';

const TABS = [
  { key: 'users', label: 'Người dùng', fn: ['SYS_USER'], Comp: UsersTab },
  { key: 'roles', label: 'Vai trò và quyền', fn: ['SYS_ROLE'], Comp: RolesTab },
  { key: 'approval', label: 'Cấu hình duyệt', fn: ['SYS_APPROVAL_CONFIG'], Comp: ApprovalTab },
  { key: 'audit', label: 'Nhật ký thao tác', fn: ['SYS_AUDIT'], Comp: AuditTab },
  { key: 'system', label: 'Sao lưu và doanh nghiệp', fn: ['SYS_BACKUP', 'SYS_COMPANY'], Comp: SystemTab },
];

export default function AdminPage() {
  const { tab } = useParams();
  const navigate = useNavigate();
  const { can } = useCan();
  const tabs = TABS.filter((t) => t.fn.some((code) => can(code, 'view')));
  const current = tabs.find((t) => t.key === tab);
  if (!current) return <Navigate to={`/admin/${tabs[0].key}`} replace />;

  return (
    <ScrollableModuleTabs
      activeKey={current.key}
      onChange={(key) => navigate(`/admin/${key}`)}
      items={tabs.map(({ key, label, Comp }) => ({ key, label, children: <Comp /> }))}
    />
  );
}
