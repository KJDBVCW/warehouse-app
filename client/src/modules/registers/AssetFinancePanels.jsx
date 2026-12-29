import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, DatePicker, Form, Input, InputNumber, Space, Table } from 'antd';
import dayjs from 'dayjs';
import { apiFetch } from '../../api/client.js';
import { listFetch } from '../../api/catalog.js';

const base = '/asset-finance';
const required = [{ required: true, message: 'Vui lòng nhập thông tin.' }];
const field = (key, label, control = <Input maxLength={300} />) => <Form.Item name={key} label={label} rules={required}>{control}</Form.Item>;
const numeric = (min = 0, max = 1e12) => <InputNumber min={min} max={max} precision={0} style={{ width: '100%' }} />;
const money = (value) => value == null ? '—' : value.toLocaleString('vi-VN') + ' ₫';
const date = (value) => dayjs(value).format('DD/MM/YYYY');
const amountColumn = (title, dataIndex) => ({ title, dataIndex, align: 'right', render: money });

export const assetOperationLabels = {
  plan: 'Lập kế hoạch khấu hao', depreciation: 'Tính khấu hao', revaluation: 'Đánh giá lại',
  ownership: 'Chuyển tài sản thuê tài chính thành tài sản sở hữu',
  register: 'Ghi tăng', move: 'Điều chuyển', retire: 'Ghi giảm', check: 'Kiểm kê',
};

export function openAssetOperation(setEditor, kind, AssetSelect, asset, initialAssetKey) {
  const usesTerms = kind === 'plan' || kind === 'revaluation';
  const depreciating = kind === 'depreciation';
  const nextMonth = asset?.valuation_json ? JSON.parse(asset.valuation_json).nextMonth : null;
  setEditor({
    title: assetOperationLabels[kind], apiBase: base, path: kind,
    initial: { assetKey: initialAssetKey, residual: 0, accumulated: 0, startMonth: dayjs(),
      period: nextMonth ? dayjs(nextMonth + '-01') : dayjs().subtract(1, 'month') },
    setup: depreciating ? {
      label: 'Lập kế hoạch khấu hao',
      open: (open, form) => openAssetOperation(open, 'plan', AssetSelect, asset, form.getFieldValue('assetKey')),
      complete: (saved, form) => {
        const assetKey = form.getFieldValue('assetKey');
        if (asset || Number(assetKey?.split(':')[0]) === saved.asset_id) form.setFieldValue('period', dayjs(saved.state.nextMonth + '-01'));
      },
    } : undefined,
    resolve: ({ assetKey, startMonth, period, ...payload }) => ({
      path: kind,
      payload: {
        ...payload, assetId: asset?.id ?? Number(assetKey.split(':')[0]),
        ...(usesTerms ? { startMonth: startMonth.format('YYYY-MM') } : {}),
        ...(depreciating ? { period: period.format('YYYY-MM') } : {}),
      },
    }),
    fields: <>
      {asset ? <p>{asset.code} · {asset.name}</p> : field('assetKey', 'Tài sản', <AssetSelect kind="assets" ownership={kind === 'ownership' ? 'finance_lease' : undefined} />)}
      {depreciating ? field('period', 'Kỳ tính khấu hao', <DatePicker picker="month" format="MM/YYYY" />) : <>
        {field('date', 'Ngày hiệu lực', <DatePicker format="DD/MM/YYYY" />)}
        {field('reference', 'Chứng từ đối chiếu')}
        {kind === 'revaluation' && field('gross', 'Nguyên giá sau đánh giá (₫)', numeric(1))}
        {usesTerms && <>
          {field('accumulated', 'Khấu hao lũy kế tại thời điểm hiệu lực (₫)', numeric())}
          {field('residual', 'Giá trị thu hồi ước tính (₫)', numeric())}
          {field('startMonth', 'Kỳ bắt đầu kế hoạch', <DatePicker picker="month" format="MM/YYYY" />)}
          {field('months', 'Số tháng khấu hao còn lại', numeric(1, 600))}
        </>}
        {field('note', 'Diễn giải', <Input.TextArea maxLength={300} rows={3} />)}
      </>}
      {depreciating && <Alert showIcon type="info" message="Ghi khấu hao theo thứ tự từng tháng đã kết thúc. Có thể lập kế hoạch ngay tại đây nếu tài sản chưa có kế hoạch." />}
    </>,
  });
}

