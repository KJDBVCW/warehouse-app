import { useEffect, useMemo, useState } from 'react';
import { Button, Form, Input, Modal, Popconfirm, Space } from 'antd';
import { DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';

const empty = { columns: [], cells: {} };

function newColumnKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return 'c' + Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function useDocumentLineColumns(record, open) {
  const [draft, setDraft] = useState(null);
  const [editor, setEditor] = useState(null);
  const base = useMemo(() => {
    if (!record?.lineTable) return empty;
    const cells = Object.fromEntries(record.lines.map((line, index) => [
      `d-${line.id}`, record.lineTable.rows[index] ?? {},
    ]));
    return { columns: record.lineTable.columns, cells };
  }, [record?.lineTable, record?.lines]);

  useEffect(() => {
    setDraft(null);
    setEditor(null);
  }, [record?.id, record?.version, open]);

  const table = draft ?? base;
  return {
    table,
    editor,
    setEditor,
    includeTitles(titles) {
      const names = new Set(table.columns.map(({ title }) => title.normalize('NFC').toLocaleLowerCase('vi')));
      const added = titles.filter((title) => !names.has(title.normalize('NFC').toLocaleLowerCase('vi')));
      if (added.length) setDraft({ ...table, columns: [...table.columns, ...added.map((title) => ({ key: newColumnKey(), title }))] });
    },
    nameColumn(title) {
      const editKey = editor?.key;
      const column = { key: editKey ?? newColumnKey(), title };
      const columns = editKey
        ? table.columns.map((old) => old.key === editKey ? column : old)
        : [...table.columns, column];
      setDraft({ ...table, columns });
      setEditor(null);
    },
    removeColumn(key) {
      setDraft({ ...table, columns: table.columns.filter((column) => column.key !== key) });
    },
    setCell(rowKey, key, value) {
      setDraft((current) => {
        const active = current ?? base;
        return { ...active, cells: { ...active.cells, [rowKey]: { ...active.cells[rowKey], [key]: value } } };
      });
    },
    payload(lines) {
      if (!draft && table.columns.length === 0) return undefined;
      return {
        columns: table.columns,
        rows: lines.map((line) => Object.fromEntries(table.columns.map(({ key }) => [key, table.cells[line._key]?.[key] ?? '']))),
      };
    },
  };
}

export function renderDocumentLineColumns(controller, editing) {
  return controller.table.columns.map(({ key, title }) => ({
    key: `custom-line-${key}`,
    width: 190,
    title: editing ? (
      <Space size={2} wrap>
        <span>{title}</span>
        <Button type="text" size="small" icon={<EditOutlined />} aria-label={`Đổi tên cột ${title}`}
          onClick={() => controller.setEditor({ key, title })} />
        <Popconfirm title={`Xóa cột “${title}” và các ô của cột?`} okText="Xóa" cancelText="Giữ lại"
          onConfirm={() => controller.removeColumn(key)}>
          <Button type="text" size="small" danger icon={<DeleteOutlined />} aria-label={`Xóa cột ${title}`} />
        </Popconfirm>
      </Space>
    ) : title,
    render: (_, line) => {
      const value = controller.table.cells[line._key]?.[key] ?? '';
      return editing
        ? <Input aria-label={title} placeholder={`Nhập ${title}`} maxLength={500} value={value}
            onChange={(event) => controller.setCell(line._key, key, event.target.value)} />
        : value || '—';
    },
  }));
}

export function AddDocumentLineColumn({ controller }) {
  const { editor } = controller;
  const [form] = Form.useForm();
  const comparable = (value) => value?.trim().normalize('NFC').toLocaleLowerCase('vi');

  useEffect(() => {
    if (editor) form.setFieldsValue({ title: editor.title });
  }, [editor, form]);

  return (
    <>
      <Button size="small" icon={<PlusOutlined />} onClick={() => controller.setEditor({ title: '' })}>Thêm cột</Button>
      <Modal open={!!editor} title={editor?.key ? 'Đổi tên cột' : 'Thêm cột vào bảng dòng hàng'}
        okText={editor?.key ? 'Lưu tên' : 'Thêm cột'} cancelText="Hủy" width={440}
        onCancel={() => controller.setEditor(null)} onOk={() => form.submit()}>
        <Form form={form} layout="vertical" onFinish={({ title }) => controller.nameColumn(title.trim())}>
          <Form.Item name="title" label="Tên cột" rules={[
            { required: true, whitespace: true, message: 'Nhập tên cột.' },
            { validator: (_, value) => controller.table.columns.some((column) =>
              column.key !== editor?.key && comparable(column.title) === comparable(value))
              ? Promise.reject(new Error('Tên cột đã có trên phiếu.')) : Promise.resolve() },
          ]}>
            <Input placeholder="Ví dụ: Màu hạt, Mã pallet, Ghi chú QC" maxLength={60} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
