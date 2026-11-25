import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Card, DatePicker, Input, Modal, Radio, Select, Space, Table, Tabs, Tag, Typography } from 'antd';
import { EyeOutlined, PlusOutlined, ReloadOutlined, ToolOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { catalogApi } from '../../api/catalog.js';
import { DOC_CONFIG, DOC_STATUS, TRANSFER_STATUS, fmtMoney, inventoryApi } from '../../api/inventory.js';
import { fmtQty } from '../../components/catalog.jsx';
import { useCan } from '../../auth/usePermission.js';
import InventoryDocModal, { DocStatusTag, TransferStatusTag } from './InventoryDocModal.jsx';

/** MH18 – Chuyển kho (Phiếu chuyển kho, Hàng đang vận chuyển, Biên bản chênh lệch). */
export default function TransfersTab() {
  const { message } = App.useApp();
  const { can } = useCan();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const [q, setQ] = useState('');
  const [warehouseId, setWarehouseId] = useState();
  const [status, setStatus] = useState();
  const [transferStatus, setTransferStatus] = useState();
  const [range, setRange] = useState(null);
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [openId, setOpenId] = useState(null);
  const [openDocType, setOpenDocType] = useState('CK');

  const [resolveModal, setResolveModal] = useState({ open: false, disc: null, resolutionType: 'transfer_loss', note: '' });
  const [resolving, setResolving] = useState(false);

  useEffect(() => {
    const openParam = Number(searchParams.get('open'));
    if (openParam > 0) {
      setOpenDocType('CK');
      setOpenId(openParam);
      setModalOpen(true);
      searchParams.delete('open');
      setSearchParams(searchParams, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const warehousesQ = useQuery({
    queryKey: ['warehouses-mine'],
    queryFn: () => catalogApi.warehouses({ mine: true }),
  });

  const params = {
    type: 'CK',
    q: q || undefined,
    warehouseId,
    status,
    transferStatus,
    from: range?.[0]?.format('YYYY-MM-DD'),
    to: range?.[1]?.format('YYYY-MM-DD'),
    page,
    pageSize: 20,
  };

  const listQ = useQuery({
    queryKey: ['inv-docs', params],
    queryFn: () => inventoryApi.list(params),
  });
  const inTransitQ = useQuery({
    queryKey: ['in-transit'],
    queryFn: () => inventoryApi.inTransit({}),
  });
  const discQ = useQuery({
    queryKey: ['transfer-discrepancies'],
    queryFn: () => inventoryApi.discrepancies({}),
  });

  const openDoc = (id, docType = 'CK') => {
    setOpenDocType(docType);
    setOpenId(id);
    setModalOpen(true);
  };

  const onConfirmResolve = async () => {
    if (!resolveModal.note.trim()) {
      message.error('Bắt buộc nhập lý do xử lý chênh lệch.');
      return;
    }
    setResolving(true);
    try {
      const res = await inventoryApi.resolveDiscrepancy(resolveModal.disc.id, {
        resolutionType: resolveModal.resolutionType,
        note: resolveModal.note.trim(),
      });
      if (res.generatedDocument) {
        message.success(`Đã tạo phiếu xử lý ${res.generatedDocument.docNo} (biên bản chuyển sang Đang xử lý cho đến khi phiếu được duyệt ghi sổ).`);
      } else {
        message.success(`Đã đóng biên bản ${resolveModal.disc.docNo} (trả lại hàng thừa ngoài sổ).`);
      }
      setResolveModal({ open: false, disc: null, resolutionType: 'transfer_loss', note: '' });
      qc.invalidateQueries({ queryKey: ['transfer-discrepancies'] });
      qc.invalidateQueries({ queryKey: ['in-transit'] });
      qc.invalidateQueries({ queryKey: ['inv-docs'] });
      if (res.generatedDocument) {
        openDoc(res.generatedDocument.id, res.generatedDocument.docType);
      }
    } catch (err) {
      message.error(err.message);
    } finally {
      setResolving(false);
    }
  };

  const pendingDiscCount = (discQ.data ?? []).filter((d) => d.status === 'pending').length;
  const inTransitCount = inTransitQ.data?.items?.length ?? 0;

  return (
    <Card
      title="Chuyển kho"
      extra={
        can('INV_TRANSFER', 'create') && (
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              setOpenDocType('CK');
              setOpenId(null);
              setModalOpen(true);
            }}
          >
            Lập phiếu chuyển kho
          </Button>
        )
      }
    >
      <Tabs
        items={[
          {
            key: 'docs',
            label: 'Phiếu chuyển kho',
            children: (
              <>
                <Space wrap style={{ marginBottom: 14 }}>
                  <Input.Search
                    allowClear
                    placeholder="Tìm số phiếu, diễn giải"
                    style={{ width: 220 }}
                    onSearch={(v) => {
                      setQ(v);
                      setPage(1);
                    }}
                  />
                  <Select
                    allowClear
                    placeholder="Tất cả kho"
                    style={{ width: 190 }}
                    value={warehouseId}
                    onChange={(v) => {
                      setWarehouseId(v);
                      setPage(1);
                    }}
                    options={(warehousesQ.data ?? []).map((w) => ({ value: w.id, label: `${w.code} – ${w.name}` }))}
                  />
                  <Select
                    allowClear
                    placeholder="Trạng thái duyệt"
                    style={{ width: 155 }}
                    value={status}
                    onChange={(v) => {
                      setStatus(v);
                      setPage(1);
                    }}
                    options={['draft', 'pending_l1', 'pending_l2', 'posted', 'cancelled'].map((value) => ({
                      value,
                      label: DOC_STATUS[value].label,
                    }))}
                  />
                  <Select
                    allowClear
                    placeholder="Trạng thái vận chuyển"
                    style={{ width: 170 }}
                    value={transferStatus}
                    onChange={(v) => {
                      setTransferStatus(v);
                      setPage(1);
                    }}
                    options={Object.entries(TRANSFER_STATUS).map(([value, v]) => ({ value, label: v.label }))}
                  />
                  <DatePicker.RangePicker format="DD/MM/YYYY" value={range} onChange={(r) => { setRange(r); setPage(1); }} />
                </Space>
                <Table
                  rowKey="id"
                  size="small"
                  loading={listQ.isLoading}
                  dataSource={listQ.data?.data ?? []}
                  pagination={{ current: page, pageSize: 20, total: listQ.data?.total ?? 0, onChange: setPage }}
                  columns={[
                    {
                      title: 'Số phiếu',
                      dataIndex: 'docNo',
                      width: 140,
                      render: (v, r) => (
                        <Button type="link" style={{ padding: 0 }} onClick={() => openDoc(r.id, 'CK')}>
                          {v}
                        </Button>
                      ),
                    },
                    { title: 'Ngày HT', dataIndex: 'postingDate', width: 100, render: (v) => dayjs(v).format('DD/MM/YYYY') },
                    { title: 'Loại', dataIndex: 'reason', width: 165, render: (v) => DOC_CONFIG.CK.reasons[v] ?? v },
                    {
                      title: 'Kho đi → Kho đến',
                      render: (_, r) =>
                        r.destWarehouseCode ? `${r.warehouseCode} → ${r.destWarehouseCode}` : `${r.warehouseCode} (nội bộ)`,
                    },
                    { title: 'Duyệt', dataIndex: 'status', width: 130, render: (s) => <DocStatusTag status={s} /> },
                    {
                      title: 'Vận chuyển',
                      dataIndex: 'transferStatus',
                      width: 135,
                      render: (s) => <TransferStatusTag status={s} />,
                    },
                    { title: 'Tổng tiền', dataIndex: 'totalAmount', width: 120, align: 'right', render: fmtMoney },
                    { title: 'Người lập', dataIndex: 'createdByName', width: 135 },
                    {
                      title: '',
                      width: 70,
                      render: (_, r) => (
                        <Button size="small" icon={<EyeOutlined />} onClick={() => openDoc(r.id, 'CK')}>
                          Mở
                        </Button>
                      ),
                    },
                  ]}
                />
              </>
            ),
          },
          {
            key: 'in-transit',
            label: `Hàng đang vận chuyển (${inTransitCount})`,
            children: (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12 }}>
                  <Space size="large">
                    <span>
                      Tổng SL đang vận chuyển: <b>{fmtQty(inTransitQ.data?.totalQty ?? 0)}</b>
                    </span>
                    <span>
                      Giá trị tạm: <b>{fmtMoney(inTransitQ.data?.totalValue ?? 0)} đ</b>
                    </span>
                  </Space>
                  <Button size="small" icon={<ReloadOutlined />} onClick={() => inTransitQ.refetch()}>
                    Làm mới
                  </Button>
                </div>
                <Table
                  rowKey="lineId"
                  size="small"
                  loading={inTransitQ.isLoading}
                  dataSource={inTransitQ.data?.items ?? []}
                  pagination={{ pageSize: 20 }}
                  columns={[
                    {
                      title: 'Phiếu CK',
                      dataIndex: 'docNo',
                      width: 140,
                      render: (v, r) => (
                        <Button type="link" style={{ padding: 0 }} onClick={() => openDoc(r.documentId, 'CK')}>
                          {v}
                        </Button>
                      ),
                    },
                    { title: 'Ngày xuất', dataIndex: 'postingDate', width: 100, render: (v) => dayjs(v).format('DD/MM/YYYY') },
                    { title: 'Kho đi → Kho đến', render: (_, r) => `${r.fromWarehouseCode} → ${r.toWarehouseCode}` },
                    { title: 'Mặt hàng', render: (_, r) => `${r.itemCode} – ${r.itemName}` },
                    { title: 'Lô', dataIndex: 'lotNo', width: 110, render: (v) => v ?? '—' },
                    { title: 'Xuất đi', dataIndex: 'shippedQty', width: 90, align: 'right', render: fmtQty },
                    { title: 'Đã nhận', dataIndex: 'receivedQty', width: 90, align: 'right', render: fmtQty },
                    {
                      title: 'Đang vận chuyển',
                      dataIndex: 'inTransitQty',
                      width: 125,
                      align: 'right',
                      render: (v, r) => (
                        <Tag color="orange">
                          {fmtQty(v)} {r.baseUnitCode}
                        </Tag>
                      ),
                    },
                    { title: 'Giá trị', dataIndex: 'value', width: 120, align: 'right', render: fmtMoney },
                  ]}
                />
              </>
            ),
          },
          {
            key: 'discrepancies',
            label: `Biên bản chênh lệch (${pendingDiscCount} chờ xử lý)`,
            children: (
              <Table
                rowKey="id"
                size="small"
                loading={discQ.isLoading}
                dataSource={discQ.data ?? []}
                pagination={{ pageSize: 20 }}
                columns={[
                  { title: 'Số biên bản', dataIndex: 'docNo', width: 180 },
                  {
                    title: 'Phiếu CK gốc',
                    dataIndex: 'transferDocNo',
                    width: 135,
                    render: (v, r) => (
                      <Button type="link" style={{ padding: 0 }} onClick={() => openDoc(r.documentId, 'CK')}>
                        {v}
                      </Button>
                    ),
                  },
                  { title: 'Kho đi → Kho đến', render: (_, r) => `${r.fromWarehouseCode} → ${r.toWarehouseCode}` },
                  { title: 'Mặt hàng', render: (_, r) => `${r.itemCode} – ${r.itemName}` },
                  { title: 'Lô', dataIndex: 'lotNo', width: 100, render: (v) => v ?? '—' },
                  { title: 'Xuất', dataIndex: 'shippedBaseQty', width: 80, align: 'right', render: fmtQty },
                  { title: 'Nhận', dataIndex: 'receivedBaseQty', width: 80, align: 'right', render: fmtQty },
                  {
                    title: 'Chênh lệch',
                    dataIndex: 'diffBaseQty',
                    width: 100,
                    align: 'right',
                    render: (v) => <Tag color={v < 0 ? 'red' : 'blue'}>{v > 0 ? `+${fmtQty(v)}` : fmtQty(v)}</Tag>,
                  },
                  {
                    title: 'Trạng thái',
                    dataIndex: 'status',
                    width: 120,
                    render: (s) => (
                      <Tag color={s === 'resolved' ? 'green' : s === 'in_progress' ? 'processing' : 'gold'}>
                        {s === 'resolved' ? 'Đã xử lý' : s === 'in_progress' ? 'Đang xử lý' : 'Chờ xử lý'}
                      </Tag>
                    ),
                  },
                  {
                    title: 'Phiếu xử lý',
                    width: 175,
                    render: (_, r) =>
                      r.resolutionDocId ? (
                        <Button type="link" style={{ padding: 0 }} onClick={() => openDoc(r.resolutionDocId, r.resolutionDocType)}>
                          {r.resolutionDocNo} ({DOC_STATUS[r.resolutionDocStatus]?.label ?? r.resolutionDocStatus})
                        </Button>
                      ) : r.status === 'resolved' ? (
                        <Tag color="green">Trả hàng thừa ngoài sổ</Tag>
                      ) : (
                        <Button
                          size="small"
                          type="primary"
                          icon={<ToolOutlined />}
                          onClick={() =>
                            setResolveModal({
                              open: true,
                              disc: r,
                              resolutionType: r.diffBaseQty < 0 ? 'transfer_loss' : 'supplement_transfer',
                              note: '',
                            })
                          }
                        >
                          Xử lý
                        </Button>
                      ),
                  },
                ]}
              />
            ),
          },
        ]}
      />

      <InventoryDocModal
        docType={openDocType}
        docId={openId}
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onChanged={() => {
          listQ.refetch();
          inTransitQ.refetch();
          discQ.refetch();
        }}
      />

      <Modal
        open={resolveModal.open}
        title={`Xử lý biên bản chênh lệch ${resolveModal.disc?.docNo ?? ''}`}
        okText="Tạo phiếu xử lý"
        okButtonProps={{ loading: resolving }}
        cancelText="Đóng"
        onCancel={() => setResolveModal({ open: false, disc: null, resolutionType: 'transfer_loss', note: '' })}
        onOk={onConfirmResolve}
      >
        {resolveModal.disc && (
          <Space direction="vertical" style={{ width: '100%' }} size={12}>
            <Typography.Text>
              Mặt hàng: <b>{resolveModal.disc.itemCode} – {resolveModal.disc.itemName}</b> · Chênh lệch:{' '}
              <b>{fmtQty(resolveModal.disc.diffBaseQty)} {resolveModal.disc.baseUnitCode}</b>
            </Typography.Text>
            <div>
              <Typography.Text strong>Phương án xử lý:</Typography.Text>
              <div style={{ marginTop: 6 }}>
                <Radio.Group
                  value={resolveModal.resolutionType}
                  onChange={(e) => setResolveModal((p) => ({ ...p, resolutionType: e.target.value }))}
                >
                  <Space direction="vertical">
                    {resolveModal.disc.diffBaseQty < 0 ? (
                      <>
                        <Radio value="transfer_loss">Xuất hao hụt chuyển kho (sinh phiếu XK tại kho đi {resolveModal.disc.fromWarehouseCode})</Radio>
                        <Radio value="return_transfer">Trả về kho đi (sinh phiếu CK ngược trả hàng đang vận chuyển về {resolveModal.disc.fromWarehouseCode})</Radio>
                      </>
                    ) : (
                      <>
                        <Radio value="supplement_transfer">
                          Xác nhận kho đi xuất thiếu sổ (sinh phiếu CK bổ sung từ {resolveModal.disc.fromWarehouseCode} → {resolveModal.disc.toWarehouseCode})
                        </Radio>
                        <Radio value="return_surplus_physical">
                          Trả lại hàng thừa cho kho đi ngoài sổ (hàng chưa từng vào sổ kho đến, đóng biên bản kèm lý do)
                        </Radio>
                      </>
                    )}
                  </Space>
                </Radio.Group>
              </div>
            </div>
            <div>
              <Typography.Text strong>Lý do / Ghi chú xử lý *:</Typography.Text>
              <Input.TextArea
                rows={3}
                style={{ marginTop: 4 }}
                value={resolveModal.note}
                onChange={(e) => setResolveModal((p) => ({ ...p, note: e.target.value }))}
                placeholder="Nhập nguyên nhân và ghi chú xử lý..."
              />
            </div>
          </Space>
        )}
      </Modal>
    </Card>
  );
}
