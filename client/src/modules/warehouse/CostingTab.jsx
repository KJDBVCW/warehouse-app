import CatalogItemSelect from '../../components/CatalogItemSelect.jsx';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  DatePicker,
  Descriptions,
  Divider,
  Form,
  Modal,
  Radio,
  Row,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { CalculatorOutlined, EyeOutlined, HistoryOutlined, PlayCircleOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { costingApi, fmtMoney } from '../../api/inventory.js';
import { fmtQty } from '../../components/catalog.jsx';
import { useCan } from '../../auth/usePermission.js';

const BY_WH_LABELS = {
  item_default: 'Theo thiết lập trên từng mặt hàng (mặc định)',
  by_warehouse: 'Tính giá theo từng kho',
  company_wide: 'Không theo kho (toàn công ty)',
};

function fmtYm(ym) {
  if (!ym) return '';
  return `${String(ym % 100).padStart(2, '0')}/${Math.floor(ym / 100)}`;
}

/** MH22 – Tính giá xuất kho bình quân gia quyền cuối kỳ (tham khảo màn hình MISA; ẩn chi nhánh theo SRS). */
export default function CostingTab() {
  const { message, modal } = App.useApp();
  const { can } = useCan();
  const qc = useQueryClient();
  const [form] = Form.useForm();

  const [timeMode, setTimeMode] = useState('month'); // 'month' | 'range'
  const [scope, setScope] = useState('all'); // 'all' | 'selected'
  const [running, setRunning] = useState(false);
  const [lastResult, setLastResult] = useState(null);
  const [detailRunId, setDetailRunId] = useState(null);
  const [page, setPage] = useState(1);

  const lastRunQ = useQuery({
    queryKey: ['costing-last'],
    queryFn: costingApi.last,
  });
  const historyQ = useQuery({
    queryKey: ['costing-runs', page],
    queryFn: () => costingApi.list({ page, pageSize: 10 }),
  });
  const detailQ = useQuery({
    queryKey: ['costing-run-detail', detailRunId],
    queryFn: () => costingApi.get(detailRunId),
    enabled: !!detailRunId,
  });


  const onRunCosting = async () => {
    let vals;
    try {
      vals = await form.validateFields();
    } catch {
      return;
    }

    const payload = {
      scope: vals.scope ?? 'all',
      itemIds: vals.scope === 'selected' ? vals.itemIds ?? [] : [],
      byWarehouseMode: vals.byWarehouseMode ?? 'item_default',
    };
    if (timeMode === 'month') {
      const m = vals.monthPicker ?? dayjs();
      payload.year = m.year();
      payload.month = m.month() + 1;
    } else {
      payload.fromDate = vals.dateRange[0].format('YYYY-MM-DD');
      payload.toDate = vals.dateRange[1].format('YYYY-MM-DD');
    }

    modal.confirm({
      title: 'Thực hiện tính giá xuất kho bình quân cuối kỳ?',
      content:
        'Hệ thống sẽ tự động sao lưu cơ sở dữ liệu SQLite trước khi tính giá, tạm khóa ghi sổ trong lúc chạy và cập nhật đơn giá trên các chứng từ xuất / chuyển kho / lắp ráp / hàng bán trả lại trong khoảng thời gian đã chọn.',
      okText: 'Bắt đầu tính giá',
      cancelText: 'Hủy',
      onOk: async () => {
        setRunning(true);
        try {
          const res = await costingApi.run(payload);
          setLastResult(res);
          message.success(
            `Tính giá thành công (${res.updatedDocs} chứng từ, ${res.updatedLedgerRows} dòng sổ kho, ${res.iterations} vòng lặp). Bản sao lưu: ${res.backupFile}`,
          );
          qc.invalidateQueries({ queryKey: ['costing-last'] });
          qc.invalidateQueries({ queryKey: ['costing-runs'] });
          qc.invalidateQueries({ queryKey: ['periods'] });
        } catch (err) {
          message.error(err.details?.length ? err.details.map((d) => d.message).join(' | ') : err.message);
        } finally {
          setRunning(false);
        }
      },
    });
  };

  const latest = lastResult ?? lastRunQ.data;

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Row gutter={16}>
        <Col xs={24} lg={14}>
          <Card
            title={
              <Space>
                <CalculatorOutlined />
                <span>Tính giá xuất kho – Bình quân gia quyền cuối kỳ</span>
              </Space>
            }
          >
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 16 }}
              message="Hệ thống tự sao lưu SQLite trước khi chạy, tính lần lượt từng tháng (tồn cuối tháng trước làm tồn đầu tháng sau) và xử lý hội tụ khi có chuyển kho / lắp ráp vòng."
            />

            <Form
              form={form}
              layout="vertical"
              initialValues={{
                scope: 'all',
                byWarehouseMode: 'item_default',
                monthPicker: dayjs(),
                dateRange: [dayjs().startOf('month'), dayjs().endOf('month')],
              }}
            >
              <Form.Item label="Chọn thời gian tính giá">
                <Radio.Group title="Chọn chọn thời gian tính giá" value={timeMode} onChange={(e) => setTimeMode(e.target.value)}>
                  <Radio title="Chọn chọn thời gian tính giá" value="month">Chọn nhanh theo tháng</Radio>
                  <Radio title="Chọn chọn thời gian tính giá" value="range">Từ ngày – Đến ngày (nhiều tháng)</Radio>
                </Radio.Group>
              </Form.Item>

              {timeMode === 'month' ? (
                <Form.Item
                  name="monthPicker"
                  label="Tháng tính giá *"
                  rules={[{ required: true, message: 'Chọn tháng tính giá.' }]}
                >
                  <DatePicker placeholder="Chọn tháng tính giá (mm/yyyy)" picker="month" format="MM/YYYY" allowClear={false} style={{ width: 220 }} />
                </Form.Item>
              ) : (
                <Form.Item
                  name="dateRange"
                  label="Khoảng thời gian *"
                  rules={[{ required: true, message: 'Chọn khoảng từ ngày đến ngày.' }]}
                >
                  <DatePicker.RangePicker placeholder={["Từ ngày (dd/mm/yyyy)","Đến ngày (dd/mm/yyyy)"]} format="DD/MM/YYYY" allowClear={false} style={{ width: 320 }} />
                </Form.Item>
              )}

              <Form.Item name="scope" label="Phạm vi vật tư">
                <Radio.Group title="Chọn phạm vi vật tư" onChange={(e) => setScope(e.target.value)}>
                  <Radio title="Chọn phạm vi vật tư" value="all">Tất cả vật tư hàng hóa</Radio>
                  <Radio title="Chọn phạm vi vật tư" value="selected">Chọn vật tư cụ thể</Radio>
                </Radio.Group>
              </Form.Item>

              {scope === 'selected' && (
                <Form.Item
                  name="itemIds"
                  label="Danh sách vật tư *"
                  rules={[{ required: true, message: 'Chọn ít nhất một vật tư.' }]}
                >
                  <CatalogItemSelect
                    mode="multiple"
                    placeholder="Chọn các vật tư cần tính giá"
                  />
                </Form.Item>
              )}

              <Form.Item name="byWarehouseMode" label="Phương pháp tính theo kho">
                <Radio.Group title="Chọn phương pháp tính theo kho">
                  <Space direction="vertical">
                    <Radio title="Chọn phương pháp tính theo kho" value="item_default">{BY_WH_LABELS.item_default}</Radio>
                    <Radio title="Chọn phương pháp tính theo kho" value="by_warehouse">{BY_WH_LABELS.by_warehouse}</Radio>
                    <Radio title="Chọn phương pháp tính theo kho" value="company_wide">{BY_WH_LABELS.company_wide}</Radio>
                  </Space>
                </Radio.Group>
              </Form.Item>

              {can('COSTING', 'run') && (
                <Button type="primary" icon={<PlayCircleOutlined />} size="large" loading={running} onClick={onRunCosting}>
                  Thực hiện tính giá xuất kho
                </Button>
              )}
            </Form>
          </Card>
        </Col>

        <Col xs={24} lg={10}>
          <Card title="Lần tính giá gần nhất">
            {latest ? (
              <>
                <Descriptions size="small" column={1} bordered>
                  <Descriptions.Item label="Khoảng thời gian">
                    {dayjs(latest.fromDate).format('DD/MM/YYYY')} – {dayjs(latest.toDate).format('DD/MM/YYYY')} (
                    {fmtYm(latest.fromPeriodYm)}
                    {latest.toPeriodYm !== latest.fromPeriodYm ? ` → ${fmtYm(latest.toPeriodYm)}` : ''})
                  </Descriptions.Item>
                  <Descriptions.Item label="Phạm vi">
                    {latest.scope === 'all' ? 'Tất cả vật tư' : `Chọn ${latest.itemIds?.length ?? 0} vật tư`}
                  </Descriptions.Item>
                  <Descriptions.Item label="Theo kho">{BY_WH_LABELS[latest.byWarehouseMode] ?? latest.byWarehouseMode}</Descriptions.Item>
                  <Descriptions.Item label="Người thực hiện">
                    {latest.runByName} · {dayjs(latest.finishedAt || latest.startedAt).format('DD/MM/YYYY HH:mm:ss')}
                  </Descriptions.Item>
                  <Descriptions.Item label="Kết quả">
                    <Tag color={latest.status === 'succeeded' ? 'green' : 'red'}>
                      {latest.status === 'succeeded' ? 'Thành công' : latest.status}
                    </Tag>{' '}
                    {latest.updatedDocs} chứng từ · {latest.updatedLedgerRows} dòng sổ · {latest.iterations} vòng
                  </Descriptions.Item>
                  <Descriptions.Item label="Bản sao lưu trước khi chạy">
                    <Typography.Text code>{latest.backupFile}</Typography.Text>
                  </Descriptions.Item>
                </Descriptions>

                {latest.warnings?.length > 0 && (
                  <Alert
                    type="warning"
                    showIcon
                    style={{ marginTop: 12 }}
                    message={`Cảnh báo: có ${latest.warnings.length} chứng từ nháp / chờ duyệt trong khoảng tính giá`}
                    description={
                      <ul style={{ margin: 0, paddingLeft: 18 }}>
                        {latest.warnings.slice(0, 10).map((w, i) => (
                          <li key={i}>{w.message}</li>
                        ))}
                      </ul>
                    }
                  />
                )}
              </>
            ) : (
              <Typography.Text type="secondary">Chưa có lần tính giá xuất kho nào.</Typography.Text>
            )}
          </Card>
        </Col>
      </Row>

      {latest?.itemCosts?.length > 0 && (
        <Card title={`Bảng đơn giá bình quân đã tính (lần #${latest.id})`}>
          <Table
            rowKey="id"
            size="small"
            pagination={{ pageSize: 15 }}
            dataSource={latest.itemCosts}
            scroll={{ x: 960 }}
            columns={[
              { title: 'Kỳ', dataIndex: 'periodYm', width: 80, render: fmtYm },
              { title: 'Mã hàng', dataIndex: 'itemCode', width: 110 },
              { title: 'Tên vật tư', dataIndex: 'itemName' },
              {
                title: 'Kho',
                width: 115,
                render: (_, r) => (r.byWarehouse ? r.warehouseCode : <Tag>Toàn công ty</Tag>),
              },
              { title: 'ĐVT', dataIndex: 'baseUnitCode', width: 65 },
              { title: 'SL đầu', dataIndex: 'openingQty', width: 85, align: 'right', render: fmtQty },
              { title: 'GT đầu', dataIndex: 'openingValue', width: 110, align: 'right', render: fmtMoney },
              { title: 'SL nhập', dataIndex: 'inQty', width: 85, align: 'right', render: fmtQty },
              { title: 'GT nhập', dataIndex: 'inValue', width: 110, align: 'right', render: fmtMoney },
              { title: 'SL xuất', dataIndex: 'outQty', width: 85, align: 'right', render: fmtQty },
              { title: 'GT xuất', dataIndex: 'outValue', width: 110, align: 'right', render: fmtMoney },
              { title: 'SL cuối', dataIndex: 'closingQty', width: 85, align: 'right', render: fmtQty },
              { title: 'GT cuối', dataIndex: 'closingValue', width: 110, align: 'right', render: fmtMoney },
              {
                title: 'Đơn giá BQ',
                dataIndex: 'unitCost',
                width: 110,
                align: 'right',
                render: (v) => <b>{fmtMoney(v)}</b>,
              },
            ]}
          />
        </Card>
      )}

      <Card
        title={
          <Space>
            <HistoryOutlined />
            <span>Lịch sử các lần tính giá</span>
          </Space>
        }
      >
        <Table
          rowKey="id"
          size="small"
          loading={historyQ.isLoading}
          dataSource={historyQ.data?.data ?? []}
          pagination={{ current: page, pageSize: 10, total: historyQ.data?.total ?? 0, onChange: setPage }}
          columns={[
            { title: '#', dataIndex: 'id', width: 55 },
            {
              title: 'Thời điểm chạy',
              dataIndex: 'startedAt',
              width: 155,
              render: (v) => dayjs(v).format('DD/MM/YYYY HH:mm:ss'),
            },
            {
              title: 'Khoảng ngày',
              width: 190,
              render: (_, r) => `${dayjs(r.fromDate).format('DD/MM/YYYY')} – ${dayjs(r.toDate).format('DD/MM/YYYY')}`,
            },
            { title: 'Phạm vi', width: 120, render: (_, r) => (r.scope === 'all' ? 'Tất cả' : `${r.itemIds.length} vật tư`) },
            { title: 'Người chạy', dataIndex: 'runByName', width: 140 },
            { title: 'Chứng từ / Dòng', width: 125, render: (_, r) => `${r.updatedDocs} CT / ${r.updatedLedgerRows} dòng` },
            { title: 'File sao lưu', dataIndex: 'backupFile', ellipsis: true },
            {
              title: 'Trạng thái',
              dataIndex: 'status',
              width: 105,
              render: (s) => <Tag color={s === 'succeeded' ? 'green' : 'red'}>{s === 'succeeded' ? 'Thành công' : s}</Tag>,
            },
            {
              title: '',
              width: 75,
              render: (_, r) => (
                <Button size="small" icon={<EyeOutlined />} onClick={() => setDetailRunId(r.id)}>
                  Xem
                </Button>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        open={!!detailRunId}
        onCancel={() => setDetailRunId(null)}
        width={1100}
        footer={<Button onClick={() => setDetailRunId(null)}>Đóng</Button>}
        title={`Chi tiết lần tính giá #${detailRunId ?? ''}`}
      >
        {detailQ.data && (
          <>
            <Divider style={{ margin: '8px 0 12px' }} />
            <Table
              rowKey="id"
              size="small"
              loading={detailQ.isLoading}
              pagination={{ pageSize: 15 }}
              dataSource={detailQ.data.itemCosts ?? []}
              scroll={{ x: 900 }}
              columns={[
                { title: 'Kỳ', dataIndex: 'periodYm', width: 80, render: fmtYm },
                { title: 'Mã hàng', dataIndex: 'itemCode', width: 110 },
                { title: 'Tên vật tư', dataIndex: 'itemName' },
                { title: 'Kho', width: 110, render: (_, r) => (r.byWarehouse ? r.warehouseCode : 'Toàn công ty') },
                { title: 'SL đầu', dataIndex: 'openingQty', width: 80, align: 'right', render: fmtQty },
                { title: 'GT đầu', dataIndex: 'openingValue', width: 105, align: 'right', render: fmtMoney },
                { title: 'SL nhập', dataIndex: 'inQty', width: 80, align: 'right', render: fmtQty },
                { title: 'GT nhập', dataIndex: 'inValue', width: 105, align: 'right', render: fmtMoney },
                { title: 'SL xuất', dataIndex: 'outQty', width: 80, align: 'right', render: fmtQty },
                { title: 'GT xuất', dataIndex: 'outValue', width: 105, align: 'right', render: fmtMoney },
                { title: 'SL cuối', dataIndex: 'closingQty', width: 80, align: 'right', render: fmtQty },
                { title: 'GT cuối', dataIndex: 'closingValue', width: 105, align: 'right', render: fmtMoney },
                { title: 'Đơn giá BQ', dataIndex: 'unitCost', width: 105, align: 'right', render: fmtMoney },
              ]}
            />
          </>
        )}
      </Modal>
    </Space>
  );
}
