import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { SettingOutlined } from '@ant-design/icons';
import { App, Button, Dropdown, Form, Input, List, Modal, Popconfirm, Space, Tag } from 'antd';
import { apiFetch } from '../../api/client.js';

export default function ReceiptTemplateMenu({ titles, editing, canPrint, onStandard, onPrint, onApply, onDetail }) {
  const { message } = App.useApp();
  const client = useQueryClient();
  const [form] = Form.useForm();
  const [editor, setEditor] = useState(null);
  const [manage, setManage] = useState(false);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const key = ['receipt-form-templates'];
  const query = useQuery({ queryKey: key, queryFn: () => apiFetch('/receipt-form-templates') });
  const templates = query.data ?? [];

  function edit(template, columns) {
    setEditor(template);
    form.setFieldsValue({ name: template.name ?? '', columns: columns.join('\n') });
  }

  async function save(template, values) {
    setBusy(true);
    try {
      const result = await apiFetch(`/receipt-form-templates${template.id ? '/' + template.id : ''}`, {
        method: template.id ? 'PUT' : 'POST', body: { ...values, version: template.version },
      });
      await client.invalidateQueries({ queryKey: key });
      if (result.archived && selected === result.id) setSelected(null);
      if (!result.archived) {
        setEditor(null);
        setSelected(result.id);
        if (editing) onApply(result.columns);
      }
      message.success(result.archived ? 'Đã lưu trữ mẫu.' : 'Đã lưu mẫu phiếu nhập.');
    } catch (error) {
      message.error(error.message);
    } finally {
      setBusy(false);
    }
  }

  const active = templates.find((template) => template.id === selected);
  const items = [
    { key: 'standard', label: 'Mẫu chuẩn' },
    { key: 'edit', label: 'Sửa mẫu hiện tại' },
    { key: 'new', label: 'Thêm mẫu mới' },
    { key: 'manage', label: 'Quản lý mẫu' },
    { type: 'divider' },
    { key: 'detail', label: 'Màn hình chi tiết · Alt+Shift+D' },
    ...(canPrint ? [{ key: 'print', label: 'In mẫu chuẩn 01-VT' }] : []),
  ];
  return <>
    <Dropdown menu={{ items, onClick: ({ key: action }) => {
      if (action === 'standard') { setSelected(null); onStandard(); }
      if (action === 'edit') edit(active ?? {}, active?.columns ?? titles);
      if (action === 'new') edit({}, titles);
      if (action === 'manage') setManage(true);
      if (action === 'detail') onDetail();
      if (action === 'print') onPrint();
    } }} trigger={['click']}>
      <Button type="text" icon={<SettingOutlined />} aria-label="Cài đặt mẫu phiếu nhập" title="Cài đặt mẫu phiếu nhập" />
    </Dropdown>
    <Modal title="Quản lý mẫu phiếu nhập" open={manage} onCancel={() => setManage(false)} footer={null}>
      <List dataSource={templates} loading={query.isLoading}
        locale={{ emptyText: query.isError ? 'Không tải được mẫu phiếu nhập.' : 'Chưa có mẫu riêng.' }}
        renderItem={(template) => <List.Item actions={[
          editing && <Button key="use" type="link" onClick={() => {
            setSelected(template.id); onApply(template.columns); setManage(false);
          }}>Áp dụng</Button>,
          <Button key="edit" type="link" onClick={() => edit(template, template.columns)}>Sửa</Button>,
          <Popconfirm key="archive" title="Lưu trữ mẫu này?" onConfirm={() => save(template, { archived: true })}>
            <Button type="link" danger disabled={busy}>Lưu trữ</Button>
          </Popconfirm>,
        ].filter(Boolean)}>
          <Space wrap>{template.name}{template.columns.map((title) => <Tag key={title}>{title}</Tag>)}</Space>
        </List.Item>} />
    </Modal>
    <Modal title={editor?.id ? 'Sửa mẫu phiếu nhập' : 'Thêm mẫu phiếu nhập'} open={!!editor}
      confirmLoading={busy} onCancel={() => setEditor(null)} onOk={() => form.submit()} okText="Lưu mẫu">
      <Form form={form} layout="vertical" onFinish={({ name, columns }) => save(editor, {
        name, columns: (columns ?? '').split(/\r?\n/).map((title) => title.trim()).filter(Boolean),
      })}>
        <Form.Item name="name" label="Tên mẫu" rules={[{ required: true, whitespace: true }]}><Input maxLength={80} placeholder="Ví dụ: Nhập hạt nhựa" /></Form.Item>
        <Form.Item name="columns" label="Cột bổ sung · mỗi tên một dòng">
          <Input.TextArea rows={5} maxLength={1220} placeholder={'Mã pallet\nMàu hạt\nSố COA'} />
        </Form.Item>
      </Form>
    </Modal>
  </>;
}
