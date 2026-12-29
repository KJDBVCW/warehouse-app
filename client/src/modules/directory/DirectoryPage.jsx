import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Card, Col, Empty, Input, Row, Space } from 'antd';
import { AppstoreOutlined, BankOutlined, CalculatorOutlined, ClusterOutlined, DollarOutlined, FileTextOutlined, SearchOutlined, SettingOutlined, TeamOutlined, ToolOutlined } from '@ant-design/icons';
import { useCan } from '../../auth/usePermission.js';
import { directoryGroups } from './directoryLinks.js';
import MasterDirectoryPage from './MasterDirectoryPage.jsx';

const icons = {
  goods: AppstoreOutlined, partners: TeamOutlined, accounts: FileTextOutlined,
  costs: DollarOutlined, money: BankOutlined, organization: ClusterOutlined, equipment: ToolOutlined,
  tax: CalculatorOutlined, other: AppstoreOutlined, payroll: TeamOutlined, people: SettingOutlined,
};
const normalize = (text) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').trim();

export default function DirectoryPage() {
  const { kind } = useParams();
  return kind ? <MasterDirectoryPage key={kind} kind={kind} /> : <DirectoryIndex />;
}

function DirectoryIndex() {
  const { can } = useCan();
  const [input, setInput] = useState('');
  const query = normalize(input);
  const groups = directoryGroups.map((group) => ({
    ...group,
    links: group.links.filter(([label, , permission]) =>
      can(permission) && (!query || normalize(`${group.title} ${label}`).includes(query))),
  })).filter((group) => group.links.length);

  return <Card title="Danh mục" extra={<Input allowClear prefix={<SearchOutlined />} aria-label="Tìm danh mục"
    placeholder="Tìm danh mục" value={input} onChange={(event) => setInput(event.target.value)} style={{ maxWidth: 240 }} />}>
    {groups.length === 0 ? <Empty description="Không tìm thấy danh mục" /> : <Row gutter={[16, 16]}>
      {groups.map(({ key, title, links }) => {
        const Icon = icons[key];
        return <Col key={key} xs={24} sm={12} xl={8}>
          <Card size="small" style={{ height: '100%' }} title={<Space><Icon />{title}</Space>}>
            <Space direction="vertical" size={12}>
              {links.map(([label, path]) => <Link key={path} to={path}>{label}</Link>)}
            </Space>
          </Card>
        </Col>;
      })}
    </Row>}
  </Card>;
}
