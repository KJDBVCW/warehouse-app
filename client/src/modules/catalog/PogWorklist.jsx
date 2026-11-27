import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Descriptions, Drawer, Input, Select, Space, Table, Tag, Typography } from 'antd';
import { catalogApi } from '../../api/catalog.js';
import { layoutApi } from '../../api/layout.js';
import { useCan } from '../../auth/usePermission.js';
import { fmtQty } from '../../components/catalog.jsx';
import InventoryDocModal from '../warehouse/InventoryDocModal.jsx';

const KINDS = {
  wrong: { label: 'Sai ô POG', color: 'volcano' },
  replenish: { label: 'Cần bổ sung', color: 'gold' },
  waiting: { label: 'Hàng chờ xếp', color: 'blue' },
};
const keyOf = (row) => `${row.kind}:${row.warehouseId}:${row.binId}:${row.itemId}`;
const milli = (qty) => Math.round(qty * 1000);

function draftLines(row, target) {
  if (!target || target.disabled || !target.hasPog || !target.storageEligible) return [];
  const recommended = milli(row.neededQty ?? 0);
  let remaining = target.freePacks == null ? recommended : Math.min(recommended, target.freePacks * milli(row.packQty ?? 0));
  const lines = [];
  for (const source of row.suggestedSources) {
    const qty = Math.min(remaining, milli(source.suggestedQty));
    if (qty <= 0) break;
    lines.push({ itemId: row.itemId, unitId: row.baseUnitId, binId: source.binId, destBinId: row.binId,
      lotId: source.lotId ?? null, qty: qty / 1000 });
    remaining -= qty;
  }
  return lines;
}

function WorkDetail({ row, onClose, onDraft }) {
  const navigate = useNavigate();
  const { can } = useCan();
  const targetWarehouseId = row.kind === 'waiting' ? row.targetWarehouse?.id : row.warehouseId;
  const targets = useQuery({
    queryKey: ['pog-worklist-targets', targetWarehouseId, row.itemId], enabled: !!targetWarehouseId,
    queryFn: () => catalogApi.binsForItem({ warehouseId: targetWarehouseId, itemId: row.itemId, mode: 'inbound' }),
  });
  const openBin = (warehouseId, binId) => navigate(`/catalog/layout?warehouseId=${warehouseId}&binId=${binId}`);
  const assigned = (targets.data?.bins ?? []).filter((bin) => bin.hasPog);
  const dests = row.kind === 'replenish' ? assigned.filter((bin) => bin.id === row.binId) : assigned;
  const lines = row.kind === 'replenish' ? draftLines(row, dests[0]) : [];
  const proposedQty = lines.reduce((total, line) => total + milli(line.qty), 0) / 1000;

  return <Drawer title={`${KINDS[row.kind].label} · ${row.itemCode}`} width={720} open onClose={onClose}>
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Descriptions size="small" column={1} items={[
        { key: 'item', label: 'Mặt hàng', children: `${row.itemCode} – ${row.itemName}` },
        { key: 'position', label: row.kind === 'replenish' ? 'Ô cần bổ sung' : 'Vị trí thực tế', children: `${row.warehouseCode} / ${row.binCode}` },
        row.kind === 'replenish'
          ? { key: 'stock', label: 'Đang có / tối thiểu / tối đa', children: `${row.currentPacks} / ${row.minPacks} / ${row.maxPacks ?? '—'} kiện` }
          : { key: 'stock', label: 'Số lượng ở ô', children: `${fmtQty(row.qty)} ${row.unitCode}` },
        ...(row.kind === 'waiting' ? [{ key: 'destination', label: 'Kho đích mặc định', children: row.targetWarehouse?.code ?? 'Chưa có kho đích trong phạm vi được xem' }] : []),
      ]} />
      <Space wrap>
        <Button onClick={() => openBin(row.warehouseId, row.binId)}>Mở vị trí trên sơ đồ</Button>
        {can('REPORT', 'view') && <Button onClick={() => navigate(`/reports?tab=by-location&warehouseIds=${row.warehouseId}&binId=${row.binId}&itemId=${row.itemId}`)}>
          Xem tồn tại ô</Button>}
      </Space>
      {targets.error && <Alert type="error" showIcon message={targets.error.message} />}
      {targetWarehouseId && <>
        <Typography.Text strong>{row.kind === 'replenish' ? 'Sức chứa của ô đích' : 'Vị trí quy định theo POG'}</Typography.Text>
        <Table size="small" rowKey="id" loading={targets.isLoading} dataSource={dests} pagination={{ pageSize: 5 }}
          locale={{ emptyText: 'Chưa có ô POG đang hoạt động phù hợp trong kho đích' }} columns={[
            { title: 'Ô', render: (_, bin) => `${bin.zoneCode} / ${bin.code}` },
            { title: 'Ưu tiên', dataIndex: 'priority' },
            { title: 'Tồn của mã này', render: (_, bin) => `${fmtQty(bin.stockQty)} ${bin.baseUnitCode}` },
            { title: 'Còn chứa', render: (_, bin) => bin.freePacks == null ? 'Chưa xác định' : `${bin.freePacks} / ${bin.maxPacks} kiện` },
            { title: 'Bảo quản', render: (_, bin) => bin.storageEligible ? 'Phù hợp' : <Tag color="orange">Cần kiểm tra</Tag> },
            { title: '', render: (_, bin) => <Button type="link" onClick={() => openBin(targetWarehouseId, bin.id)}>Xem ô</Button> },
          ]} />
      </>}
      {row.kind === 'replenish' && <>
        <Typography.Text strong>Nguồn bổ sung theo thứ tự gợi ý</Typography.Text>
        <Table rowKey={(source) => `${source.binId}:${source.lotId ?? 0}`} size="small" dataSource={row.suggestedSources} pagination={{ pageSize: 5 }}
          locale={{ emptyText: 'Chưa có ô nguồn đủ điều kiện' }} columns={[
            { title: 'Ô nguồn', render: (_, source) => `${source.zoneCode} / ${source.binCode}` },
            { title: 'Lô', dataIndex: 'lotNo', render: (v) => v ?? '—' },
            { title: 'Còn tại nguồn', render: (_, source) => `${fmtQty(source.qty)} ${row.unitCode}` },
            { title: 'Đề xuất lấy', render: (_, source) => `${fmtQty(source.suggestedQty)} ${row.unitCode}` },
          ]} />
        {row.suggestedShortageQty > 0 && <Alert type="warning" showIcon message={`Còn thiếu nguồn ${fmtQty(row.suggestedShortageQty)} ${row.unitCode}.`} />}
        {can('INV_TRANSFER', 'create') && <Space wrap>
          <Button type="primary" disabled={!lines.length || targets.isFetching} onClick={() => onDraft({
            warehouseId: row.warehouseId, reason: 'relocate', note: `Bổ sung ${row.itemCode} vào ô ${row.binCode} theo POG`, lines,
          })}>Mở nháp chuyển vị trí</Button>
          {proposedQty > 0 && <Typography.Text>Đề xuất trên nháp {fmtQty(proposedQty)} {row.unitCode} theo sức chứa còn lại.</Typography.Text>}
        </Space>}
      </>}
    </Space>
  </Drawer>;
}

