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
  CameraOutlined,
  DownloadOutlined,
  PrinterOutlined,
  QrcodeOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { qrApi } from '../../api/qr.js';
import QrScannerModal from '../../components/QrScannerModal.jsx';

const ENTITY_OPTIONS = [
  { value: 'bin', label: 'Ô vị trí (LOC:)' },
  { value: 'rack', label: 'Kệ kho (RCK:)' },
  { value: 'item', label: 'Mặt hàng (ITM:)' },
  { value: 'lot', label: 'Lô hàng (LOT:)' },
  { value: 'document', label: 'Chứng từ kho (DOC:)' },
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
      message.success(`Đã tải ảnh QR mẫu: ${fileName}. Bạn có thể kéo thả tệp này vào tab "Quét từ tệp ảnh QR" để kiểm thử ngay.`);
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
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={10}>
          <Card
            title={
              <Space>
                <CameraOutlined />
                <span>Quét mã QR trên máy tính / laptop</span>
              </Space>
            }
          >
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 12 }}
              message="Hoạt động trọn vẹn không cần điện thoại"
              description="Hỗ trợ cả Webcam laptop (chế độ chính), giải mã từ tệp ảnh .png/.jpg (dự phòng khi webcam mờ hoặc PC không có camera), máy quét USB cầm tay và nhập mã thủ công."
            />
            <Button type="primary" size="large" icon={<QrcodeOutlined />} block onClick={() => setScannerOpen(true)}>
              Mở khung quét QR (Webcam / Tệp ảnh)
            </Button>
            <Divider style={{ margin: '14px 0' }} />
            <Typography.Text strong>Quy ước mã QR ngắn gọn tối ưu cho Webcam:</Typography.Text>
            <Space direction="vertical" size={6} style={{ width: '100%', marginTop: 8 }}>
              {[
                { color: 'blue', code: 'LOC:<kho>/<ô>', desc: 'Ô vị trí trong kho' },
                { color: 'cyan', code: 'RCK:<kho>/<kệ>', desc: 'Kệ kho' },
                { color: 'green', code: 'ITM:<mã hàng>', desc: 'Vật tư / hàng hóa' },
                { color: 'purple', code: 'LOT:<mã hàng>/<lô>', desc: 'Lô hàng theo HSD' },
                { color: 'geekblue', code: 'DOC:<số phiếu>', desc: 'Phiếu kho / Đơn / Lệnh / Kiểm kê' },
              ].map((row) => (
                <div key={row.code} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
                  <Tag color={row.color} style={{ margin: 0, fontFamily: 'monospace', minWidth: 148 }}>
                    {row.code}
                  </Tag>
                  <Typography.Text type="secondary">{row.desc}</Typography.Text>
                </div>
              ))}
            </Space>
          </Card>
        </Col>

        <Col xs={24} lg={14}>
          <Card
            title={
              <Space>
                <QrcodeOutlined />
                <span>Tạo & tải ảnh QR mẫu (khổ lớn ≥ 6 × 6 cm cho Webcam)</span>
              </Space>
            }
          >
            <Row gutter={[16, 12]} align="middle">
              <Col xs={24} md={15}>
                <Space direction="vertical" style={{ width: '100%' }} size={10}>
                  <Select placeholder="Chọn đối tượng cần tạo mã QR"
                    style={{ width: '100%' }}
                    value={entityType}
                    options={ENTITY_OPTIONS}
                    onChange={(v) => {
                      setEntityType(v);
                      setSelectedIds([]);
                    }}
                  />

                  <div>
                    <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>
                      Độ bền mã QR (tỷ lệ bẩn/trầy mà vẫn quét được):
                    </Typography.Text>
                    <Radio.Group title="Chọn độ bền mã QR (tỷ lệ bẩn/trầy mà vẫn quét được)" value={ecLevel} onChange={(e) => setEcLevel(e.target.value)} size="small">
                      <Tooltip title="Khuyên dùng cho Webcam laptop, ảnh trên màn hình và phiếu in A4 – chấm thưa, bắt nét nhanh nhất.">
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
                    placeholder="Chọn một hoặc nhiều đối tượng trong phạm vi quyền để tạo ảnh/tem QR..."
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
                      Tải ảnh PNG mẫu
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

              <Col xs={24} md={9} style={{ textAlign: 'center' }}>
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
                      Chọn đối tượng bên trái để xem trước mẫu tem QR
                    </Typography.Text>
                  )}
                </div>
              </Col>
            </Row>
          </Card>
        </Col>
      </Row>

      <Card
        title="Lịch sử quét mã QR (qr_scan_logs)"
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
