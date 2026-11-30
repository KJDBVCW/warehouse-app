import { useState } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, DatePicker, Input, Modal, Space, Table, Tag, Typography } from 'antd';
import { LockOutlined, UnlockOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { adminApi } from '../../api/admin.js';
import { useCan } from '../../auth/usePermission.js';
import ScrollableModuleTabs from '../../components/ScrollableModuleTabs.jsx';
import DocumentSearchTab from './DocumentSearchTab.jsx';
import StockCardTab from './StockCardTab.jsx';

const TABS = [
  { key: 'documents', label: 'Tra cứu chứng từ', fn: 'DOC_SEARCH', render: () => <DocumentSearchTab /> },
  { key: 'stock-card', label: 'Thẻ kho', fn: 'STOCK_CARD', render: () => <StockCardTab /> },
  { key: 'periods', label: 'Kỳ và khóa sổ', fn: 'PERIOD_LOCK', render: () => <PeriodsTab /> },
];

export default function GeneralPage() {
  const { tab } = useParams();
  const { search } = useLocation();
  const navigate = useNavigate();
  const { can } = useCan();
  const tabs = TABS.filter((t) => can(t.fn, 'view'));
  if (tab === 'documents-quick' && can('DOC_SEARCH', 'view')) {
    return <Navigate to={{ pathname: '/general/documents', search }} replace />;
  }
  const current = tabs.find((t) => t.key === tab);
  if (!current) return <Navigate to={`/general/${tabs[0].key}`} replace />;
  return (
    <ScrollableModuleTabs
      activeKey={current.key}
      onChange={(k) => navigate(`/general/${k}`)}
      items={tabs.map((t) => ({ key: t.key, label: t.label, children: t.render() }))}
    />
  );
}

const LOCK = { open: <Tag color="green">Đang mở</Tag>, locked: <Tag color="red">Đã khóa sổ</Tag> };
const COSTING = {
  not_costed: <Tag>Chưa tính giá</Tag>,
  costed: <Tag color="blue">Đã tính giá</Tag>,
  needs_recost: <Tag color="orange">Cần tính lại</Tag>,
};

/** MH29 – Kỳ và khóa sổ / mở khóa kỳ. */
function PeriodsTab() {
  const { message, modal } = App.useApp();
  const { can } = useCan();
  const qc = useQueryClient();

  const [year, setYear] = useState(dayjs().year());
  const [busyId, setBusyId] = useState(null);
  const [unlockState, setUnlockState] = useState({ open: false, period: null, reason: '' });

  const periods = useQuery({ queryKey: ['periods', year], queryFn: () => adminApi.periods(year) });

  const onLock = (p) => {
    const label = `${String(p.month).padStart(2, '0')}/${p.year}`;
    modal.confirm({
      title: `Khóa sổ kỳ ${label}?`,
      content:
        'Sau khi khóa sổ sẽ không thể lập, sửa, duyệt, ghi sổ, bỏ ghi sổ hay hủy bất kỳ chứng từ nào có ngày hạch toán trong kỳ này (BR08). Tồn cuối kỳ khóa sẽ được kết chuyển làm tồn đầu kỳ kế tiếp.',
      okText: 'Khóa sổ',
      okButtonProps: { danger: true },
      cancelText: 'Đóng',
      onOk: async () => {
        setBusyId(p.id);
        try {
          await adminApi.lockPeriod(p.id);
          message.success(`Đã khóa sổ kỳ ${label}.`);
          qc.invalidateQueries({ queryKey: ['periods'] });
        } catch (err) {
          message.error(err.message);
        } finally {
          setBusyId(null);
        }
      },
    });
  };

  const onConfirmUnlock = async () => {
    const reason = unlockState.reason.trim();
    if (!reason) {
      message.error('Bắt buộc nhập lý do mở khóa sổ (BR-D2).');
      return;
    }
    const p = unlockState.period;
    const label = `${String(p.month).padStart(2, '0')}/${p.year}`;
    setBusyId(p.id);
    try {
      await adminApi.unlockPeriod(p.id, reason);
      message.success(`Đã mở khóa kỳ ${label}.`);
      setUnlockState({ open: false, period: null, reason: '' });
      qc.invalidateQueries({ queryKey: ['periods'] });
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card
      title={`Kỳ kế toán & khóa sổ năm ${year}`}
      extra={<DatePicker placeholder="Chọn năm (yyyy)" picker="year" allowClear={false} value={dayjs(`${year}-01-01`)} onChange={(d) => setYear(d.year())} />}
    >
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="Chỉ khóa sổ được kỳ đã tính giá xuất kho (không ở trạng thái Cần tính lại) và khóa theo đúng thứ tự tháng. Mở khóa chỉ áp dụng cho kỳ khóa gần nhất và bắt buộc ghi lý do."
      />
      <Table
        rowKey="id"
        size="small"
        pagination={false}
        loading={periods.isLoading}
        dataSource={periods.data ?? []}
        columns={[
          { title: 'Kỳ', key: 'k', width: 140, render: (_, p) => <b>Tháng {String(p.month).padStart(2, '0')}/{p.year}</b> },
          { title: 'Trạng thái sổ', dataIndex: 'lockStatus', width: 130, render: (s) => LOCK[s] },
          { title: 'Tính giá xuất kho', dataIndex: 'costingStatus', width: 150, render: (s) => COSTING[s] },
          {
            title: 'Tính giá lần cuối',
            dataIndex: 'lastCostedAt',
            width: 170,
            render: (v) => (v ? dayjs(v).format('DD/MM/YYYY HH:mm') : '—'),
          },
          {
            title: 'Khóa sổ lúc',
            dataIndex: 'lockedAt',
            render: (v, p) => (v ? `${dayjs(v).format('DD/MM/YYYY HH:mm')} – ${p.lockedBy ?? ''}` : '—'),
          },
          ...(can('PERIOD_LOCK', 'run')
            ? [
                {
                  title: 'Thao tác',
                  width: 160,
                  render: (_, p) => (
                    <Space>
                      {p.lockStatus === 'open' ? (
                        <Button
                          size="small"
                          type="primary"
                          icon={<LockOutlined />}
                          disabled={p.costingStatus !== 'costed'}
                          loading={busyId === p.id}
                          onClick={() => onLock(p)}
                        >
                          Khóa sổ
                        </Button>
                      ) : (
                        <Button
                          size="small"
                          danger
                          icon={<UnlockOutlined />}
                          disabled={!p.isLatestLocked}
                          loading={busyId === p.id}
                          onClick={() => setUnlockState({ open: true, period: p, reason: '' })}
                        >
                          Mở khóa
                        </Button>
                      )}
                    </Space>
                  ),
                },
              ]
            : []),
        ]}
      />

      <Modal
        open={unlockState.open}
        title={
          unlockState.period
            ? `Mở khóa sổ kỳ ${String(unlockState.period.month).padStart(2, '0')}/${unlockState.period.year}`
            : 'Mở khóa sổ'
        }
        okText="Xác nhận mở khóa"
        okButtonProps={{ danger: true, loading: busyId !== null }}
        cancelText="Đóng"
        onCancel={() => setUnlockState({ open: false, period: null, reason: '' })}
        onOk={onConfirmUnlock}
      >
        <Typography.Paragraph>
          Chỉ kỳ đã khóa gần nhất mới được mở khóa. Vui lòng nhập rõ lý do mở khóa sổ (sẽ được lưu vào nhật ký hệ thống):
        </Typography.Paragraph>
        <Input.TextArea
          rows={3}
          value={unlockState.reason}
          onChange={(e) => setUnlockState((s) => ({ ...s, reason: e.target.value }))}
          placeholder="Nhập lý do mở khóa sổ..."
        />
      </Modal>
    </Card>
  );
}
