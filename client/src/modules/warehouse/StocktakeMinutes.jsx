import { useState } from 'react';
import { Alert, App, Button, Card, Descriptions, Form, Input, InputNumber, Modal, Select, Space, Tag, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DOC_CONFIG, stocktakeApi } from '../../api/inventory.js';
import { useCan } from '../../auth/usePermission.js';
import { useReferenceModal } from '../../components/ReferenceModalHost.jsx';

const statuses = {
  pending_accountant: ['Chờ kế toán kiểm tra', 'gold'], pending_director: ['Chờ giám đốc phê duyệt', 'blue'],
  rejected: ['Đã từ chối', 'red'], posted: ['Đã ghi sổ', 'green'],
};
const actions = { check: 'Kế toán xác nhận kiểm tra', approve: 'Giám đốc duyệt và ghi sổ', reject: 'Từ chối biên bản' };
const required = [{ required: true, message: 'Bắt buộc nhập.' }];
const locationLabel = (line) => `${line.zoneCode} / ${line.binCode} · ${line.itemCode}${line.lotNo ? ` · Lô ${line.lotNo}` : ''} · ${line.delta > 0 ? '+' : ''}${line.delta} ${line.baseUnitCode}`;
const option = (line) => ({ value: line.id, label: locationLabel(line) });

function MinutesForm({ lines, pairs, explanation, save, busy, onClose }) {
  const [form] = Form.useForm();
  const shortage = lines.filter((line) => line.delta < 0);
  const surplus = lines.filter((line) => line.delta > 0);
  const mapped = pairs.map(({ qtyMilli, ...pair }) => ({ fromId: pair.fromId, toId: pair.toId, note: pair.note, qty: qtyMilli / 1000 }));
  return <Modal open title="Lập biên bản xử lý chênh lệch" width={880} footer={null} onCancel={onClose}>
    <Form name="stocktakeMinutesCreate" form={form} layout="vertical" initialValues={{ explanation, pairs: mapped }} onFinish={(values) => save({ ...values, pairs: values.pairs ?? [] })}>
      <Form.Item name="explanation" label="Giải trình và đề xuất xử lý" rules={required}>
        <Input.TextArea placeholder="Nhập giải trình và đề xuất xử lý" rows={3} maxLength={1200} />
      </Form.Item>
      <Typography.Paragraph>Ghép ô thiếu và ô thừa khi đã xác minh hàng nằm sai vị trí. Phần còn lệch sẽ sinh phiếu nhập thừa hoặc xuất thiếu sau phê duyệt.</Typography.Paragraph>
      <Form.List name="pairs">{(fields, { add, remove }) => <>
        {fields.map(({ key, name }) => <Card size="small" key={key} style={{ marginBottom: 10 }}
          extra={<Button type="link" danger onClick={() => remove(name)}>Bỏ ghép</Button>}>
          <Form.Item name={[name, 'fromId']} label="Ô đang thiếu" rules={required}>
            <Select placeholder="Chọn ô đang thiếu" showSearch optionFilterProp="label" options={shortage.map(option)}
              onChange={() => form.setFieldValue(['pairs', name, 'toId'], undefined)} />
          </Form.Item>
          <Form.Item noStyle shouldUpdate>{({ getFieldValue }) => {
            const source = shortage.find((line) => line.id === getFieldValue(['pairs', name, 'fromId']));
            const targets = source ? surplus.filter((line) => line.itemId === source.itemId && line.lotId === source.lotId) : [];
            return <Form.Item name={[name, 'toId']} label="Ô tìm thấy hàng" rules={required}>
              <Select placeholder="Chọn ô tìm thấy hàng" showSearch optionFilterProp="label" options={targets.map(option)} />
            </Form.Item>;
          }}</Form.Item>
          <Form.Item name={[name, 'qty']} label="Số lượng sai vị trí" rules={required}><InputNumber placeholder="Nhập số lượng sai vị trí" min={0.001} max={1e9} precision={3} /></Form.Item>
          <Form.Item name={[name, 'note']} label="Căn cứ xác minh" rules={required}><Input placeholder="Nhập căn cứ xác minh" maxLength={300} /></Form.Item>
        </Card>)}
        <Space wrap>
          <Button onClick={() => add()} disabled={!shortage.some((src) => surplus.some((dst) => src.itemId === dst.itemId && src.lotId === dst.lotId))}>
            Ghép sai vị trí</Button>
          <Button type="primary" htmlType="submit" loading={busy}>Gửi kế toán kiểm tra</Button>
        </Space>
      </>}</Form.List>
    </Form>
  </Modal>;
}

