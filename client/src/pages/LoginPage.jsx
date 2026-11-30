import { useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Alert, Button, Card, Form, Input, Typography } from 'antd';
import { LockOutlined, UserOutlined, HomeOutlined } from '@ant-design/icons';
import { useAuth } from '../auth/AuthContext.jsx';
import { toFormErrors } from '../api/client.js';

export default function LoginPage() {
  const { user, login } = useAuth();
  const location = useLocation();
  const [form] = Form.useForm();
  const [error, setError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const from = location.state?.from;
  const destination = from?.pathname?.startsWith('/') && !from.pathname.startsWith('//')
    ? { pathname: from.pathname, search: from.search, hash: from.hash }
    : '/';
  if (user) return <Navigate to={destination} replace />;

  const onFinish = async ({ username, password }) => {
    setError(null);
    setSubmitting(true);
    try {
      await login(username, password);
    } catch (err) {
      const fieldErrors = toFormErrors(err);
      if (fieldErrors.length) form.setFields(fieldErrors);
      else setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="login-page">
      <Card style={{ width: 380 }}>
        <div style={{ textAlign: 'center', marginBottom: 24 }}>
          <HomeOutlined style={{ fontSize: 36, color: '#2a8c9c' }} />
          <Typography.Title level={4} style={{ margin: '8px 0 0' }}>
            Quản lý tập trung và điều hành kho
          </Typography.Title>
          <Typography.Text type="secondary">Đăng nhập để tiếp tục</Typography.Text>
        </div>
        {error && <Alert type="error" message={error} showIcon style={{ marginBottom: 16 }} />}
        <Form form={form} layout="vertical" onFinish={onFinish} requiredMark={false}>
          <Form.Item name="username" label="Tên đăng nhập" rules={[{ required: true, message: 'Nhập tên đăng nhập.' }]}>
            <Input placeholder="Ví dụ: Nguyen Van An" prefix={<UserOutlined />} autoFocus autoComplete="username" />
          </Form.Item>
          <Form.Item name="password" label="Mật khẩu" rules={[{ required: true, message: 'Nhập mật khẩu.' }]}>
            <Input.Password placeholder="Nhập mật khẩu" prefix={<LockOutlined />} autoComplete="current-password" />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={submitting}>
            Đăng nhập
          </Button>
        </Form>
      </Card>
    </div>
  );
}
