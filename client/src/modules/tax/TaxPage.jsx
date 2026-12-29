import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Col, Descriptions, Drawer, Form, Input, Row, Select, Space, Table, Tag, Upload } from 'antd';
import { PlusOutlined, UploadOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { taxForms, taxPeriods, TAX_DECLARATION_PERMISSION as permission } from '../../../../shared/taxDeclarations.js';
import { taxDraftPeriods } from '../../../../shared/taxDrafts.js';
import { useCan } from '../../auth/usePermission.js';
import { qs } from '../../api/admin.js';
import { fetchFile, listFetch } from '../../api/catalog.js';
import { ApiError, apiFetch, apiRequest } from '../../api/client.js';
import { useSave } from '../../components/catalog.jsx';
import { reportPath } from '../reports/reportLinks.js';
import TaxDraftDrawer from './TaxDraftDrawer.jsx';

const endpoint = '/tax-declarations';
const queryKey = ['tax-declarations'];
const periodLabel = (row) => row.period_type === 'year' ? String(row.period_year)
  : `${taxPeriods[row.period_type]} ${row.period_number}/${row.period_year}`;

export default function TaxPage() {
  const { can } = useCan();
  const queryClient = useQueryClient();
  const [filters, setFilters] = useState({ page: 1, pageSize: 20 });
  const [editor, setEditor] = useState(null);
  const declarations = useQuery({
    queryKey: [...queryKey, filters],
    enabled: can(permission),
    queryFn: () => listFetch(endpoint + qs(filters)),
  });
  const reportLink = can('VAT_REGISTER') && <Link to={reportPath('vat')}>Bảng kê thuế GTGT</Link>;

  if (!can(permission)) return <Card title="Khai thuế" extra={reportLink}>
    <Alert showIcon type="info" message="Tài khoản chưa có quyền xem hoặc lập tờ khai thuế." />
  </Card>;

  const open = (mode, row) => setEditor({ mode, row, formCode: row.form_code, periodType: row.period_type });
  const Editor = editor && (editor.mode.startsWith('draft') || (editor.mode === 'view' && editor.row.draftHeader)
    ? TaxDraftDrawer : DeclarationDrawer);
  return <Space direction="vertical" size="middle" style={{ width: '100%' }}>
    <Card title="Khai thuế" extra={reportLink}>
      <Alert showIcon type="info" style={{ marginBottom: 16 }}
        message="Lập bản nháp và đối chiếu các chỉ tiêu ngay tại đây. Dùng Nhập XML để lưu hồ sơ gốc từ HTKK."
        description={<Space wrap>
          <a href="https://thuedientu.gdt.gov.vn/" target="_blank" rel="noreferrer">Cổng Thuế điện tử</a>
          <a href="https://vanban.chinhphu.vn/?docid=218974&pageid=27160" target="_blank" rel="noreferrer">Thông tư 89/2026/TT-BTC và đính chính</a>
        </Space>} />
      <Row gutter={[16, 16]}>
        {Object.entries(taxPeriods).map(([periodType, label]) => <Col key={periodType} xs={24} md={8}>
          <Card size="small" title={`Kê khai theo ${label.toLowerCase()}`} style={{ height: '100%' }}>
            <Space direction="vertical" size="middle">
              {Object.entries(taxForms).filter(([, form]) => form.periods.includes(periodType)).map(([formCode, form]) => (
                <div key={formCode}>
                  <strong>{formCode}</strong> · {form.title}
                  {can(permission, 'create') && <div><Space wrap>
                    {taxDraftPeriods[formCode].includes(periodType) && <Button type="link" icon={<PlusOutlined />} style={{ paddingInline: 0 }}
                      aria-label={`Lập tờ khai ${formCode} theo ${label.toLowerCase()}`}
                      onClick={() => setEditor({ mode: 'draftCreate', formCode, periodType })}>Lập tờ khai</Button>}
                    <Button type="link" icon={<UploadOutlined />} style={{ paddingInline: 0 }}
                    aria-label={`Nhập XML ${formCode} theo ${label.toLowerCase()}`}
                    onClick={() => setEditor({ mode: 'create', formCode, periodType })}>Nhập XML</Button>
                  </Space></div>}
                </div>
              ))}
            </Space>
          </Card>
        </Col>)}
      </Row>
    </Card>
    <Card title="Hồ sơ tờ khai đã lưu" extra={<Select allowClear value={filters.periodType} placeholder="Tất cả loại kỳ"
      style={{ width: 145 }} options={Object.entries(taxPeriods).map(([value, label]) => ({ value, label }))}
      onChange={(periodType) => setFilters((values) => ({ ...values, periodType, page: 1 }))} />}>
      {declarations.isError && <Alert showIcon type="error" message={declarations.error.message}
        action={<Button onClick={() => declarations.refetch()}>Thử lại</Button>} />}
      <Table rowKey="id" size="small" loading={declarations.isFetching} dataSource={declarations.data?.data ?? []}
        locale={{ emptyText: 'Chưa có tờ khai' }} scroll={{ x: 'max-content' }}
        pagination={{ current: filters.page, pageSize: filters.pageSize, total: declarations.data?.total,
          onChange: (page, pageSize) => setFilters((values) => ({ ...values, page, pageSize })) }}
        columns={[
          { title: 'Mẫu tờ khai', dataIndex: 'form_code', render: (code, row) =>
            <Button type="link" onClick={() => open('view', row)}>{code} · {taxForms[code].title}</Button> },
          { title: 'Kỳ kê khai', key: 'period', render: (_, row) => periodLabel(row) },
          { title: 'Từ ngày', dataIndex: 'period_start', render: formatDate },
          { title: 'Đến ngày', dataIndex: 'period_end', render: formatDate },
          { title: 'Lần khai', dataIndex: 'amendment_no', render: (value, row) =>
            row.sha256 || row.draftHeader ? (value ? `Bổ sung lần ${value}` : 'Lần đầu') : '—' },
          { title: 'Căn cứ mẫu', dataIndex: 'form_reference', render: (value) => value || '—' },
          { title: 'Người lưu', dataIndex: 'created_by_name' },
          { title: 'Trạng thái lưu', dataIndex: 'status', render: (status, row) =>
            status === 'cancelled' ? <Tag>Đã hủy lưu</Tag> : row.draftHeader ? <Tag color="gold">Bản nháp nội bộ</Tag>
              : row.sha256 ? <Tag color="blue">Đã lưu XML</Tag> : <Tag>Bản tổng hợp cũ</Tag> },
          { title: 'Thao tác', key: 'actions', render: (_, row) => row.status === 'draft' && <Space>
            {row.draftHeader && can(permission, 'update') && <Button size="small" onClick={() => open('draftEdit', row)}>Sửa bản nháp</Button>}
            {row.sha256 && can(permission, 'update') && <Button size="small" onClick={() => open('edit', row)}>Sửa ghi chú</Button>}
            {can(permission, 'cancel') && <Button size="small" danger onClick={() => open('cancel', row)}>Hủy lưu</Button>}
          </Space> },
        ]} />
    </Card>
    {Editor && <Editor {...editor} close={() => setEditor(null)}
      onSaved={() => {
        if (['create', 'draftCreate'].includes(editor.mode)) setFilters((values) => ({ ...values, page: 1, periodType: editor.periodType }));
        return queryClient.invalidateQueries({ queryKey });
      }} />}
  </Space>;
}

const formatDate = (date) => dayjs(date).format('DD/MM/YYYY');

function DeclarationDrawer({ mode, row, formCode, periodType, close, onSaved }) {
  const [form] = Form.useForm();
  const [saving, run] = useSave(form, onSaved, close);
  const create = mode === 'create';
  const view = mode === 'view';
  const cancel = mode === 'cancel';
  const { message } = App.useApp();
  const formInfo = taxForms[formCode];
  const initial = row ? { sourceReference: row.source_reference, note: row.note } : {};
  const idPath = row ? `${endpoint}/${row.id}` : endpoint;
  const verb = { create: 'Nhập XML', view: 'Xem hồ sơ', edit: 'Sửa ghi chú', cancel: 'Hủy lưu' }[mode];

  const save = async (values) => {
    if (cancel) return apiFetch(`${idPath}/cancel`, { method: 'POST', body: { ...values, version: row.version } });
    if (!create) return apiFetch(idPath, { method: 'PUT', body: { ...values, version: row.version } });
    const body = new FormData();
    body.append('file', values.files[0].originFileObj ?? values.files[0]);
    for (const [key, value] of Object.entries({ formCode, periodType, sourceReference: values.sourceReference, note: values.note })) {
      if (value) body.append(key, value);
    }
    const response = await apiRequest(endpoint, { method: 'POST', body });
    const payload = await response.json().catch(() => null);
    if (!response.ok) throw new ApiError(response.status, payload?.error?.code, payload?.error?.message ?? 'Không lưu được tệp XML.', payload?.error?.details);
    return payload?.data;
  };

  return <Drawer open width="min(600px, 100vw)" onClose={saving ? undefined : close} title={`${verb} · ${formCode}`}
    extra={!view && <Button type="primary" danger={cancel} loading={saving} onClick={() => run(save)}>
      {cancel ? 'Xác nhận hủy lưu' : 'Lưu hồ sơ'}
    </Button>}>
    <p><strong>{formInfo.title}</strong></p>
    {row && <p>{periodLabel(row)} · {formatDate(row.period_start)} – {formatDate(row.period_end)}</p>}
    {view && row.cancel_reason && <Alert showIcon type="warning" message={`Đã hủy lưu · ${row.cancel_reason}`} style={{ marginBottom: 16 }} />}
    {view && (row.sha256 ? <>
      <Descriptions column={1} size="small" items={[
        ['Mã số thuế', row.taxpayer_code], ['Lần khai', row.amendment_no ? `Bổ sung lần ${row.amendment_no}` : 'Lần đầu'],
        ['Căn cứ trên XML', row.form_reference], ['Phiên bản XML', row.xml_version], ['Nguồn hồ sơ', row.source_reference], ['Ghi chú', row.note],
      ].map(([label, value]) => ({ key: label, label, children: value || '—' }))} />
      <Button onClick={() => fetchFile(`${idPath}/xml`, { filename: `${formCode.replace('/', '-')}-${row.period_start}-L${row.amendment_no}.xml` })
        .catch((error) => message.error(error.message))}>Tải XML gốc</Button>
    </> : <>
      <Alert showIcon type="warning" message="Bản tổng hợp cũ chỉ dùng để tra cứu. Hãy nhập XML gốc từ HTKK để lưu hồ sơ tờ khai." />
      <Descriptions column={1} size="small" items={[
        ...Object.entries(formInfo.fields).map(([key, label]) => ({ key, label, children: row.amounts[key]?.toLocaleString('vi-VN') ?? '—' })),
        { key: 'note', label: 'Ghi chú', children: row.note || '—' },
      ]} />
    </>)}
    {!view && <Form form={form} layout="vertical" initialValues={initial}>
      {cancel ? <Form.Item name="reason" label="Lý do hủy"
        rules={[{ required: true, whitespace: true, message: 'Nhập lý do hủy tờ khai.' }]}>
        <Input.TextArea rows={3} maxLength={500} placeholder="Nhập lý do hủy tờ khai" />
      </Form.Item> : <>
        {create && <Form.Item name="files" label={`Tệp XML gốc · Kỳ ${taxPeriods[periodType].toLowerCase()}`}
          valuePropName="fileList" getValueFromEvent={(event) => event.fileList}
          rules={[{ type: 'array', min: 1, required: true, message: 'Chọn một tệp XML gốc.' }]}>
          <Upload accept=".xml" maxCount={1} beforeUpload={() => false}><Button icon={<UploadOutlined />}>Chọn XML</Button></Upload>
        </Form.Item>}
        <Form.Item name="sourceReference" label="Nguồn hồ sơ"><Input maxLength={200} placeholder="VD HTKK hoặc mã giao dịch trên cổng Thuế điện tử" /></Form.Item>
        <Form.Item name="note" label="Ghi chú"><Input.TextArea rows={3} maxLength={500} placeholder="Ghi nội dung cần kiểm tra thêm" /></Form.Item>
      </>}
    </Form>}
  </Drawer>;
}
