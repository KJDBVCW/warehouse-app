import { useEffect, useId, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, DatePicker, Form, Input, InputNumber, Modal, Select, Space, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { documentApi } from '../api/inventory.js';

const viewTypes = { PURCHASE_NK: 'NK', PURCHASE_RETURN_XK: 'XK', SALES_XK: 'XK', SALES_RETURN_NK: 'NK' };
export const documentFieldType = (type) => viewTypes[type] ?? type;
const kinds = { text: 'Văn bản', number: 'Số', date: 'Ngày' };
const empty = {};

export function useDocumentFields(type, enabled = true) {
  const actualType = viewTypes[type] ?? type;
  return useQuery({
    queryKey: ['document-fields', actualType],
    queryFn: () => documentApi.fieldDefinitions(actualType),
    enabled: enabled && !!actualType,
    staleTime: 30_000,
  });
}

export function useDocumentExtraFields(type, id, open) {
  const definitions = useDocumentFields(type, open);
  const queryClient = useQueryClient();
  const [changes, setChanges] = useState(empty);
  const key = open ? `${type}:${id ?? 'new'}` : null;
  const [editKey, setEditKey] = useState(key);
  useEffect(() => {
    setEditKey(key);
    setChanges(empty);
  }, [key]);
  const stored = useQuery({
    queryKey: ['document-field-values', type, [id]],
    queryFn: () => documentApi.fieldValues(type, [id]),
    enabled: Boolean(open && id && definitions.data?.length),
  });
  const base = stored.data?.[id] ?? empty;
  const edits = key === editKey ? changes : empty;

  return {
    definitions: definitions.data ?? [],
    error: definitions.error || stored.error,
    values: { ...base, ...edits },
    setValue(fieldId, value) {
      setEditKey(key);
      setChanges((old) => ({ ...(editKey === key ? old : empty), [fieldId]: value ?? null }));
    },
    payload: Object.keys(edits).length ? edits : undefined,
    saved() {
      void queryClient.invalidateQueries({ queryKey: ['document-field-values', type] });
      setChanges(empty);
    },
  };
}

export function DocumentExtraFields({ fields, disabled, action, presentation }) {
  const formId = useId();
  const options = new Map(presentation?.map((field) => [field.fieldId, field]));
  const available = fields.definitions.filter((field) =>
    (field.active || fields.values[field.id] != null) && options.get(field.id)?.visible !== false);
  if (fields.error) return <Alert type="warning" showIcon message="Không tải được thông tin bổ sung của chứng từ." />;
  if (!available.length) return null;

  return (
    <Card size="small" title="Thông tin bổ sung" extra={action} style={{ marginBlock: 12 }}>
      <Space wrap align="start" size={[20, 12]}>
        {available.map((field) => {
          const inputId = `${formId}-extra-${field.id}`;
          const value = fields.values[field.id];
          const option = options.get(field.id);
          const common = { id: inputId, disabled: disabled || !field.active || option?.readOnly, placeholder: field.hint, style: { width: '100%' } };
          const set = (next) => fields.setValue(field.id, next);
          return (
            <div key={field.id} style={{ minWidth: 210, maxWidth: 280 }}>
              <label htmlFor={inputId}>{option?.label ?? field.label}{!field.active && <Tag style={{ marginLeft: 6 }}>Đã ngừng</Tag>}</label>
              {field.kind === 'number' ? <InputNumber {...common} value={value ?? null} onChange={set} /> :
               field.kind === 'date' ? <DatePicker {...common} format="DD/MM/YYYY" value={value ? dayjs(value) : null}
                  onChange={(date) => set(date?.format('YYYY-MM-DD'))} /> :
                <Input {...common} maxLength={500} value={value ?? ''} onChange={(event) => set(event.target.value)} />}
              <Typography.Text type="secondary" style={{ display: 'block', fontSize: 12 }}>{field.hint}</Typography.Text>
            </div>
          );
        })}
      </Space>
    </Card>
  );
}

export function DocumentFieldSettings({ type, open, onClose }) {
  const actualType = viewTypes[type] ?? type;
  const q = useDocumentFields(actualType, open);
  const qc = useQueryClient();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);

  const apply = async (request) => {
    setSaving(true);
    try {
      await request();
      await qc.invalidateQueries({ queryKey: ['document-fields', actualType] });
    } catch (error) {
      message.error(error.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={`Trường bổ sung – ${actualType}`} open={open} onCancel={onClose} footer={null} width={610}>
      {q.error && <Alert type="error" showIcon message={q.error.message} />}
      {q.data?.map((field) => (
        <div key={field.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <span>{field.label} · {kinds[field.kind]}</span>
          <Button size="small" disabled={saving} onClick={() => apply(() => documentApi.activateField(actualType, field.id, !field.active))}>
            {field.active ? 'Ngừng sử dụng' : 'Dùng lại'}
          </Button>
        </div>
      ))}
      <Form form={form} layout="vertical" initialValues={{ kind: 'text' }} onFinish={(values) => apply(async () => {
        await documentApi.createField(actualType, values);
        form.resetFields();
        message.success('Đã thêm trường bổ sung.');
      })}>
        <Form.Item label="Tên trường và cột" name="label" rules={[{ required: true }]}><Input maxLength={60} placeholder="Ví dụ: Số xe giao hàng" /></Form.Item>
        <Form.Item label="Kiểu dữ liệu" name="kind" rules={[{ required: true }]}>
          <Select placeholder="Chọn văn bản, số hoặc ngày" options={Object.entries(kinds).map(([value, label]) => ({ value, label }))} />
        </Form.Item>
        <Form.Item label="Gợi ý cách điền" name="hint" rules={[{ required: true }]}>
          <Input maxLength={160} placeholder="Ví dụ: Nhập biển số theo phiếu giao hàng" />
        </Form.Item>
        <Button type="primary" htmlType="submit" loading={saving}>Thêm trường</Button>
      </Form>
    </Modal>
  );
}
