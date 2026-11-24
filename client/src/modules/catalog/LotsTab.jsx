import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Descriptions, Divider, Empty, Input, InputNumber, Modal, Select, Space, Spin, Table, Tag, Typography } from 'antd';
import { BranchesOutlined, PrinterOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { catalogApi, LABELS, toOptions } from '../../api/catalog.js';
import { inventoryApi } from '../../api/inventory.js';
import { fmtQty } from '../../components/catalog.jsx';
import { useCan } from '../../auth/usePermission.js';

const STATUS_COLOR = { available: 'green', quarantine: 'gold', expired: 'red', locked: 'orange' };
const fmtDate = (d) => (d ? dayjs(d).format('DD/MM/YYYY') : '');

export default function LotsTab() {
  const { can } = useCan();
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const openId = Number(params.get('open')) || null;
  const [filters, setFilters] = useState({ page: 1, pageSize: 20 });
  const lots = useQuery({ queryKey: ['lots', filters], queryFn: () => catalogApi.lots(filters) });
  const [selected, setSelected] = useState([]);
  const [traceId, setTraceId] = useState(null);
  const setFilter = (p) => setFilters((f) => ({ ...f, ...p, page: 1 }));

  // Quét QR `LOT:...` tự mở truy xuất nguồn gốc lô
  useEffect(() => {
    if (openId) {
      setTraceId(openId);
      params.delete('open');
      setParams(params, { replace: true });
    }
  }, [openId, params, setParams]);

  const traceQ = useQuery({
    queryKey: ['lot-trace', traceId],
    queryFn: () => inventoryApi.traceLot(traceId),
    enabled: !!traceId,
  });

  const changeStatus = async (lot, status) => {
    try {
      await catalogApi.setLotStatus(lot.id, status);
      message.success(`Lô ${lot.lotNo}: ${LABELS.lotStatus[status]}.`);
      queryClient.invalidateQueries({ queryKey: ['lots'] });
    } catch (err) {
      message.error(err.message);
    }
  };

  const tr = traceQ.data;

  return (
    <Card
      title="Lô hàng"
      extra={
        can('CAT_QR', 'print') && (
          <Button
            icon={<PrinterOutlined />}
            disabled={!selected.length}
            onClick={() => catalogApi.printLabels('lot', selected).catch((e) => message.error(e.message))}
          >
            In nhãn QR ({selected.length})
          </Button>
        )
      }
    >
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message="Lô được tạo khi nhập kho hoặc tự sinh khi nhập thành phẩm từ lệnh sản xuất. Bấm Truy xuất để xem nguồn gốc lô TP → LSX → lô NVL."
      />
      <Space wrap style={{ marginBottom: 12 }}>
        <Input.Search allowClear placeholder="Tìm số lô, mã hàng" style={{ width: 240 }} onSearch={(q) => setFilter({ q })} />
        <Select allowClear placeholder="Trạng thái" style={{ width: 160 }} options={toOptions(LABELS.lotStatus)} onChange={(status) => setFilter({ status })} />
        <Space.Compact>
          <Typography.Text style={{ padding: '4px 8px', border: '1px solid #d9d9d9', borderRight: 0, borderRadius: '6px 0 0 6px' }}>
            Hết hạn trong
          </Typography.Text>
          <InputNumber min={0} placeholder="số ngày" style={{ width: 110 }} onChange={(v) => setFilter({ expiringWithinDays: v ?? undefined })} />
        </Space.Compact>
      </Space>
      <Table
        rowKey="id"
        size="small"
        loading={lots.isLoading}
        dataSource={lots.data?.data ?? []}
        rowClassName={(r) => (r.id === openId ? 'ant-table-row-selected' : '')}
        rowSelection={can('CAT_QR', 'print') ? { selectedRowKeys: selected, onChange: setSelected, preserveSelectedRowKeys: true } : undefined}
        pagination={{
          current: filters.page,
          pageSize: filters.pageSize,
          total: lots.data?.total ?? 0,
          onChange: (page, pageSize) => setFilters((f) => ({ ...f, page, pageSize })),
        }}
        columns={[
          { title: 'Số lô', dataIndex: 'lotNo', width: 150 },
          { title: 'Mặt hàng', key: 'i', render: (_, l) => `${l.itemCode} – ${l.itemName}` },
          { title: 'Ngày SX', dataIndex: 'mfgDate', width: 105, render: fmtDate },
          {
            title: 'Hạn dùng',
            dataIndex: 'expDate',
            width: 110,
            render: (v, l) => (l.isExpired && v ? <Typography.Text type="danger">{fmtDate(v)}</Typography.Text> : fmtDate(v)),
          },
          { title: 'Nhà cung cấp', dataIndex: 'supplierName', width: 160 },
          {
            title: 'Trạng thái',
            key: 's',
            width: 185,
            render: (_, l) => (
              <Space>
                <Tag color={STATUS_COLOR[l.status]}>{LABELS.lotStatus[l.status]}</Tag>
                {l.isExpired && l.status !== 'expired' && <Tag color="red">Quá hạn</Tag>}
              </Space>
            ),
          },
          {
            title: 'Đổi trạng thái',
            key: 'a',
            width: 155,
            render: (_, l) =>
              can('CAT_LOT', 'update') && (
                <Select size="small" style={{ width: 140 }} value={l.status} options={toOptions(LABELS.lotStatus)} onChange={(v) => changeStatus(l, v)} />
              ),
          },
          {
            title: 'Truy xuất',
            width: 105,
            render: (_, l) => (
              <Button size="small" icon={<BranchesOutlined />} onClick={() => setTraceId(l.id)}>
                Truy xuất
              </Button>
            ),
          },
        ]}
      />

      <Modal
        open={!!traceId}
        title={tr ? `Truy xuất nguồn gốc lô ${tr.lot.lotNo} (${tr.lot.itemCode})` : 'Truy xuất nguồn gốc lô'}
        width={900}
        footer={<Button onClick={() => setTraceId(null)}>Đóng</Button>}
        onCancel={() => setTraceId(null)}
      >
        {traceQ.isLoading ? (
          <div style={{ textAlign: 'center', padding: 36 }}>
            <Spin />
          </div>
        ) : tr ? (
          <>
            <Descriptions size="small" bordered column={2}>
              <Descriptions.Item label="Số lô">{tr.lot.lotNo}</Descriptions.Item>
              <Descriptions.Item label="Mặt hàng">{`${tr.lot.itemCode} – ${tr.lot.itemName}`}</Descriptions.Item>
              <Descriptions.Item label="Ngày SX">{fmtDate(tr.lot.mfgDate) || '—'}</Descriptions.Item>
              <Descriptions.Item label="Hạn dùng">{fmtDate(tr.lot.expDate) || '—'}</Descriptions.Item>
              <Descriptions.Item label="Nhà cung cấp">{tr.lot.supplierName || '—'}</Descriptions.Item>
              <Descriptions.Item label="Mã QR">{tr.lot.qrCode}</Descriptions.Item>
            </Descriptions>

            {tr.productionOrder && (
              <>
                <Divider orientation="left">Lệnh sản xuất sinh ra lô này</Divider>
                <Descriptions size="small" bordered column={3}>
                  <Descriptions.Item label="Số lệnh">
                    <Tag color="blue">{tr.productionOrder.docNo}</Tag>
                  </Descriptions.Item>
                  <Descriptions.Item label="Ngày lệnh">{fmtDate(tr.productionOrder.docDate)}</Descriptions.Item>
                  <Descriptions.Item label="SL kế hoạch">
                    {fmtQty(tr.productionOrder.plannedQty)} {tr.productionOrder.baseUnitCode}
                  </Descriptions.Item>
                </Descriptions>

                <Divider orientation="left">Các lô NVL đã xuất cho lệnh ({tr.materialLots?.length ?? 0})</Divider>
                <Table
                  size="small"
                  rowKey={(_, i) => i}
                  pagination={false}
                  dataSource={tr.materialLots ?? []}
                  columns={[
                    { title: 'NVL', render: (_, r) => `${r.itemCode} – ${r.itemName}` },
                    { title: 'Số lô NVL', dataIndex: 'lotNo', width: 130, render: (v) => v ? <Tag>{v}</Tag> : '—' },
                    { title: 'Nhà cung cấp', dataIndex: 'supplierName', width: 160, render: (v) => v ?? '—' },
                    { title: 'Phiếu XK', dataIndex: 'docNo', width: 130 },
                    { title: 'Ngày xuất', dataIndex: 'postingDate', width: 105, render: fmtDate },
                    { title: 'SL xuất', width: 105, align: 'right', render: (_, r) => `${fmtQty(r.qty)} ${r.baseUnitCode}` },
                  ]}
                />
              </>
            )}

            {tr.usedInOrders?.length > 0 && (
              <>
                <Divider orientation="left">Lô NVL này đã dùng trong các lệnh sản xuất ({tr.usedInOrders.length})</Divider>
                <Table
                  size="small"
                  rowKey="orderId"
                  pagination={false}
                  dataSource={tr.usedInOrders}
                  columns={[
                    { title: 'Số lệnh SX', dataIndex: 'orderDocNo', width: 140 },
                    { title: 'Thành phẩm', render: (_, r) => `${r.finishedItemCode} – ${r.finishedItemName}` },
                    { title: 'SL đã xuất', dataIndex: 'issuedQty', width: 100, align: 'right', render: fmtQty },
                    {
                      title: 'Các lô TP tạo thành',
                      render: (_, r) =>
                        r.producedLots?.length ? (
                          <Space wrap>{r.producedLots.map((pl) => <Tag key={pl.id} color="green">{pl.lotNo}</Tag>)}</Space>
                        ) : (
                          '—'
                        ),
                    },
                  ]}
                />
              </>
            )}

            {!tr.productionOrder && !(tr.usedInOrders?.length > 0) && (
              <Empty style={{ marginTop: 20 }} description="Lô này chưa gắn với lệnh sản xuất nào." />
            )}
          </>
        ) : null}
      </Modal>
    </Card>
  );
}
