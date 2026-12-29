import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Col, Descriptions, Form, Input, InputNumber, Popconfirm, Row, Space, Table, Tag, Typography } from 'antd';
import { CloudDownloadOutlined, RollbackOutlined, SaveOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { adminApi } from '../../api/admin.js';
import { useCan } from '../../auth/usePermission.js';

export default function SystemTab() {
  const { can } = useCan();
  return (
    <Row gutter={16}>
      {can('SYS_COMPANY', 'view') && (
        <Col xs={24} lg={10}>
          <CompanyCard editable={can('SYS_COMPANY', 'update')} />
        </Col>
      )}
      {can('SYS_BACKUP', 'view') && (
        <Col xs={24} lg={14}>
          <Space direction="vertical" style={{ width: '100%' }}>
            <CompleteBackupCard runnable={can('SYS_BACKUP', 'run')} />
            <BackupCard runnable={can('SYS_BACKUP', 'run')} />
          </Space>
        </Col>
      )}
    </Row>
  );
}

function CompanyCard({ editable }) {
  const [form] = Form.useForm();
  const { message } = App.useApp();
  const company = useQuery({ queryKey: ['company'], queryFn: adminApi.company });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (company.data) form.setFieldsValue(company.data);
  }, [company.data, form]);

  const save = async () => {
    const v = await form.validateFields().catch(() => null);
    if (!v) return;
    setSaving(true);
    try {
      await adminApi.saveCompany(v);
      message.success('Đã lưu thông tin doanh nghiệp.');
    } catch (err) {
      message.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card title="Thông tin doanh nghiệp" extra={editable && <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={save}>Lưu</Button>}>
      <Form form={form} layout="vertical" disabled={!editable}>
        <Form.Item name="name" label="Tên doanh nghiệp">
          <Input placeholder="VD: Công ty TNHH Sản Xuất Nhựa ABC" />
        </Form.Item>
        <Form.Item name="address" label="Địa chỉ">
          <Input.TextArea rows={2} placeholder="VD: Lô B2, KCN Tân Bình, TP. Hồ Chí Minh" />
        </Form.Item>
        <Form.Item name="taxCode" label="Mã số thuế">
          <Input placeholder="VD: 0301234567" />
        </Form.Item>
        <Row gutter={12}>
          <Col span={12}>
            <Form.Item name="siteLengthCm" label="Chiều dài khuôn viên nhà máy (cm)">
              <InputNumber min={100} max={1000000} precision={0} style={{ width: '100%' }} placeholder="VD: 10000 (100m)" />
            </Form.Item>
          </Col>
          <Col span={12}>
            <Form.Item name="siteWidthCm" label="Chiều rộng khuôn viên nhà máy (cm)">
              <InputNumber min={100} max={1000000} precision={0} style={{ width: '100%' }} placeholder="VD: 6000 (60m)" />
            </Form.Item>
          </Col>
        </Row>
      </Form>
      <Alert type="info" showIcon message="Thông tin doanh nghiệp in trên 01-VT, 02-VT, S12-DN; kích thước khuôn viên dùng cho Sơ đồ tổng quan nhà máy." />
    </Card>
  );
}

