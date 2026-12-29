import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  Divider,
  Input,
  Radio,
  Row,
  Select,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import {
  AppstoreOutlined,
  CameraOutlined,
  DownloadOutlined,
  EnvironmentOutlined,
  FileTextOutlined,
  InboxOutlined,
  PrinterOutlined,
  QrcodeOutlined,
  ReloadOutlined,
  TagOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { qrApi } from '../../api/qr.js';
import QrScannerModal from '../../components/QrScannerModal.jsx';

const ENTITY_OPTIONS = [
  { value: 'bin', label: 'Ô vị trí trong kho' },
  { value: 'rack', label: 'Kệ kho' },
  { value: 'item', label: 'Vật tư / hàng hóa' },
  { value: 'lot', label: 'Lô hàng' },
  { value: 'document', label: 'Chứng từ kho' },
];

const SOURCE_TAGS = {
  webcam: { label: 'Webcam', color: 'blue' },
  image: { label: 'Tệp ảnh', color: 'purple' },
  usb: { label: 'Máy quét USB', color: 'cyan' },
  manual: { label: 'Nhập tay', color: 'default' },
};

const RESULT_TAGS = {
  confirmed: { label: 'Hợp lệ', color: 'green' },
  warning: { label: 'Cảnh báo', color: 'orange' },
  error: { label: 'Lỗi / Chặn', color: 'red' },
};

export default function QrToolsTab() {
  const { message } = App.useApp();
  const qc = useQueryClient();

  const [scannerOpen, setScannerOpen] = useState(false);
  const [entityType, setEntityType] = useState('bin');
  const [targetSearch, setTargetSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState([]);
  const [ecLevel, setEcLevel] = useState('M');
  const [previewUrl, setPreviewUrl] = useState('');
  const [previewText, setPreviewText] = useState('');
  const [busy, setBusy] = useState(false);

  const [logFilters, setLogFilters] = useState({ page: 1, pageSize: 15, source: undefined, resultStatus: undefined, q: '' });

  const targetsQ = useQuery({
    queryKey: ['qr-targets', entityType, targetSearch],
    queryFn: () => qrApi.targets(entityType, targetSearch),
  });

  const logsQ = useQuery({
    queryKey: ['qr-logs', logFilters],
    queryFn: () => qrApi.logs(logFilters),
  });

  const targets = targetsQ.data ?? [];
  const selectedItems = targets.filter((t) => selectedIds.includes(t.id));

  // Tự xem trước ảnh PNG cho đối tượng đầu tiên được chọn
  useEffect(() => {
    let active = true;
    if (!selectedItems.length) {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl('');
      setPreviewText('');
      return;
    }
    const first = selectedItems[0];
    qrApi
      .generatePngBlob({ type: first.type, id: first.id, docKind: first.docKind, errorCorrectionLevel: ecLevel })
      .then(({ blob, qrText }) => {
        if (!active) return;
        setPreviewUrl((old) => {
          if (old) URL.revokeObjectURL(old);
          return URL.createObjectURL(blob);
        });
        setPreviewText(qrText || first.qrText);
      })
      .catch(() => {
        if (active) setPreviewText('');
      });
    return () => {
      active = false;
    };
  }, [selectedItems[0]?.id, selectedItems[0]?.type, ecLevel]);

  const handleDownloadPng = async () => {
    if (!selectedItems.length) return;
    setBusy(true);
    try {
      const first = selectedItems[0];
      const { fileName } = await qrApi.downloadPng({
        type: first.type,
        id: first.id,
        docKind: first.docKind,
        errorCorrectionLevel: ecLevel,
      });
      message.success(`Đã tải ảnh tem QR: ${fileName}.`);
    } catch (err) {
      message.error(err?.message || 'Không tải được ảnh QR.');
    } finally {
      setBusy(false);
    }
  };

  const handlePrintSheet = async () => {
    if (!selectedItems.length) return;
    setBusy(true);
    try {
      await qrApi.openSheetPdf({
        items: selectedItems.map((it) => ({ type: it.type, id: it.id, docKind: it.docKind })),
        errorCorrectionLevel: ecLevel,
      });
    } catch (err) {
      message.error(err?.message || 'Không tạo được tờ PDF mã QR.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Card size="small">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
          <div>
            <Typography.Text strong style={{ fontSize: 15, display: 'block' }}>
              Quét mã QR tra cứu nhanh
            </Typography.Text>
            <Typography.Text type="secondary" style={{ fontSize: 13 }}>
              Quét bằng camera, chọn ảnh tem QR hoặc dùng máy quét USB để mở nhanh vị trí, kệ, vật tư, lô hàng và chứng từ.
            </Typography.Text>
          </div>
          <Button type="primary" size="large" icon={<QrcodeOutlined />} onClick={() => setScannerOpen(true)}>
            Mở khung quét QR
          </Button>
        </div>
      </Card>

      <Card title="Tạo & in tem QR (khổ lớn ≥ 6 × 6 cm)">
        <Row gutter={[20, 16]} align="top">
          <Col xs={24} lg={8}>
            <Typography.Text strong style={{ display: 'block', marginBottom: 8 }}>
              1. Chọn loại tem cần tạo
            </Typography.Text>
            <div style={{ display: 'grid', gap: 8 }}>
              {[
                { key: 'bin', icon: <EnvironmentOutlined />, color: '#1677ff', bg: '#e6f4ff', title: 'Ô vị trí trong kho', desc: 'Dán tại ô lưu trữ, ô sàn, ô nhận hàng' },
                { key: 'rack', icon: <AppstoreOutlined />, color: '#08979c', bg: '#e6fffb', title: 'Kệ kho', desc: 'Dán đầu dãy kệ để mở nhanh sơ đồ kệ' },
                { key: 'item', icon: <InboxOutlined />, color: '#389e0d', bg: '#f6ffed', title: 'Vật tư / hàng hóa', desc: 'Dán trên bao bì, thùng hoặc bảng mã hàng' },
                { key: 'lot', icon: <TagOutlined />, color: '#722ed1', bg: '#f9f0ff', title: 'Lô hàng', desc: 'Dán theo lô nhập để theo dõi QC và hạn dùng' },
                { key: 'document', icon: <FileTextOutlined />, color: '#2f54eb', bg: '#f0f5ff', title: 'Chứng từ kho', desc: 'In kèm phiếu nhập, xuất, chuyển, lệnh SX, kiểm kê' },
              ].map((row) => {
                const active = entityType === row.key;
                return (
                  <div
                    key={row.key}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      setEntityType(row.key);
                      setSelectedIds([]);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setEntityType(row.key);
                        setSelectedIds([]);
                      }
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      padding: '8px 10px',
                      borderRadius: 8,
                      cursor: 'pointer',
                      border: `1px solid ${active ? row.color : '#f0f0f0'}`,
                      background: active ? row.bg : '#fafafa',
                      transition: 'all 0.15s ease',
                    }}
                  >
                    <span
                      style={{
                        width: 30,
                        height: 30,
                        borderRadius: 6,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        background: row.bg,
                        color: row.color,
                        fontSize: 15,
                        flexShrink: 0,
                      }}
                    >
                      {row.icon}
                    </span>
                    <div style={{ lineHeight: 1.35 }}>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>{row.title}</div>
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        {row.desc}
                      </Typography.Text>
                    </div>
                  </div>
                );
              })}
            </div>
          </Col>

          <Col xs={24} lg={10}>
            <Typography.Text strong style={{ display: 'block', marginBottom: 8 }}>
              2. Chọn đối tượng & xuất tem
            </Typography.Text>
            <Space direction="vertical" style={{ width: '100%' }} size={12}>
              <div>
                <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>
                  Độ bền mã QR (tỷ lệ bẩn/trầy mà vẫn quét được):
                </Typography.Text>
                <Radio.Group title="Chọn độ bền mã QR (tỷ lệ bẩn/trầy mà vẫn quét được)" value={ecLevel} onChange={(e) => setEcLevel(e.target.value)} size="small">
                  <Tooltip title="Khuyên dùng cho camera laptop, ảnh trên màn hình và phiếu in A4 – chấm thưa, bắt nét nhanh nhất.">
                    <Radio.Button value="M">M – Quét nhanh (chịu bẩn 15%)</Radio.Button>
                  </Tooltip>
                  <Tooltip title="Khuyên dùng khi in tem khổ lớn dán ngoài kệ/ô kho nhựa dễ bám bụi, trầy xước.">
                    <Radio.Button value="Q">Q – Dán kệ bền (chịu bẩn 25%)</Radio.Button>
                  </Tooltip>
                </Radio.Group>
              </div>

              <Select
                mode="multiple"
                allowClear
                showSearch
                filterOption={false}
                onSearch={setTargetSearch}
                loading={targetsQ.isLoading}
                style={{ width: '100%' }}
                placeholder="Chọn một hoặc nhiều đối tượng cần tạo tem QR..."
                value={selectedIds}
                onChange={setSelectedIds}
                options={targets.map((t) => ({ value: t.id, label: `${t.label} — ${t.qrText}` }))}
                maxTagCount={3}
              />

              <Space wrap>
                <Button
                  type="primary"
                  icon={<DownloadOutlined />}
                  disabled={!selectedItems.length}
                  loading={busy}
                  onClick={handleDownloadPng}
                >
                  Tải ảnh PNG
                </Button>
                <Button
                  icon={<PrinterOutlined />}
                  disabled={!selectedItems.length}
                  loading={busy}
                  onClick={handlePrintSheet}
                >
                  In tờ PDF khổ lớn ({selectedItems.length} tem, 6×6 cm)
                </Button>
              </Space>
            </Space>
          </Col>

          <Col xs={24} lg={6} style={{ textAlign: 'center' }}>
            <Typography.Text strong style={{ display: 'block', marginBottom: 8 }}>
              3. Xem trước tem QR
            </Typography.Text>
            <div
              style={{
                border: previewUrl ? '1.5px solid #91caff' : '1px dashed #d9d9d9',
                borderRadius: 10,
                padding: 12,
                minHeight: 196,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                background: previewUrl ? '#ffffff' : '#fafafa',
                boxShadow: previewUrl ? '0 2px 8px rgba(0,0,0,0.05)' : 'none',
              }}
            >
              {previewUrl ? (
                <>
                  <Tag color="blue" style={{ marginBottom: 6 }}>
                    Mức {ecLevel === 'Q' ? 'Q (25%)' : 'M (15%)'}
                  </Tag>
                  <img src={previewUrl} alt="Xem trước mã QR" style={{ width: 136, height: 136 }} />
                  <Typography.Text strong code style={{ marginTop: 6, fontSize: 12 }}>
                    {previewText}
                  </Typography.Text>
                </>
              ) : (
                <Typography.Text type="secondary" style={{ fontSize: 12.5 }}>
                  Chọn đối tượng để xem trước tem QR
                </Typography.Text>
              )}
            </div>
          </Col>
        </Row>
      </Card>

      <Card
        title="Lịch sử quét mã QR"
        extra={
          <Button icon={<ReloadOutlined />} onClick={() => qc.invalidateQueries({ queryKey: ['qr-logs'] })}>
            Làm mới
          </Button>
        }
      >
        <Space wrap style={{ marginBottom: 12 }}>
          <Input.Search
            allowClear
            placeholder="Tìm theo mã quét / thông báo..."
            style={{ width: 250 }}
            onSearch={(q) => setLogFilters((f) => ({ ...f, q, page: 1 }))}
          />
          <Select
            allowClear
            placeholder="Nguồn quét"
            style={{ width: 160 }}
            value={logFilters.source}
            onChange={(source) => setLogFilters((f) => ({ ...f, source, page: 1 }))}
            options={Object.entries(SOURCE_TAGS).map(([value, { label }]) => ({ value, label }))}
          />
          <Select
            allowClear
            placeholder="Kết quả"
            style={{ width: 150 }}
            value={logFilters.resultStatus}
            onChange={(resultStatus) => setLogFilters((f) => ({ ...f, resultStatus, page: 1 }))}
            options={Object.entries(RESULT_TAGS).map(([value, { label }]) => ({ value, label }))}
          />
        </Space>

        <Table
          rowKey="id"
          size="small"
          loading={logsQ.isLoading}
          dataSource={logsQ.data?.data ?? []}
          columns={[
            { title: 'Thời điểm', dataIndex: 'scannedAt', width: 165, render: (v) => dayjs(v).format('DD/MM/YYYY HH:mm:ss') },
            { title: 'Người quét', key: 'user', width: 170, render: (_, r) => `${r.fullName} (${r.username})` },
            {
              title: 'Nguồn',
              dataIndex: 'source',
              width: 120,
              render: (v) => {
                const s = SOURCE_TAGS[v] ?? { label: v, color: 'default' };
                return <Tag color={s.color}>{s.label}</Tag>;
              },
            },
            { title: 'Mã quét', dataIndex: 'rawCode', width: 200, render: (v) => <Typography.Text code>{v}</Typography.Text> },
            {
              title: 'Kết quả',
              dataIndex: 'resultStatus',
              width: 110,
              render: (v) => {
                const s = RESULT_TAGS[v] ?? { label: v, color: 'default' };
                return <Tag color={s.color}>{s.label}</Tag>;
              },
            },
            { title: 'Chi tiết', dataIndex: 'message' },
            { title: 'IP', dataIndex: 'ip', width: 120 },
          ]}
          pagination={{
            current: logFilters.page,
            pageSize: logFilters.pageSize,
            total: logsQ.data?.total ?? 0,
            showTotal: (t) => `${t} lượt quét`,
            onChange: (page, pageSize) => setLogFilters((f) => ({ ...f, page, pageSize })),
          }}
        />
      </Card>

      <QrScannerModal
        open={scannerOpen}
        onClose={() => {
          setScannerOpen(false);
          qc.invalidateQueries({ queryKey: ['qr-logs'] });
        }}
      />
    </Space>
  );
}
