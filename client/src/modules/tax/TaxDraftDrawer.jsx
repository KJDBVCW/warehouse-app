import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Col, Descriptions, Drawer, Form, Input, InputNumber, Row, Select, Space, Tabs, Tag } from 'antd';
import dayjs from 'dayjs';
import { taxForms, taxPeriods } from '../../../../shared/taxDeclarations.js';
import { draftSections, sumDraft, taxDraftHeaders, TAX_DRAFT_REFERENCE } from '../../../../shared/taxDrafts.js';
import { apiFetch } from '../../api/client.js';
import { fetchFile } from '../../api/catalog.js';
import { useSave } from '../../components/catalog.jsx';

const endpoint = '/tax-declarations';
const moneyFormat = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 4 });
const placeholders = {
  taxpayerName: 'Tên theo đăng ký thuế', agentTaxCode: '10 hoặc 13 chữ số', email: 'VD ketoan@doanhnghiep.vn',
  annexes: 'VD 05-1/BK-QTT-TNCN và bảng lương cần đối chiếu',
};

export default function TaxDraftDrawer({ mode, row, formCode, periodType, close, onSaved }) {
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [tab, setTab] = useState('header');
  const [saving, run] = useSave(form, onSaved, close);
  const creating = mode === 'draftCreate';
  const viewing = mode === 'view';
  const today = dayjs();
  const defaults = useQuery({
    queryKey: ['tax-draft-defaults'],
    queryFn: () => apiFetch(`${endpoint}/draft-defaults`),
    enabled: creating,
  }).data;
  useEffect(() => {
    if (!defaults) return;
    for (const [key, value] of [
      ['taxpayerCode', defaults.taxpayerCode], [['header', 'taxpayerName'], defaults.taxpayerName],
      [['header', 'address'], defaults.address],
    ]) {
      if (value && !form.isFieldTouched(key)) form.setFieldValue(key, value);
    }
  }, [defaults, form]);
  const sections = draftSections(formCode);
  const entered = Form.useWatch('indicators', form) ?? row?.amounts.input ?? {};
  const totals = viewing ? row.amounts.totals : sumDraft(formCode, entered);
  const initialValues = row ? {
    header: row.draftHeader, indicators: row.amounts.input, note: row.note, sourceReference: row.source_reference,
  } : {
    year: today.year(), amendment: 0,
    periodNumber: periodType === 'year' ? undefined : periodType === 'quarter' ? Math.ceil((today.month() + 1) / 3) : today.month() + 1,
  };
  function save({ header, indicators, note, sourceReference, ...identity }) {
    const body = { header, indicators: Object.fromEntries(Object.entries(indicators ?? {}).filter(([, value]) => value != null)),
      note, sourceReference };
    return creating
      ? apiFetch(`${endpoint}/drafts`, { method: 'POST', body: { ...body, ...identity, formCode, periodType } })
      : apiFetch(`${endpoint}/drafts/${row.id}`, { method: 'PUT', body: { ...body, version: row.version } });
  }
  function exportDraft() {
    return fetchFile(`${endpoint}/drafts/${row.id}/excel`, {
      filename: `ban-nhap-${formCode.replace('/', '-')}-${row.period_end}-L${row.amendment_no}.xlsx`,
    }).catch((error) => message.error(error.message));
  }
  async function submit() {
    const saved = await run(save);
    if (!saved && form.getFieldsError().some(({ name, errors }) => name[0] !== 'indicators' && errors.length)) {
      setTab('header');
    }
  }

  return <Drawer open width="min(920px, 100vw)" onClose={saving ? undefined : close}
    title={`${viewing ? 'Xem bản nháp' : creating ? 'Lập tờ khai' : 'Sửa bản nháp'} · ${formCode}`}
    extra={viewing ? <Button onClick={exportDraft}>Xuất Excel</Button>
      : <Button type="primary" onClick={submit} loading={saving}>Lưu bản nháp</Button>}>
    <Space align="baseline" wrap><strong>{taxForms[formCode].title}</strong><Tag>{row?.form_reference ?? TAX_DRAFT_REFERENCE}</Tag></Space>
    <Alert showIcon type={row?.status === 'cancelled' ? 'warning' : 'info'} style={{ marginBlock: 12 }}
      message={row?.status === 'cancelled' ? `Đã hủy lưu · ${row.cancel_reason}` : 'Bản nháp nội bộ để đối chiếu trước khi lập hồ sơ nộp thuế.'} />
    {row && <Descriptions style={{ marginBottom: 12 }} size="small" column={{ xs: 1, sm: 3 }} items={[
      { key: 'period', label: 'Kỳ kê khai', children: `${dayjs(row.period_start).format('DD/MM/YYYY')} – ${dayjs(row.period_end).format('DD/MM/YYYY')}` },
      { key: 'mst', label: 'Mã số thuế', children: row.taxpayer_code },
      { key: 'amendment', label: 'Lần khai', children: row.amendment_no ? `Bổ sung lần ${row.amendment_no}` : 'Lần đầu' },
    ]} />}
    <Form form={form} layout="vertical" initialValues={initialValues} disabled={viewing}>
      <Tabs activeKey={tab} onChange={setTab} items={[
        { key: 'header', label: 'Thông tin tờ khai', forceRender: true, children: <Row gutter={16}>
          {creating && <>
            <Col xs={12} sm={6}>
              <Form.Item name="year" label="Năm" rules={[{ required: true, message: 'Chọn năm kê khai.' }]}>
                <InputNumber style={{ width: '100%' }} min={2026} max={2099} precision={0} />
              </Form.Item>
            </Col>
            {periodType !== 'year' && <Col xs={12} sm={6}>
              <Form.Item name="periodNumber" label={taxPeriods[periodType]} rules={[{ required: true, message: 'Chọn kỳ kê khai.' }]}>
                <Select options={Array.from({ length: periodType === 'quarter' ? 4 : 12 }, (_, index) => ({
                  value: index + 1, label: `${taxPeriods[periodType]} ${index + 1}`,
                }))} />
              </Form.Item>
            </Col>}
            <Col xs={12} sm={6}>
              <Form.Item name="amendment" label="Lần bổ sung" rules={[{ required: true, message: 'Nhập 0 cho lần đầu.' }]}
                extra="Lần đầu nhập 0">
                <InputNumber style={{ width: '100%' }} min={0} max={99} precision={0} />
              </Form.Item>
            </Col>
            <Col xs={12} sm={6}>
              <Form.Item name="taxpayerCode" label="Mã số thuế"
                rules={[{ required: true, pattern: /^\d{10}(?:-?\d{3})?$/, message: 'Nhập mã số thuế 10 hoặc 13 chữ số.' }]}>
                <Input placeholder="10 hoặc 13 chữ số" maxLength={14} />
              </Form.Item>
            </Col>
            {formCode === '03/TNDN' && <>
              <Col xs={24} sm={12}>
                <Form.Item name="fiscalStart" label="Bắt đầu kỳ tài chính" extra="Bỏ trống cả hai ngày để dùng năm dương lịch.">
                  <Input type="date" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={12}>
                <Form.Item name="fiscalEnd" label="Kết thúc kỳ tài chính" extra="Chọn ngày thuộc năm kê khai ở trên.">
                  <Input type="date" />
                </Form.Item>
              </Col>
            </>}
          </>}
          {Object.entries(taxDraftHeaders).filter(([key]) => key !== 'annexes').map(([key, label]) => <Col key={key} xs={24} sm={12}>
            <Form.Item name={['header', key]} label={label}
              rules={key === 'taxpayerName' ? [{ required: true, whitespace: true, message: 'Nhập tên người nộp thuế.' }] : undefined}>
              <Input maxLength={250} placeholder={placeholders[key] ?? label} />
            </Form.Item>
          </Col>)}
          <Col span={24}>
            <Form.Item name="sourceReference" label="Nguồn số liệu"><Input maxLength={200} placeholder="VD Bảng kê thuế GTGT tháng 11" /></Form.Item>
          </Col>
          <Col span={24}>
            <Form.Item name="note" label="Ghi chú"><Input.TextArea rows={2} maxLength={500} /></Form.Item>
          </Col>
        </Row> },
        ...sections.map((section) => ({ key: section.title, label: section.title, forceRender: true,
          children: <Row gutter={16}>{section.fields.map(({ key, label, unit }) => <Col key={key} xs={24} sm={12}>
            {section.calculated
              ? <Form.Item label={`[${key}] ${label}`}><strong>{moneyFormat.format(totals[key])} {unit}</strong></Form.Item>
              : <Form.Item name={['indicators', key]} label={`[${key}] ${label}`}>
                <InputNumber style={{ width: '100%' }} min={unit === 'đ' ? -1e14 : 0} max={unit === '%' ? 100 : 1e14}
                  precision={unit === '%' ? undefined : 0} addonAfter={unit} placeholder="Nhập số liệu" />
              </Form.Item>}
          </Col>)}</Row> })),
        { key: 'annexes', label: 'Đối chiếu phụ lục', forceRender: true, children:
          <Form.Item name={['header', 'annexes']} label={taxDraftHeaders.annexes}>
            <Input.TextArea rows={5} maxLength={1500} placeholder={placeholders.annexes} />
          </Form.Item> },
      ]} />
    </Form>
  </Drawer>;
}
