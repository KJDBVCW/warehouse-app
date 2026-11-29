import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Checkbox, Descriptions, Form, Grid, Input, InputNumber, Modal, Pagination, Select, Space, Table, Tag, Typography } from 'antd';
import CatalogItemSelect from '../../components/CatalogItemSelect.jsx';
import { inventoryApi, stocktakeApi } from '../../api/inventory.js';
import StocktakeMinutes from './StocktakeMinutes.jsx';

const qtyText = (value) => value == null ? '—' : value.toLocaleString('vi-VN');
const signedText = (value) => `${value > 0 ? '+' : ''}${qtyText(value)}`;
const stocktakeKey = (row) => `${row.binId}:${row.itemId}:${row.lotId ?? 0}`;
const roundsText = (row) => `${row.kind === 'verify' ? 'Hội đồng xác minh' : 'Nhân viên đếm'} vòng ${row.round}`;
const locationText = (row) => [row.zoneCode, row.rackCode, row.levelNo == null ? null : `Tầng ${row.levelNo}`, row.binCode].filter(Boolean).join(' / ');
const lotText = (row) => [row.lotNo, row.expDate].filter(Boolean).join(' / ');
const pageSize = 20;
const locationColumns = [
  { title: 'Khu / Kệ / Tầng / Ô', width: 180, render: (_, row) => locationText(row) },
  { title: 'Mặt hàng', width: 220, render: (_, row) => `${row.itemCode} – ${row.itemName}` },
  { title: 'Lô / Hạn dùng', width: 125, render: (_, row) => lotText(row) || '—' },
  { title: 'ĐVT', dataIndex: 'baseUnitCode', width: 65 },
];
const required = [{ required: true, message: 'Bắt buộc nhập.' }];

