import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Col, Form, Input, InputNumber, Popconfirm, Row, Table } from 'antd';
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
          <BackupCard runnable={can('SYS_BACKUP', 'run')} />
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
    const v = await form.validateFields();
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
          <Input />
        </Form.Item>
        <Form.Item name="address" label="Địa chỉ">
          <Input.TextArea rows={2} />
        </Form.Item>
        <Form.Item name="taxCode" label="Mã số thuế">
          <Input />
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
      title="Sao lưu và phục hồi"
      extra={runnable && <Button type="primary" icon={<CloudDownloadOutlined />} loading={busy} onClick={create}>Sao lưu ngay</Button>}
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
                      Toàn bộ dữ liệu hiện tại sẽ được thay bằng bản sao lưu. Hệ thống tự sao lưu dữ liệu hiện tại trước khi phục hồi.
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