const formatSize = (b) => (b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(b / 1024)} KB`);
const formatTime = (value) => value ? dayjs(value).format('DD/MM/YYYY HH:mm') : '—';
const tableLabels = {
  stock_ledger: 'Dòng sổ kho', stock_ledger_events: 'Sự kiện sổ kho bất biến', stock_balances: 'Dòng tồn theo vị trí', stocktakes: 'Phiếu kiểm kê',
  incoming_quality_checks: 'Hồ sơ QC', warehouse_tasks: 'Việc kho', cycle_count_plans: 'Lịch luân phiên',
  stock_reservations: 'Lượt giữ hàng', material_purchase_drafts: 'Đơn mua từ đề nghị NVL',
};

function CompleteBackupCard({ runnable }) {
  const { message, modal } = App.useApp();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const query = useQuery({ queryKey: ['complete-backups'], queryFn: adminApi.completeBackups });
  function showResult(result) {
    const items = [
      { key: 'files', label: 'Tệp đính kèm đã kiểm tra', children: result.fileCount },
      ...Object.entries(result.tables ?? {}).map(([key, value]) => ({ key, label: tableLabels[key] ?? key, children: value })),
    ];
    if (result.hashChain) {
      items.push({
        key: 'hashChain',
        label: 'Chuỗi hash sổ kho',
        children: result.hashChain.valid
          ? <Tag color="green">Hợp lệ · mốc #{result.hashChain.headSeq}</Tag>
          : <Tag color="red">Không hợp lệ</Tag>,
      });
    }
    if (result.checkpoints) {
      items.push({
        key: 'checkpoints',
        label: 'Checkpoint độc lập',
        children: result.checkpoints.verifiedCount > 0
          ? <Tag color="blue">Khớp {result.checkpoints.verifiedCount}/{result.checkpoints.totalOnDisk} · {result.checkpoints.latestVerifiedId}</Tag>
          : <Tag>Chưa có mốc đối chiếu</Tag>,
      });
    }
    modal.success({ title: 'Diễn tập phục hồi thành công', width: 660, content: <Space direction="vertical" style={{ width: '100%' }}>
      <Typography.Text>SQLite, tệp đính kèm, số dư tồn, sổ kho, chuỗi hash và checkpoint độc lập đã được xác minh trong môi trường tách biệt.</Typography.Text>
      {result.directory && <Typography.Text copyable style={{ overflowWrap: 'anywhere' }}>{result.directory}</Typography.Text>}
      <Descriptions size="small" column={2} items={items} />
    </Space> });
  }
  async function run(action, onSuccess) {
    setBusy(true);
    try {
      const result = await action();
      void qc.invalidateQueries({ queryKey: ['complete-backups'] });
      onSuccess(result);
    } catch (error) {
      message.error(error.message);
    } finally {
      setBusy(false);
    }
  }
  return <Card title="Sao lưu đầy đủ và phục hồi thử"
    extra={runnable && <Button type="primary" loading={busy} onClick={() => run(adminApi.createCompleteBackup,
      () => message.success('Đã tạo gói sao lưu đầy đủ.'))}>Tạo gói</Button>}>
    <Typography.Paragraph>Gói gồm SQLite và các tệp có trong hồ sơ. Phục hồi thử tạo một bản riêng trên máy chủ.</Typography.Paragraph>
    {query.error && <Alert showIcon type="error" message={query.error.message} />}
    <Table size="small" rowKey="name" loading={query.isFetching} dataSource={query.data ?? []} scroll={{ x: 590 }}
      pagination={{ pageSize: 6 }} locale={{ emptyText: 'Chưa có gói sao lưu đầy đủ' }} columns={[
        { title: 'Gói trên máy chủ', render: (_, row) => row.invalid ? <>{row.name}<br /><Tag color="red">Không đọc được</Tag></>
          : <><Typography.Text copyable={{ text: row.directory }}>{row.name}</Typography.Text><br />
            <Typography.Text type="secondary">{row.fileCount} tệp · {formatSize(row.size)}</Typography.Text></> },
        { title: 'Thời điểm tạo', dataIndex: 'createdAt', render: formatTime },
        { title: 'Phục hồi thử gần nhất', render: (_, row) => row.lastRehearsal
          ? <Button type="link" onClick={() => showResult(row.lastRehearsal)}>{formatTime(row.lastRehearsal.verifiedAt)}</Button> : '—' },
        { title: 'Thao tác', render: (_, row) => runnable && !row.invalid &&
          <Button size="small" disabled={busy} onClick={() => run(() => adminApi.rehearseCompleteBackup(row.name), showResult)}>
            Phục hồi thử
          </Button> },
      ]} />
  </Card>;
}

function BackupCard({ runnable }) {
  const { message, modal } = App.useApp();
  const queryClient = useQueryClient();
  const backups = useQuery({ queryKey: ['backups'], queryFn: adminApi.backups });
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    try {
      const b = await adminApi.createBackup();
      message.success(`Đã sao lưu: ${b.name}`);
      queryClient.invalidateQueries({ queryKey: ['backups'] });
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const restore = async (name) => {
    setBusy(true);
    try {
      const r = await adminApi.restoreBackup(name);
      modal.success({
        title: 'Đã phục hồi dữ liệu',
        content: `Dữ liệu đã được phục hồi từ ${r.restoredFrom}. Bản trước khi phục hồi được lưu ở ${r.safetyBackup}. Trang sẽ tải lại.`,
        onOk: () => window.location.reload(),
      });
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title="Bản sao SQLite"
      extra={runnable && <Button icon={<CloudDownloadOutlined />} loading={busy} onClick={create}>Sao lưu SQLite</Button>}
    >
      <Table
        rowKey="name"
        size="small"
        loading={backups.isLoading}
        dataSource={backups.data ?? []}
        pagination={{ pageSize: 8 }}
        locale={{ emptyText: 'Chưa có bản sao lưu nào' }}
        columns={[
          { title: 'Tên file', dataIndex: 'name' },
          { title: 'Thời điểm', dataIndex: 'createdAt', width: 150, render: (v) => dayjs(v).format('DD/MM/YYYY HH:mm') },
          { title: 'Dung lượng', dataIndex: 'size', width: 100, render: formatSize },
          {
            title: '',
            key: 'restore',
            width: 110,
            render: (_, b) =>
              runnable && (
                <Popconfirm
                  title="Phục hồi dữ liệu từ bản này?"
                  description={
                    <div style={{ maxWidth: 320 }}>
                      Phục hồi sẽ thay toàn bộ dữ liệu trong SQLite. Hệ thống tạo bản sao SQLite hiện tại trước khi thay.
                      Hãy dùng gói sao lưu đầy đủ nếu cần phục hồi cả tệp đính kèm.
                    </div>
                  }
                  okText="Phục hồi"
                  okButtonProps={{ danger: true }}
                  cancelText="Hủy"
                  onConfirm={() => restore(b.name)}
                >
                  <Button size="small" danger icon={<RollbackOutlined />} disabled={busy}>
                    Phục hồi
                  </Button>
                </Popconfirm>
              ),
          },
        ]}
      />
    </Card>
  );
}