export function AssetFinanceHistory({ assetId }) {
  const history = useQuery({
    queryKey: ['registers', 'asset-finance', 'history', assetId], queryFn: () => apiFetch(`${base}/history/${assetId}`),
  });
  return <Card size="small" title="Giá trị và quyền sở hữu" style={{ marginTop: 16 }}>
    {history.isError && <Alert showIcon type="error" message={history.error.message} />}
    <Table rowKey="id" size="small" loading={history.isFetching} dataSource={history.data ?? []} scroll={{ x: 'max-content' }} columns={[
      { title: 'Ngày', dataIndex: 'effective_date', render: date },
      { title: 'Nghiệp vụ', dataIndex: 'kind', render: (kind) => assetOperationLabels[kind] },
      amountColumn('Mức khấu hao', 'amount'),
      { title: 'Giá trị còn lại', key: 'carrying', align: 'right', render: (_, row) => money(row.state ? row.state.gross - row.state.accumulated : null) },
      { title: 'Chứng từ', dataIndex: 'reference' }, { title: 'Diễn giải', dataIndex: 'note' }, { title: 'Người ghi nhận', dataIndex: 'actor' },
    ]} />
  </Card>;
}

export function AssetOperationList({ kind, onCreate }) {
  const annual = kind === 'annual';
  const [year, setYear] = useState(dayjs());
  const [page, setPage] = useState(1);
  const title = annual ? 'Bảng khấu hao tài sản cố định theo năm' : assetOperationLabels[kind];
  const lifecycle = ['register', 'retire', 'move', 'check'].includes(kind);
  const query = useQuery({
    queryKey: ['registers', 'asset-finance', kind, annual ? year.year() : null, page],
    queryFn: () => listFetch(`${base}/reports?${new URLSearchParams({ kind, page, ...(annual ? { year: year.year() } : {}) })}`),
  });
  return <Card title={title} extra={onCreate && <Button type="primary" onClick={onCreate}>{assetOperationLabels[kind]}</Button>}>
    {annual && <Space style={{ marginBottom: 12 }}>
      <DatePicker picker="year" value={year} allowClear={false} onChange={(value) => { if (value) { setYear(value); setPage(1); } }} />
    </Space>}
    {query.isError && <Alert showIcon type="error" message={query.error.message} />}
    <Table rowKey="id" size="small" loading={query.isFetching} dataSource={query.data?.data ?? []} scroll={{ x: 'max-content' }}
      pagination={{ current: page, pageSize: 20, total: query.data?.total, onChange: setPage, showSizeChanger: false }}
      columns={[
        { title: 'Mã tài sản', dataIndex: 'code' }, { title: 'Tên tài sản', dataIndex: 'name' },
        ...(annual ? [{ title: 'Số kỳ', dataIndex: 'periods' }, amountColumn('Tổng khấu hao trong năm', 'amount')] : [
          { title: 'Ngày', dataIndex: 'date', render: date },
          ...(kind === 'depreciation' ? [{ title: 'Kỳ', dataIndex: 'period_month' }, amountColumn('Khấu hao kỳ', 'amount')] : []),
          ...(kind === 'revaluation' ? [
            { title: 'Nguyên giá sau đánh giá', key: 'gross', render: (_, row) => money(row.state?.gross) },
            { title: 'Giá trị còn lại', key: 'carrying', render: (_, row) => money(row.state ? row.state.gross - row.state.accumulated : null) },
          ] : []),
          { title: 'Bộ phận', key: 'department', render: (_, row) => row.department ?? row.snapshot?.department ?? '—' },
          ...(lifecycle ? [] : [{ title: 'Chứng từ', dataIndex: 'reference' }]),
          ...(kind === 'check' ? [{ title: 'Kết quả', key: 'condition', render: (_, row) => (
            { present: 'Có đủ', damaged: 'Hư hỏng', missing: 'Không tìm thấy' }[row.snapshot?.condition] ?? '—'
          ) }] : []),
          { title: 'Diễn giải', dataIndex: 'note' },
        ]),
      ]} />
  </Card>;
}