function RoundRecord({ data, bins, onSubmit, busy }) {
  const { lg } = Grid.useBreakpoint();
  const compact = !lg;
  const [extra, setExtra] = useState([]);
  const [page, setPage] = useState(1);
  const [counts, setCounts] = useState({});
  const [file, setFile] = useState(null);
  const [note, setNote] = useState('');
  const [ack, setAck] = useState(false);
  const [binId, setBinId] = useState(null);
  const [item, setItem] = useState(null);
  const [lotId, setLotId] = useState(null);
  const { message } = App.useApp();
  const lots = useQuery({ queryKey: ['stocktake-round-lots', item?.id], queryFn: () => inventoryApi.lotsForItem(item.id), enabled: !!item?.lotTracked });
  const rows = [...data.lines, ...extra];
  const currentPage = Math.min(page, Math.max(1, Math.ceil(rows.length / pageSize)));
  const pagination = { current: currentPage, pageSize, showSizeChanger: false, onChange: setPage };
  const foundCount = rows.filter((row) => counts[stocktakeKey(row)] != null).length;
  const countStep = data.next.kind === 'count';

  function addFound() {
    const bin = bins.find((row) => row.id === binId);
    if (!bin || !item || (item.lotTracked && !lotId)) return;
    const lot = lots.data?.find((row) => row.id === lotId);
    const row = { binId, itemId: item.id, lotId: lotId ?? null, binCode: bin.code, zoneCode: bin.zoneCode, rackCode: bin.rackCode,
      levelNo: bin.levelNo, itemCode: item.code, itemName: item.name, baseUnitCode: item.baseUnitCode, lotNo: lot?.lotNo, expDate: lot?.expDate };
    if (rows.some((entry) => stocktakeKey(entry) === stocktakeKey(row))) { message.warning('Dòng này đã có trong danh sách đếm.'); return; }
    setExtra((previous) => [...previous, row]);
    setPage(Math.ceil((rows.length + 1) / pageSize));
    setItem(null); setLotId(null); setAck(false);
  }

  function submit() {
    const values = rows.flatMap((row) => {
      const qty = counts[stocktakeKey(row)];
      return qty == null ? [] : [{ binId: row.binId, itemId: row.itemId, lotId: row.lotId ?? null, qty }];
    });
    onSubmit({ ...data.next, note, values }, file);
  }

  function countInput(row) {
    const key = stocktakeKey(row);
    const lotLabel = row.lotNo ? `, lô ${row.lotNo}` : '';
    return <InputNumber placeholder="Nhập số lượng thực đếm" min={0} max={1e9} precision={3} inputMode="decimal" controls={!compact} size={compact ? 'large' : 'middle'}
      aria-label={`Số đếm ô ${row.binCode}, mã ${row.itemCode}${lotLabel}`}
      value={counts[key]} onChange={(value) => {
        setCounts((previous) => ({ ...previous, [key]: value }));
        setAck(false);
      }} />;
  }

  return <Space direction="vertical" size="middle" style={{ width: '100%' }}>
    <Alert type="info" showIcon message="Ô trống là chưa đếm. Nhập 0 khi đã kiểm đếm và không có hàng." />
    <Space wrap>
      <Select aria-label="Ô tìm thấy hàng" value={binId} style={{ minWidth: 150 }} placeholder="Ô tìm thấy hàng" showSearch optionFilterProp="label"
        options={bins.map((bin) => ({ value: bin.id, label: `${bin.zoneCode} / ${bin.code}` }))} onChange={setBinId} />
      <CatalogItemSelect status="active" aria-label="Mặt hàng phát hiện" value={item?.id} placeholder="Mặt hàng phát hiện" style={{ minWidth: 205 }}
        onChange={(_, option) => { setItem(option.item); setLotId(null); }} />
      {item?.lotTracked && <Select aria-label="Lô phát hiện" value={lotId} placeholder="Chọn lô" style={{ minWidth: 155 }}
        options={(lots.data ?? []).map((row) => ({ value: row.id, label: row.lotNo }))} onChange={setLotId} />}
      <Button onClick={addFound} disabled={!binId || !item || (item.lotTracked && !lotId)}>Thêm hàng phát hiện</Button>
    </Space>
    {compact && rows.length > 0
      ? <Space direction="vertical" size="small" style={{ width: '100%' }}>
        {rows.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((row) => (
          <Card key={stocktakeKey(row)} size="small">
            <Space direction="vertical" size={4} style={{ width: '100%' }}>
              <Typography.Text strong>{row.itemCode} – {row.itemName}</Typography.Text>
              <Typography.Text>{locationText(row)}</Typography.Text>
              {row.lotNo && <Typography.Text strong>Lô {lotText(row)}</Typography.Text>}
              <Space wrap><Typography.Text>Số đếm ({row.baseUnitCode})</Typography.Text>{countInput(row)}</Space>
            </Space>
          </Card>
        ))}
        {rows.length > pageSize && <Pagination {...pagination} total={rows.length} size="small" />}
      </Space>
      : <Table rowKey={stocktakeKey} size="small" dataSource={rows} scroll={{ x: 690 }} pagination={pagination} columns={[
        ...locationColumns, { title: 'Số đếm thực tế', width: 125, render: (_, row) => countInput(row) },
      ]} />}
    <Input.TextArea aria-label="Ghi chú lượt đếm" placeholder="Ghi chú lượt đếm" maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />
    {countStep && <label style={{ display: 'grid', gap: 4 }}>Phiếu đã ký (PDF, JPG hoặc PNG, tối đa 5 MB)
      <input title="Chọn tệp" type="file" accept="application/pdf,image/jpeg,image/png" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
    </label>}
    <Checkbox title="Chọn xác nhận gửi dòng đã đếm, còn dòng trống" checked={ack} onChange={(event) => setAck(event.target.checked)}>
      Xác nhận gửi {foundCount} dòng đã đếm, còn {rows.length - foundCount} dòng trống
    </Checkbox>
    <Button type="primary" onClick={submit} loading={busy} disabled={!ack || (countStep && !file)}>Lưu kết quả lượt này</Button>
  </Space>;
}