export default function PogWorklist({ warehouseId }) {
  const qc = useQueryClient();
  const [keyword, setKeyword] = useState('');
  const [kind, setKind] = useState(undefined);
  const [selection, setSelection] = useState(null);
  const [draft, setDraft] = useState(null);
  const work = useQuery({ queryKey: ['pog-worklist', warehouseId], queryFn: () => layoutApi.pogWorklist({ warehouseId }) });
  const rows = work.data?.rows ?? [];
  const counts = rows.reduce((totals, row) => ({ ...totals, [row.kind]: (totals[row.kind] ?? 0) + 1 }), {});
  const q = keyword.trim().toLocaleLowerCase('vi');
  const visible = rows.filter((row) => (!kind || row.kind === kind) && (!q || [row.warehouseCode, row.zoneCode, row.binCode, row.itemCode, row.itemName]
    .some((value) => value?.toLocaleLowerCase('vi').includes(q))));
  const current = rows.find((row) => keyOf(row) === selection);

  return <Space direction="vertical" size="middle" style={{ width: '100%' }}>
    <Space wrap>
      <Select allowClear aria-label="Loại việc POG" placeholder="Tất cả loại việc" value={kind} onChange={setKind} style={{ width: 205 }}
        options={Object.entries(KINDS).map(([value, entry]) => ({ value, label: `${entry.label} (${counts[value] ?? 0})` }))} />
      <Input allowClear aria-label="Tìm việc POG" placeholder="Tìm mã hàng, kho, khu hoặc ô" value={keyword} onChange={(event) => setKeyword(event.target.value)} />
    </Space>
    {work.error && <Alert type="error" showIcon message={work.error.message} />}
    <Table size="small" rowKey={keyOf} loading={work.isFetching} dataSource={visible} scroll={{ x: 850 }}
      pagination={{ pageSize: 15, showTotal: (total) => `${total} việc` }} locale={{ emptyText: 'Không có việc POG theo bộ lọc' }} columns={[
        { title: 'Việc', width: 140, render: (_, row) => <Tag color={KINDS[row.kind].color}>{KINDS[row.kind].label}</Tag> },
        { title: 'Vị trí', width: 165, render: (_, row) => [row.warehouseCode, row.zoneCode, row.binCode].filter(Boolean).join(' / ') },
        { title: 'Mặt hàng', width: 215, render: (_, row) => `${row.itemCode} – ${row.itemName}` },
        { title: 'Thông tin xử lý', render: (_, row) => row.kind === 'replenish'
          ? `Có ${row.currentPacks}/${row.minPacks} kiện tối thiểu · Cần thêm ${row.neededPacks} kiện`
          : `${fmtQty(row.qty)} ${row.unitCode}${row.kind === 'waiting' ? ` · Chờ ${row.daysWaiting} ngày` : ''}` },
        { title: '', width: 95, render: (_, row) => <Button type="link" aria-label={`Xem việc ${row.itemCode} ${row.binCode}`}
          onClick={() => setSelection(keyOf(row))}>Xem việc</Button> },
      ]} />
    {current && <WorkDetail key={selection} row={current} onClose={() => setSelection(null)} onDraft={setDraft} />}
    {draft && <InventoryDocModal open docType="CK" initialValues={draft} onClose={() => setDraft(null)} onChanged={() => {
      for (const key of ['pog-worklist', 'pog-compliance', 'replenishment-tasks']) void qc.invalidateQueries({ queryKey: [key] });
    }} />}
  </Space>;
}
