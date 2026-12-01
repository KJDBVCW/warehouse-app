import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownOutlined, ArrowUpOutlined, DeleteOutlined, PlusOutlined, SettingOutlined } from '@ant-design/icons';
import { Alert, App, Button, Checkbox, Collapse, Dropdown, Form, Input, InputNumber, Popconfirm, Select, Space, Table, Tag, Typography } from 'antd';
import { apiFetch } from '../../api/client.js';
import { useAuth } from '../../auth/AuthContext.jsx';
import SettingsDrawer from '../../components/SettingsDrawer.jsx';
import { COLUMN_KINDS, columnNameKey, customColumn, isTotalColumn, receiptEditorLayout, standardColumns } from './receiptLayout.js';

const kindOptions = ['text', 'number', 'date'].map((value) => ({ value, label: COLUMN_KINDS[value] }));
const fieldKey = (row) => row.source + ':' + (row.localKey ?? row.field);

export default function ReceiptTemplateMenu({
  docType = 'NK', documentLabel = 'phiếu nhập', columns = standardColumns, titles, definitions, standard,
  allowCustomColumns = true, canPrint, printLabel = 'In mẫu chuẩn 01-VT', onStandard, onPrint, onApply, onDetail,
}) {
  const { message } = App.useApp();
  const { user } = useAuth();
  const client = useQueryClient();
  const [form] = Form.useForm();
  const [editor, setEditor] = useState(null);
  const [manage, setManage] = useState(false);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const nextColumn = useRef(0);
  const key = ['receipt-form-templates', docType];
  const url = (id) => '/receipt-form-templates' + (id ? '/' + id : '') + '?docType=' + docType;
  const query = useQuery({ queryKey: key, queryFn: () => apiFetch(url()) });
  const templates = query.data ?? [];
  const active = templates.find((template) => template.id === selected);

  function edit(template, copy = false, fromCurrent = false) {
    const fields = [...(template?.columns ?? [])];
    if (fromCurrent && !standard) {
      const names = new Set(fields.map(columnNameKey));
      for (const title of titles) {
        if (fields.length >= 20) break;
        if (!names.has(columnNameKey(title))) fields.push(title);
      }
    }
    const layout = receiptEditorLayout(template, fields, definitions, columns);
    setEditor({ template: copy ? null : template, layout });
    setSearch('');
    form.setFieldsValue({ name: copy ? '' : template?.name ?? (fromCurrent ? `Mẫu ${documentLabel} của tôi` : ''),
      shared: !copy && !!template?.shared });
  }

  function apply(template) {
    setSelected(template.id);
    onApply(template);
  }

  async function save(template, values) {
    setBusy(true);
    try {
      const result = await apiFetch(url(template?.id), {
        method: template?.id ? 'PUT' : 'POST', body: { ...values, version: template?.version },
      });
      await client.invalidateQueries({ queryKey: key });
      if (result.archived) {
        if (selected === result.id) {
          setSelected(null);
          onStandard();
        }
      } else {
        setEditor(null);
        setManage(false);
        apply(result);
      }
      message.success(result.archived ? 'Đã lưu trữ mẫu.' : 'Đã lưu và áp dụng mẫu.');
    } catch (error) {
      message.error(error.message);
    } finally {
      setBusy(false);
    }
  }

  function changeRows(section, update) {
    setEditor((current) => ({ ...current, layout: { ...current.layout, [section]: update(current.layout[section]) } }));
  }

  function patch(section, index, data) {
    changeRows(section, (rows) => rows.map((row, i) => i === index ? { ...row, ...data } : row));
  }

  function move(index, delta) {
    changeRows('lines', (rows) => {
      const next = [...rows];
      const other = index + delta;
      [next[index], next[other]] = [next[other], next[index]];
      return next;
    });
  }

  const lines = editor?.layout.lines ?? [];
  const numberOfCustom = lines.filter((row) => row.source === 'custom').length;
  const infoById = new Map(definitions.map((field) => [field.id, field]));
  const filter = columnNameKey(search);
  const lineRows = lines.map((row, index) => ({ ...row, index }))
    .filter((row) => columnNameKey(row.label).includes(filter) || columnNameKey(row.field).includes(filter));

  function submit({ name, shared }) {
    const cleanLines = lines.map(({ localKey, ...row }) => ({
      ...row, field: row.field.trim(), label: row.label.trim(),
      kind: row.source === 'custom' ? row.kind : undefined,
    }));
    const info = editor.layout.info.map((field) => ({ ...field, label: field.label.trim() }));
    const columns = cleanLines.filter((row) => row.source === 'custom').map((row) => row.field);
    if (cleanLines.some((row) => !row.field || !row.label || !row.width) || info.some((field) => !field.label)) {
      message.warning('Nhập đủ tên và độ rộng cho các cột.');
      return;
    }
    if (new Set(columns.map(columnNameKey)).size !== columns.length) {
      message.warning('Tên dữ liệu của các cột bổ sung phải khác nhau.');
      return;
    }
    void save(editor.template, { name, shared, columns, layout: { lines: cleanLines, info } });
  }

  const items = [
    { key: 'standard', label: 'Mẫu chuẩn' },
    { key: 'edit', label: 'Sửa mẫu hiện tại' },
    { key: 'new', label: 'Thêm mẫu mới' },
    { key: 'manage', label: 'Quản lý mẫu' },
    { type: 'divider' },
    { key: 'detail', label: 'Màn hình chi tiết · Alt+Shift+D' },
    ...(canPrint ? [{ key: 'print', label: printLabel }] : []),
  ];
  const settingsLabel = `Cài đặt mẫu ${documentLabel}`;
  return <>
    <Dropdown menu={{ items, onClick: ({ key: action }) => {
      if (action === 'standard') { setSelected(null); onStandard(); }
      if (action === 'edit') edit(active, active && !active.canManage, true);
      if (action === 'new') edit(null);
      if (action === 'manage') setManage(true);
      if (action === 'detail') onDetail();
      if (action === 'print') onPrint();
    } }} trigger={['click']}>
      <Button type="text" icon={<SettingOutlined />} aria-label={settingsLabel}
        title={active?.name ? 'Mẫu đang dùng · ' + active.name : settingsLabel} />
    </Dropdown>

    <SettingsDrawer title={`Quản lý mẫu ${documentLabel}`} open={manage} closeLabel="Đóng" onClose={() => setManage(false)}
      extra={<Button type="primary" icon={<PlusOutlined />} onClick={() => edit(null)}>Thêm mẫu</Button>}>
      {query.isError && <Alert type="error" showIcon message={query.error.message} />}
      <Table rowKey="id" pagination={false} size="small" loading={query.isLoading} dataSource={templates}
        locale={{ emptyText: 'Chưa có mẫu đã lưu.' }}
        columns={[
          { title: 'Tên mẫu', dataIndex: 'name', render: (name, row) => <Space wrap>{name}{selected === row.id && <Tag color="blue">Đang dùng</Tag>}</Space> },
          { title: 'Phạm vi', dataIndex: 'shared', render: (value) => value ? 'Dùng chung' : 'Cá nhân' },
          { title: 'Thao tác', render: (_, row) => <Space size={2} wrap>
            <Button type="link" onClick={() => { apply(row); setManage(false); }}>Áp dụng</Button>
            <Button type="link" onClick={() => edit(row, !row.canManage)}>{row.canManage ? 'Sửa' : 'Tạo bản sao'}</Button>
            {row.canManage && <Popconfirm title="Lưu trữ mẫu này?" onConfirm={() => save(row, { archived: true })}>
              <Button type="link" danger disabled={busy}>Lưu trữ</Button>
            </Popconfirm>}
          </Space> },
        ]} />
    </SettingsDrawer>

    <SettingsDrawer title={`${editor?.template?.id ? 'Tùy chỉnh' : 'Thiết lập'} mẫu ${documentLabel}`}
      open={!!editor} width="min(1100px, 100vw)" onClose={() => setEditor(null)} busy={busy}
      onSave={() => form.submit()} saveLabel="Lưu và áp dụng"
      footerActions={<Button disabled={busy} onClick={() => {
        setEditor((current) => ({ ...current, layout: receiptEditorLayout(null, [], definitions, columns) }));
        setSearch('');
      }}>Lấy cấu hình mặc định</Button>}>
      <Form form={form} layout="vertical" onFinish={submit}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 18 }}>
          <Form.Item name="name" label="Tên mẫu" style={{ flex: '1 1 240px' }}
            rules={[{ required: true, whitespace: true, message: 'Nhập tên mẫu.' }]}>
            <Input maxLength={80} placeholder={`Ví dụ: Mẫu ${documentLabel} theo ca`} />
          </Form.Item>
          {user?.isAdmin && <Form.Item name="shared" valuePropName="checked">
            <Checkbox>Dùng chung cho người có quyền xem chứng từ</Checkbox>
          </Form.Item>}
        </div>
      </Form>
      <Collapse defaultActiveKey={['lines']} items={[
        { key: 'info', label: 'Thông tin bổ sung', children: <Table rowKey="fieldId" pagination={false} size="small"
          locale={{ emptyText: 'Chưa có trường thông tin bổ sung được thiết lập.' }} dataSource={editor?.layout.info ?? []}
          columns={[
            { title: 'Trường dữ liệu', render: (_, row) => infoById.get(row.fieldId)?.label },
            { title: 'Tên hiển thị', render: (_, row, index) => <Input aria-label="Tên hiển thị trường bổ sung"
              value={row.label} maxLength={60} onChange={(e) => patch('info', index, { label: e.target.value })} /> },
            { title: 'Hiện', render: (_, row, index) => <Checkbox aria-label={'Hiện ' + row.label}
              checked={row.visible} onChange={(e) => patch('info', index, { visible: e.target.checked })} /> },
            { title: 'Chỉ đọc', render: (_, row, index) => <Checkbox aria-label={'Chỉ đọc ' + row.label}
              checked={row.readOnly} onChange={(e) => patch('info', index, { readOnly: e.target.checked })} /> },
          ]} /> },
        { key: 'lines', label: allowCustomColumns ? 'Hàng tiền' : 'Bảng nghiệp vụ', children: <>
          <Space wrap style={{ marginBottom: 10 }}>
            <Input.Search allowClear placeholder="Tìm cột theo tên" value={search} onChange={(event) => setSearch(event.target.value)} />
            {allowCustomColumns && <Button icon={<PlusOutlined />} disabled={numberOfCustom >= 20} onClick={() => {
              nextColumn.current += 1;
              const localKey = 'new-' + nextColumn.current;
              changeRows('lines', (rows) => [...rows, { ...customColumn(''), localKey }]);
              setSearch('');
            }}>Thêm cột bổ sung</Button>}
          </Space>
          <Table rowKey={fieldKey} size="small" pagination={false} scroll={{ x: 940 }} dataSource={lineRows}
            columns={[
              { title: 'Vị trí', width: 76, render: (_, row) => <Space size={0}>
                <Button size="small" type="text" icon={<ArrowUpOutlined />} aria-label={'Đưa lên ' + row.label}
                  disabled={!row.index || isTotalColumn(row)} onClick={() => move(row.index, -1)} />
                <Button size="small" type="text" icon={<ArrowDownOutlined />} aria-label={'Đưa xuống ' + row.label}
                  disabled={row.index === lines.length - 1 || isTotalColumn(row)} onClick={() => move(row.index, 1)} />
              </Space> },
              { title: 'Hiện', width: 50, render: (_, row) => <Checkbox checked={row.visible} disabled={row.source === 'standard'}
                aria-label={'Hiện cột ' + row.label} onChange={(e) => patch('lines', row.index, { visible: e.target.checked })} /> },
              { title: 'Tên dữ liệu', width: 160, render: (_, row) => row.source === 'standard'
                ? columns.find((column) => column.field === row.field)?.label
                : row.localKey ? <Input value={row.field} maxLength={60} placeholder="Ví dụ: Mã pallet" aria-label="Tên dữ liệu cột bổ sung"
                  onChange={(e) => patch('lines', row.index, { field: e.target.value,
                    label: row.label === row.field ? e.target.value : row.label })} /> : row.field },
              { title: 'Tên hiển thị', width: 175, render: (_, row) => <Input aria-label={'Tên hiển thị ' + row.field}
                value={row.label} maxLength={60} onChange={(e) => patch('lines', row.index, { label: e.target.value })} /> },
              { title: 'Rộng (px)', width: 105, render: (_, row) => <InputNumber aria-label={'Độ rộng ' + row.label}
                value={row.width} min={80} max={600} precision={0} onChange={(width) => patch('lines', row.index, { width })} /> },
              { title: 'Chỉ đọc', width: 75, render: (_, row) => <Checkbox checked={row.readOnly} disabled={row.source === 'standard'}
                aria-label={'Chỉ đọc cột ' + row.label} onChange={(e) => patch('lines', row.index, { readOnly: e.target.checked })} /> },
              { title: 'Ghim trái', width: 80, render: (_, row) => <Checkbox checked={row.pinned} disabled={isTotalColumn(row)}
                aria-label={'Ghim cột ' + row.label} onChange={(e) => patch('lines', row.index, { pinned: e.target.checked })} /> },
              { title: 'Kiểu dữ liệu', width: 125, render: (_, row) => row.source === 'standard' ? COLUMN_KINDS[row.kind]
                : <Select aria-label={'Kiểu dữ liệu ' + row.label} value={row.kind} options={kindOptions} style={{ width: '100%' }}
                  onChange={(kind) => patch('lines', row.index, { kind })} /> },
              { title: '', width: 46, render: (_, row) => row.source === 'custom' && <Button type="text" danger
                icon={<DeleteOutlined />} aria-label={'Bỏ cột khỏi mẫu ' + row.label}
                onClick={() => changeRows('lines', (rows) => rows.filter((_, index) => index !== row.index))} /> },
            ]} />
          <Typography.Text type="secondary">Các cột nghiệp vụ luôn hiển thị. Ghim trái đưa cột lên đầu bảng.</Typography.Text>
        </> },
      ]} />
    </SettingsDrawer>
  </>;
}