function SearchForm({ action, row, busy, submit, onClose }) {
  const title = { assign: 'Giao tìm hàng', report: 'Ghi kết quả tìm hàng', confirm: 'Xác nhận số cuối' }[action];
  return <Modal open title={title} footer={null} onCancel={onClose}>
    <Typography.Paragraph>{row.binCode} · {row.itemCode} {row.lotNo ? `· ${row.lotNo}` : ''}</Typography.Paragraph>
    {row.search?.instructions && <Typography.Paragraph>{row.search.instructions}</Typography.Paragraph>}
    <Form layout="vertical" initialValues={action === 'confirm' ? { qty: row.search.qty } : undefined} onFinish={submit}>
      {action === 'assign' && <>
        <Form.Item name="username" label="Tên đăng nhập người tìm" rules={required}><Input placeholder="Nhập tên đăng nhập người tìm" maxLength={80} /></Form.Item>
        <Form.Item name="instructions" label="Nội dung giao việc" rules={required}><Input.TextArea placeholder="Nhập nội dung giao việc" maxLength={500} /></Form.Item>
      </>}
      {action === 'report' && <>
        <Form.Item name="searchedArea" label="Khu vực đã tìm" rules={required}><Input placeholder="Nhập khu vực đã tìm" maxLength={300} /></Form.Item>
        <Form.Item name="result" label="Kết quả tìm hàng" rules={required}><Input.TextArea placeholder="Nhập kết quả tìm hàng" maxLength={500} /></Form.Item>
        <Form.Item name="evidence" label="Tham chiếu bằng chứng"><Input placeholder="Nhập tham chiếu bằng chứng" maxLength={500} /></Form.Item>
      </>}
      {action !== 'assign' && <Form.Item name="qty" label="Số lượng thực tế" rules={required}><InputNumber placeholder="Nhập số lượng thực tế" min={0} max={1e9} precision={3} /></Form.Item>}
      {action === 'confirm' && <Form.Item name="reason" label="Lý do xác nhận" rules={required}><Input.TextArea placeholder="Nhập lý do xác nhận" maxLength={500} /></Form.Item>}
      <Button type="primary" htmlType="submit" loading={busy}>Lưu</Button>
    </Form>
  </Modal>;
}