export default function StocktakeMinutes({ stocktakeId, comparison }) {
  const { message } = App.useApp();
  const { can } = useCan();
  const { openReference } = useReferenceModal();
  const qc = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [action, setAction] = useState(null);
  const queryKey = ['stocktake-minutes', stocktakeId];
  const query = useQuery({ queryKey, queryFn: () => stocktakeApi.minutes(stocktakeId) });
  const update = useMutation({
    mutationFn: (command) => command(),
    onSuccess: (data) => {
      qc.setQueryData(queryKey, data);
      for (const key of [['stocktake', stocktakeId], ['stocktakes'], ['stocktake-rounds', stocktakeId], ['stocktake-history', stocktakeId], ['doc-references', 'KK', stocktakeId]]) {
        void qc.invalidateQueries({ queryKey: key });
      }
      setCreating(false); setAction(null);
      message.success(data.current.status === 'posted' ? 'Đã ghi sổ theo biên bản.' : 'Đã lưu biên bản.');
    },
    onError: (error) => { message.error(error.message); void query.refetch(); },
  });
  if (query.error) return <Alert type="error" showIcon message={query.error.message} />;
  if (!query.data) return null;
  const data = query.data;
  const current = data.current;
  const unconfirmed = comparison.filter((line) => line.finalQty == null).length;

  return <Card title="Biên bản xử lý chênh lệch" size="small" extra={<Space wrap>
    {data.canCreate && <Button type="primary" onClick={() => setCreating(true)}>{current ? 'Lập bản mới' : 'Lập biên bản'}</Button>}
    {current && <Button onClick={() => stocktakeApi.printMinutes(stocktakeId).catch((error) => message.error(error.message))}>In biên bản PDF</Button>}
  </Space>}>
    {current ? <Space direction="vertical" style={{ width: '100%' }}>
      <Descriptions size="small" column={1} items={[
        { key: 'status', label: `Bản ${current.revision}`, children: <Tag color={statuses[current.status][1]}>{statuses[current.status][0]}</Tag> },
        { key: 'author', label: 'Hội đồng lập', children: current.createdBy },
        { key: 'explanation', label: 'Giải trình và đề xuất', children: current.explanation },
        ...(current.accountant ? [{ key: 'accountant', label: 'Kế toán đã kiểm tra', children: `${current.accountant} · ${current.accountantNote}` }] : []),
        ...(current.director ? [{ key: 'director', label: 'Giám đốc đã duyệt', children: `${current.director} · ${current.directorNote}` }] : []),
        ...(current.rejectedBy ? [{ key: 'rejector', label: 'Lý do từ chối', children: `${current.rejectedBy} · ${current.rejectNote}` }] : []),
      ]} />
      {data.pairs.map((pair) => <Typography.Text key={`${pair.fromId}:${pair.toId}`}>
        {pair.itemCode}{pair.lotNo && ` · Lô ${pair.lotNo}`} · {pair.fromBin} → {pair.toBin} · SL {pair.qtyMilli / 1000} · {pair.note}
      </Typography.Text>)}
      {!!data.documents.length && <Space wrap><Typography.Text strong>Chứng từ đã ghi sổ</Typography.Text>
        {data.documents.map((doc) => can(DOC_CONFIG[doc.type]?.fn, 'view')
          ? <Button type="link" size="small" key={doc.id} onClick={() => openReference({ ...doc, canOpen: true })}>{doc.docNo}</Button>
          : <Tag key={doc.id}>{doc.docNo}</Tag>)}
      </Space>}
      {data.history.length > 1 && <Descriptions title="Bản trước" size="small" column={1} items={data.history.slice(1).map((entry) => ({
        key: entry.id, label: `Bản ${entry.revision}`, children: [entry.createdBy, statuses[entry.status][0], entry.rejectNote].filter(Boolean).join(' · '),
      }))} />}
      <Space wrap>
        {data.canCheck && <Button type="primary" onClick={() => setAction('check')}>{actions.check}</Button>}
        {data.canApprove && <Button type="primary" onClick={() => setAction('approve')}>{actions.approve}</Button>}
        {data.canReject && <Button danger onClick={() => setAction('reject')}>{actions.reject}</Button>}
      </Space>
    </Space> : <Typography.Text>{unconfirmed ? `Còn ${unconfirmed} dòng cần xác nhận số cuối.` : 'Đã đủ số cuối. Chờ hội đồng lập biên bản.'}</Typography.Text>}
    {creating && <MinutesForm lines={comparison} pairs={data.pairs} explanation={current?.explanation} busy={update.isPending}
      onClose={() => setCreating(false)} save={(body) => update.mutate(() => stocktakeApi.createMinutes(stocktakeId, body))} />}
    {action && <Modal open title={actions[action]} footer={null} onCancel={() => setAction(null)}>
      <Form name="stocktakeMinutesAction" layout="vertical" onFinish={({ note }) => update.mutate(() => stocktakeApi.actOnMinutes(stocktakeId, action, { minutesId: current.id, note }))}>
        {action === 'approve' && <Alert showIcon type="warning" message="Xác nhận sẽ sinh chứng từ điều chỉnh và ghi sổ." style={{ marginBottom: 12 }} />}
        <Form.Item name="note" label={action === 'reject' ? 'Lý do từ chối' : 'Ý kiến xác nhận'} rules={required}><Input.TextArea placeholder="Nhập diễn giải" maxLength={600} /></Form.Item>
        <Button type="primary" htmlType="submit" loading={update.isPending}>Xác nhận</Button>
      </Form>
    </Modal>}
  </Card>;
}
