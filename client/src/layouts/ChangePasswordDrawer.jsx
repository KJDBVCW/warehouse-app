import { useState } from 'react';
import { App, Form, Input } from 'antd';
import { authApi } from '../api/auth.js';
import { toFormErrors } from '../api/client.js';
import SettingsDrawer from '../components/SettingsDrawer.jsx';

export default function ChangePasswordDrawer({ open, onClose }) {
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const { message } = App.useApp();

  const submit = async (values) => {
    setSaving(true);
    try {
      await authApi.changePassword(values.currentPassword, values.newPassword);
      message.success('Đã đổi mật khẩu.');
      form.resetFields();
      onClose();
    } catch (err) {
      const fieldErrors = toFormErrors(err);
      if (fieldErrors.length) form.setFields(fieldErrors);
      else message.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsDrawer
      title="Đổi mật khẩu"
      open={open}
      onSave={() => form.submit()}
      saveLabel="Đổi mật khẩu"
      busy={saving}
      onClose={() => {
        form.resetFields();
        onClose();
      }}
    >
      <Form form={form} layout="vertical" onFinish={submit}>
        <Form.Item name="currentPassword" label="Mật khẩu hiện tại" rules={[{ required: true, message: 'Nhập mật khẩu hiện tại.' }]}>
          <Input.Password autoComplete="current-password" placeholder="Nhập mật khẩu hiện tại đang dùng" />
        </Form.Item>
        <Form.Item name="newPassword" label="Mật khẩu mới" rules={[{ required: true, message: 'Nhập mật khẩu mới.' }]}>
          <Input.Password autoComplete="new-password" placeholder="Nhập mật khẩu mới" />
        </Form.Item>
        <Form.Item
          name="confirm"
          label="Nhập lại mật khẩu mới"
          dependencies={['newPassword']}
          rules={[
            { required: true, message: 'Nhập lại mật khẩu mới.' },
            ({ getFieldValue }) => ({
              validator: (_, v) =>
                !v || v === getFieldValue('newPassword') ? Promise.resolve() : Promise.reject(new Error('Không khớp mật khẩu mới.')),
            }),
          ]}
        >
          <Input.Password autoComplete="new-password" placeholder="Nhập lại giống hệt mật khẩu mới ở trên" />
        </Form.Item>
      </Form>
    </SettingsDrawer>
  );
}