export default function StocktakeRoundsPanel({ stocktake, bins }) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [exceptions, setExceptions] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [job, setJob] = useState(null);
  const query = useQuery({ queryKey: ['stocktake-rounds', stocktake.id], queryFn: () => stocktakeApi.rounds(stocktake.id) });
  const data = query.data;
  const save = useMutation({
    mutationFn: (action) => action(),
    onSuccess: () => {
      setAssignOpen(false); setJob(null); void query.refetch();
      void qc.invalidateQueries({ queryKey: ['stocktake-minutes', stocktake.id] });
      message.success('Đã lưu hồ sơ kiểm kê.');
    },
    onError: (error) => message.error(error.message),
  });
  const download = (fn) => fn().catch((error) => message.error(error.message));
  const scopedBins = bins.filter((bin) => (stocktake.scopeType !== 'zone' || bin.zoneId === stocktake.scopeId)
    && (stocktake.scopeType !== 'bin' || bin.id === stocktake.scopeId));
  if (query.error) return <Alert type="error" showIcon message={query.error.message} />;
  if (!data) return null;
  const showValue = data.comparison.some((line) => Object.hasOwn(line, 'unitCost'));
  const showComparison = !data.next && data.assignments.length > 0;

  return <Space direction="vertical" size="middle" style={{ width: '100%' }}>
    <Space wrap>
      <Typography.Title level={5} style={{ margin: 0 }}>Kiểm kê hai vòng</Typography.Title>
      <Tag color="blue">{data.next ? roundsText(data.next) : 'Đã hoàn tất hai vòng'}</Tag>
      <Button onClick={() => query.refetch()}>Tải lại kết quả</Button>
      {data.next && data.canAssign && <Button onClick={() => setAssignOpen(true)}>Phân công vòng đếm</Button>}
      {data.next && data.counting && data.assignment && (data.canAssign || data.canSubmit)
        && <Button onClick={() => download(() => stocktakeApi.printRound(stocktake.id))}>In phiếu đếm mù (PDF)</Button>}
    </Space>
    {data.assignment && <Typography.Text>{data.assignment.teamNames} · Kho làm việc {data.assignment.workplace}</Typography.Text>}
    {!!data.assignments.length && <Descriptions size="small" column={1} items={data.assignments.map((row) => ({ key: row.round,
      label: `Vòng ${row.round}`, children: `${row.counterName} · ${row.teamNames} · ${row.workplace}` }))} />}
    {data.records.some((row) => row.userName) && <Space wrap>{data.records.map((row) => <span key={row.id}>
      <Tag>{roundsText(row)} · {row.userName}</Tag>
      {row.hasFile && <Button type="link" size="small" onClick={() => download(() => stocktakeApi.downloadSignedRound(stocktake.id, row.id))}>Phiếu đã ký</Button>}
    </span>)}</Space>}
    {data.canSubmit && <RoundRecord key={`${data.next.round}:${data.next.kind}`} data={data} bins={scopedBins} busy={save.isPending}
      onSubmit={(record, file) => save.mutate(() => stocktakeApi.recordRound(stocktake.id, record, file))} />}
    {showComparison && <>
      <Space wrap>
        {['pdf', 'xlsx'].map((format) => <Button key={format} onClick={() => download(() => stocktakeApi.exportRoundComparison(stocktake.id, format))}>
          Xuất đối chiếu {format === 'pdf' ? 'PDF' : 'Excel'}</Button>)}
        <Checkbox title="Chọn chỉ xem dòng cần xác minh" checked={exceptions} onChange={(event) => setExceptions(event.target.checked)}>Chỉ xem dòng cần xác minh</Checkbox>
      </Space>
      <Table size="small" rowKey="id" dataSource={data.comparison.filter((line) => !exceptions || line.hasException)} scroll={{ x: 1150 }} columns={[
        ...locationColumns, { title: 'Sổ sách', dataIndex: 'bookQty', render: qtyText },
        ...['Đếm 1', 'Xác minh 1', 'Đếm 2', 'Xác minh 2'].map((title, index) => ({ title, key: title, render: (_, row) => qtyText(row.amounts[index]) })),
        { title: 'Số cuối', dataIndex: 'finalQty', render: qtyText }, { title: 'Chênh lệch', dataIndex: 'delta', render: signedText },
        ...(showValue ? [{ title: 'Đơn giá', dataIndex: 'unitCost', render: qtyText }, { title: 'Giá trị lệch', dataIndex: 'deltaValue', render: signedText }] : []),
        { title: 'Tìm hàng', width: 225, render: (_, row) => <Space wrap>
          {row.search && <span>{row.search.assigneeName} {row.search.confirmedAt ? '· Đã xác nhận' : row.search.result ? `· ${row.search.result}` : '· Đang tìm'}</span>}
          {data.canManageSearch && row.hasException && !row.search?.reportedAt && <Button size="small" onClick={() => setJob({ action: 'assign', row })}>{row.search ? 'Phân công lại' : 'Giao tìm hàng'}</Button>}
          {data.canManageSearch && row.search?.reportedAt && !row.search.confirmedAt && <Button size="small" onClick={() => setJob({ action: 'confirm', row })}>Xác nhận số cuối</Button>}
        </Space> },
      ]} />
      {data.canViewMinutes && <StocktakeMinutes stocktakeId={stocktake.id} comparison={data.comparison} />}
    </>}
    {!!data.searchJobs.length && <Table size="small" rowKey="id" dataSource={data.searchJobs} pagination={false} columns={[
      ...locationColumns, { title: 'Việc cần làm', render: (_, row) => row.search.instructions },
      { title: 'Kết quả', render: (_, row) => row.search.reportedAt ? 'Đã gửi' : <Button size="small" onClick={() => setJob({ action: 'report', row })}>Ghi kết quả</Button> },
    ]} />}
    {assignOpen && <Modal title="Phân công vòng đếm" open footer={null} onCancel={() => setAssignOpen(false)}>
      <Form layout="vertical" initialValues={{ round: data.next?.round }} onFinish={(values) => save.mutate(() => stocktakeApi.assignRound(stocktake.id, values))}>
        <Form.Item label="Vòng" name="round" rules={required}><Select placeholder="Chọn vòng" options={[1, 2].map((round) => ({ value: round, label: `Vòng ${round}`, disabled: data.records.some((row) => row.round === round) }))} /></Form.Item>
        <Form.Item label="Tên đăng nhập người nhập số đếm" name="username" rules={required}><Input placeholder="Nhập tên đăng nhập người nhập số đếm" maxLength={80} /></Form.Item>
        <Form.Item label="Họ tên nhóm kiểm đếm" name="teamNames" rules={required}><Input.TextArea placeholder="Nhập họ tên nhóm kiểm đếm" maxLength={400} /></Form.Item>
        <Form.Item label="Kho làm việc" name="workplace" rules={required}><Input placeholder="Nhập kho làm việc" maxLength={160} /></Form.Item>
        <Button type="primary" htmlType="submit" loading={save.isPending}>Lưu phân công</Button>
      </Form>
    </Modal>}
    {job && <SearchForm {...job} busy={save.isPending} onClose={() => setJob(null)}
      submit={(values) => save.mutate(() => stocktakeApi.updateRoundSearch(stocktake.id, job.row.id, job.action, values))} />}
  </Space>;
}
