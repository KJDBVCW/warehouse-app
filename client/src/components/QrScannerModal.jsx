import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Html5Qrcode } from 'html5-qrcode';
import {
  Alert,
  App,
  Button,
  Card,
  Descriptions,
  Input,
  Modal,
  Select,
  Space,
  Tabs,
  Tag,
  Typography,
  Upload,
} from 'antd';
import {
  CameraOutlined,
  CheckCircleOutlined,
  PictureOutlined,
  QrcodeOutlined,
  SearchOutlined,
  StopOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import { qrApi } from '../api/qr.js';
import { useCan } from '../auth/usePermission.js';
import { useReferenceModal } from './ReferenceModalHost.jsx';

const TYPE_META = {
  bin: { label: 'Ô vị trí', color: 'blue' },
  rack: { label: 'Kệ kho', color: 'cyan' },
  item: { label: 'Mặt hàng', color: 'green' },
  lot: { label: 'Lô hàng', color: 'purple' },
  pallet: { label: 'Pallet', color: 'gold' },
  document: { label: 'Chứng từ', color: 'geekblue' },
};

const BIN_STATUS_TAG = {
  active: { label: 'Đang hoạt động', color: 'green' },
  locked: { label: 'Đang khóa', color: 'orange' },
  inactive: { label: 'Ngừng theo dõi', color: 'default' },
};

const ZONE_TYPE_LABEL = {
  receiving: 'Khu nhận hàng',
  storage: 'Khu lưu trữ',
  quarantine: 'Khu cách ly / chờ kiểm',
  shipping: 'Khu xuất hàng',
  scrap: 'Khu phế liệu',
};

const LOT_STATUS_TAG = {
  available: { label: 'Khả dụng', color: 'green' },
  quarantine: { label: 'Cách ly / Chờ QC', color: 'orange' },
  locked: { label: 'Đang khóa', color: 'red' },
  expired: { label: 'Hết hạn', color: 'red' },
};

const QC_STATUS_TAG = {
  pending: { label: 'Chờ kiểm tra QC', color: 'orange' },
  passed: { label: 'QC Đạt', color: 'green' },
  failed: { label: 'QC Không đạt', color: 'red' },
};

const DOC_STATUS_TAG = {
  draft: { label: 'Nháp', color: 'default' },
  pending_l1: { label: 'Chờ duyệt cấp 1', color: 'gold' },
  pending_l2: { label: 'Chờ duyệt cấp 2', color: 'orange' },
  posted: { label: 'Đã ghi sổ', color: 'green' },
  approved: { label: 'Đã duyệt', color: 'green' },
  closed: { label: 'Đã đóng', color: 'blue' },
  counting: { label: 'Đang kiểm kê', color: 'processing' },
  cancelled: { label: 'Đã hủy', color: 'red' },
};

const DOC_APPROVE_FN = {
  NK: 'INV_RECEIPT',
  XK: 'INV_ISSUE',
  CK: 'INV_TRANSFER',
  LR: 'INV_ASSEMBLY',
  DK: 'OPENING_BALANCE',
  DMH: 'PURCHASE_ORDER',
  DBH: 'SALES_ORDER',
  LSX: 'PRODUCTION_ORDER',
  KK: 'STOCKTAKE',
};

const SOURCE_LABEL = {
  webcam: 'Camera',
  image: 'Từ ảnh',
  usb: 'Máy quét USB',
  manual: 'Nhập tay',
};

/**
 * Hộp thoại quét mã QR 2 chế độ dùng chung (GĐ10):
 * - Chế độ 1 (Chính): Quét bằng Webcam máy tính/laptop (tự dừng & giải phóng camera sạch).
 * - Chế độ 2 (Dự phòng): Quét trực tiếp từ tệp ảnh (.png, .jpg, .jpeg, .webp) bằng Html5Qrcode.scanFile.
 * - Mở rộng tương thích: ô nhập đầu modal nhận máy quét USB (Enter) hoặc gõ/dán thủ công.
 */
export default function QrScannerModal({
  open,
  onClose,
  mode = 'lookup', // 'lookup' | 'pick'
  contextType = 'lookup',
  contextId = null,
  title = 'Quét mã QR',
  hint = 'Quét bằng camera, chọn ảnh tem QR hoặc nhập mã cần tra cứu.',
  onResolved = null,
}) {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const { can } = useCan();
  const { openReference } = useReferenceModal();

  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const webcamRegionId = `qr-webcam-${uid}`;
  const fileRegionId = `qr-file-${uid}`;

  const scannerRef = useRef(null);
  const runningRef = useRef(false);
  const openRef = useRef(open);
  const handlingDecodeRef = useRef(false);
  const keystrokeTimesRef = useRef([]);

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  const [activeTab, setActiveTab] = useState('webcam');
  const [cameras, setCameras] = useState([]);
  const [selectedCameraId, setSelectedCameraId] = useState(null);
  const [cameraBusy, setCameraBusy] = useState(false);
  const [cameraRunning, setCameraRunning] = useState(false);
  const [cameraError, setCameraError] = useState('');

  const [manualCode, setManualCode] = useState('');
  const [resolving, setResolving] = useState(false);
  const [resolveError, setResolveError] = useState('');
  const [result, setResult] = useState(null);

  const [imagePreviewUrl, setImagePreviewUrl] = useState('');
  const [imageDecodedText, setImageDecodedText] = useState('');
  const [imageBusy, setImageBusy] = useState(false);

  const stopWebcam = useCallback(async () => {
    const inst = scannerRef.current;
    if (!inst) {
      runningRef.current = false;
      setCameraRunning(false);
      return;
    }
    try {
      if (runningRef.current) {
        await inst.stop();
      }
    } catch {
      // Bỏ qua nếu luồng đã dừng
    }
    try {
      await inst.clear();
    } catch {
      // Bỏ qua lỗi dọn DOM
    }
    scannerRef.current = null;
    runningRef.current = false;
    setCameraRunning(false);
  }, []);

  const performResolve = useCallback(
    async (rawText, source) => {
      const code = String(rawText ?? '').trim();
      if (!code) return;
      setResolving(true);
      setResolveError('');
      try {
        const data = await qrApi.resolve(code, { source, contextType, contextId: contextId ?? undefined });
        setResult(data);
        setManualCode(data.normalizedCode || code);
        if (data.warnings?.length) {
          message.warning(`${data.title}: ${data.warnings.join(' ')}`);
        } else {
          message.success(`Đã nhận diện (${SOURCE_LABEL[source] ?? source}): ${data.title}`);
        }
      } catch (err) {
        setResult(null);
        setResolveError(err?.message || 'Không giải mã được mã QR.');
      } finally {
        setResolving(false);
      }
    },
    [contextId, contextType, message],
  );

  const startWebcam = useCallback(
    async (preferredCameraId = null) => {
      setCameraError('');
      setCameraBusy(true);
      try {
        await stopWebcam();
        let list = cameras;
        if (!list.length) {
          list = await Html5Qrcode.getCameras();
          setCameras(list);
        }
        if (!list.length) {
          setCameraError('Không tìm thấy Webcam trên máy tính này. Hãy chuyển sang tab "Quét từ tệp ảnh QR".');
          return;
        }
        const camId = preferredCameraId || selectedCameraId || list[0].id;
        setSelectedCameraId(camId);

        const inst = new Html5Qrcode(webcamRegionId);
        scannerRef.current = inst;
        handlingDecodeRef.current = false;

        await inst.start(
          camId,
          {
            fps: 10,
            qrbox: (vw, vh) => {
              const s = Math.max(150, Math.min(250, Math.floor(Math.min(vw, vh) * 0.7)));
              return { width: s, height: s };
            },
          },
          async (decodedText) => {
            if (handlingDecodeRef.current) return;
            handlingDecodeRef.current = true;
            await stopWebcam();
            await performResolve(decodedText, 'webcam');
          },
          () => {
            // Bỏ qua từng khung hình chưa có mã QR
          },
        );
        runningRef.current = true;
        if (!openRef.current) {
          await stopWebcam();
          return;
        }
        setCameraRunning(true);
      } catch (err) {
        await stopWebcam();
        const msg = String(err?.message || err || '');
        if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('notallowed')) {
          setCameraError('Trình duyệt chưa cấp quyền Webcam. Hãy cho phép camera hoặc chuyển sang tab "Quét từ tệp ảnh QR".');
        } else {
          setCameraError(`Không mở được Webcam (${msg || 'thiết bị không khả dụng'}). Bạn có thể dùng tab "Quét từ tệp ảnh QR".`);
        }
      } finally {
        setCameraBusy(false);
      }
    },
    [cameras, performResolve, selectedCameraId, stopWebcam, webcamRegionId],
  );

  // Tự giải phóng camera sạch sẽ khi đóng modal, chuyển tab hoặc unmount
  useEffect(() => {
    if (!open) {
      stopWebcam();
      setResolveError('');
      setCameraError('');
      setResult(null);
      setImageDecodedText('');
      if (imagePreviewUrl) {
        URL.revokeObjectURL(imagePreviewUrl);
        setImagePreviewUrl('');
      }
      return;
    }
    if (activeTab !== 'webcam') {
      stopWebcam();
    }
  }, [open, activeTab, stopWebcam]);

  useEffect(() => () => {
    stopWebcam();
  }, [stopWebcam]);

  const handleDecodeImageFile = async (file) => {
    setResolveError('');
    setImageDecodedText('');
    setResult(null);
    setImageBusy(true);
    if (imagePreviewUrl) URL.revokeObjectURL(imagePreviewUrl);
    const preview = URL.createObjectURL(file);
    setImagePreviewUrl(preview);

    const fileScanner = new Html5Qrcode(fileRegionId);
    try {
      const decoded = await fileScanner.scanFile(file, false);
      setImageDecodedText(decoded);
      await performResolve(decoded, 'image');
    } catch {
      setResolveError('Không tìm thấy mã QR hợp lệ trong tệp ảnh này. Hãy chọn ảnh PNG/JPG rõ nét chứa mã QR.');
    } finally {
      try {
        fileScanner.clear();
      } catch {
        // bỏ qua
      }
      setImageBusy(false);
    }
    return false;
  };

  const handleManualSubmit = () => {
    const times = keystrokeTimesRef.current;
    // Máy quét QR cầm tay USB gõ rất nhanh (< 40ms/ký tự liên tiếp)
    let source = 'manual';
    if (times.length >= 6) {
      const avgGap = (times[times.length - 1] - times[0]) / (times.length - 1);
      if (avgGap < 45) source = 'usb';
    }
    keystrokeTimesRef.current = [];
    performResolve(manualCode, source);
  };

  const handleOpenTarget = () => {
    if (!result) return;
    if (mode === 'pick' && onResolved) {
      onResolved(result);
      onClose?.();
      return;
    }
    if (result.type === 'document' && result.detail?.docKind) {
      onClose?.();
      openReference({ type: result.detail.docKind, id: result.id, canOpen: true });
      return;
    }
    if (result.route) {
      onClose?.();
      navigate(result.route);
    }
  };

  const meta = result ? TYPE_META[result.type] ?? { label: result.type, color: 'default' } : null;

  // Các nút nghiệp vụ chỉ hiện khi người dùng có đúng quyền và đối tượng ở đúng bước xử lý
  const canInspectLotQc =
    mode === 'lookup' &&
    result?.type === 'lot' &&
    result.detail?.qc?.status === 'pending' &&
    can('LOT_QUALITY', 'approve');
  const canReviewPendingDoc =
    mode === 'lookup' &&
    result?.type === 'document' &&
    ['pending_l1', 'pending_l2'].includes(result.detail?.status) &&
    can(DOC_APPROVE_FN[result.detail?.docKind] ?? 'INV_RECEIPT', 'approve');

  return (
    <Modal
      open={open}
      onCancel={async () => {
        await stopWebcam();
        onClose?.();
      }}
      title={
        <Space>
          <QrcodeOutlined />
          <span>{title}</span>
        </Space>
      }
      width={680}
      footer={
        <Space wrap>
          <Button
            onClick={async () => {
              await stopWebcam();
              onClose?.();
            }}
          >
            Đóng
          </Button>
          {canInspectLotQc && (
            <Button
              onClick={async () => {
                await stopWebcam();
                onClose?.();
                navigate('/catalog/incoming-quality');
              }}
            >
              Kiểm tra QC lô
            </Button>
          )}
          {canReviewPendingDoc && (
            <Button
              onClick={async () => {
                await stopWebcam();
                onClose?.();
                navigate('/approvals');
              }}
            >
              Đi tới chờ duyệt
            </Button>
          )}
          {result && (
            <Button type="primary" icon={<CheckCircleOutlined />} onClick={handleOpenTarget}>
              {mode === 'pick' ? 'Áp dụng vào phiếu' : result.type === 'document' ? 'Mở chứng từ' : 'Mở chi tiết'}
            </Button>
          )}
        </Space>
      }
      destroyOnClose={false}
    >
      <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
        {hint}
      </Typography.Paragraph>

      {/* Ô nhập chung: hỗ trợ máy quét QR USB cầm tay (nhấn Enter tự gửi) hoặc gõ/dán mã */}
      <Space.Compact style={{ width: '100%', marginBottom: 12 }}>
        <Input
          value={manualCode}
          onChange={(e) => {
            keystrokeTimesRef.current.push(Date.now());
            if (keystrokeTimesRef.current.length > 30) keystrokeTimesRef.current.shift();
            setManualCode(e.target.value);
          }}
          onPressEnter={handleManualSubmit}
          placeholder="Quét bằng máy USB hoặc nhập mã vị trí, vật tư, lô, số phiếu..."
          allowClear
        />
        <Button type="primary" icon={<SearchOutlined />} loading={resolving} onClick={handleManualSubmit}>
          Tra cứu
        </Button>
      </Space.Compact>

      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={[
          {
            key: 'webcam',
            label: (
              <span>
                <CameraOutlined /> Camera
              </span>
            ),
            children: (
              <div>
                <Space wrap style={{ marginBottom: 10 }}>
                  {cameras.length > 1 && (
                    <Select placeholder="Chọn camera"
                      style={{ minWidth: 240 }}
                      value={selectedCameraId}
                      options={cameras.map((c, idx) => ({ value: c.id, label: c.label || `Camera ${idx + 1}` }))}
                      onChange={(id) => {
                        setSelectedCameraId(id);
                        if (cameraRunning) startWebcam(id);
                      }}
                    />
                  )}
                  {!cameraRunning ? (
                    <Button type="primary" icon={<CameraOutlined />} loading={cameraBusy} onClick={() => startWebcam()}>
                      Bật camera
                    </Button>
                  ) : (
                    <Button danger icon={<StopOutlined />} onClick={stopWebcam}>
                      Tắt camera
                    </Button>
                  )}
                </Space>

                {cameraError && (
                  <Alert
                    type="warning"
                    showIcon
                    style={{ marginBottom: 10 }}
                    message={cameraError}
                  />
                )}

                <div
                  style={{
                    width: '100%',
                    minHeight: cameraRunning ? 280 : 120,
                    background: '#fafafa',
                    border: '1px dashed #d9d9d9',
                    borderRadius: 8,
                    overflow: 'hidden',
                    position: 'relative',
                  }}
                >
                  {/* Container dành riêng cho html5-qrcode — luôn để rỗng tuyệt đối để tránh đụng độ DOM với React */}
                  <div id={webcamRegionId} style={{ width: '100%' }} />
                  {!cameraRunning && (
                    <div style={{ padding: '36px 16px', textAlign: 'center' }}>
                      <Typography.Text type="secondary">
                        Bấm <b>Bật camera</b> rồi đưa tem QR vào khung hình. Camera sẽ tự tắt ngay khi quét xong.
                      </Typography.Text>
                    </div>
                  )}
                </div>
              </div>
            ),
          },
          {
            key: 'image',
            label: (
              <span>
                <PictureOutlined /> Chọn từ ảnh
              </span>
            ),
            children: (
              <div>
                <Upload.Dragger
                  accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
                  multiple={false}
                  showUploadList={false}
                  beforeUpload={handleDecodeImageFile}
                  disabled={imageBusy}
                >
                  <p className="ant-upload-drag-icon">
                    <UploadOutlined />
                  </p>
                  <p className="ant-upload-text">Chọn hoặc kéo thả ảnh tem QR vào đây</p>
                  <p className="ant-upload-hint">Hỗ trợ tệp PNG, JPG, WEBP</p>
                </Upload.Dragger>

                {/* Vùng DOM ẩn cho Html5Qrcode.scanFile */}
                <div id={fileRegionId} style={{ display: 'none' }} />

                {imagePreviewUrl && (
                  <div
                    style={{
                      display: 'flex',
                      gap: 12,
                      alignItems: 'center',
                      marginTop: 12,
                      padding: 10,
                      border: '1px solid #f0f0f0',
                      borderRadius: 8,
                      background: '#fafafa',
                    }}
                  >
                    <img
                      src={imagePreviewUrl}
                      alt="Ảnh tem QR đã chọn"
                      style={{ width: 72, height: 72, objectFit: 'contain', border: '1px solid #e5e7eb', borderRadius: 6, background: '#fff' }}
                    />
                    <div>
                      <Typography.Text strong>Ảnh tem đã chọn</Typography.Text>
                      {imageDecodedText && (
                        <div style={{ marginTop: 2 }}>
                          <Typography.Text type="secondary">Mã đọc được: </Typography.Text>
                          <Typography.Text code>{imageDecodedText}</Typography.Text>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ),
          },
        ]}
      />

      {resolveError && (
        <Alert type="error" showIcon style={{ marginTop: 12 }} message="Không thể nhận diện mã QR" description={resolveError} />
      )}

      {result && (
        <Card size="small" style={{ marginTop: 12, borderColor: '#91caff', background: '#f0f8ff' }}>
          <Space style={{ marginBottom: 8 }} wrap>
            <Tag color={meta.color}>{meta.label}</Tag>
            <Typography.Text strong>{result.title}</Typography.Text>
            <Tag>{SOURCE_LABEL[result.source] ?? result.source}</Tag>
          </Space>
          <Descriptions size="small" column={1}>
            <Descriptions.Item label="Mã tem">{result.normalizedCode}</Descriptions.Item>

            {result.type === 'bin' && (
              <>
                <Descriptions.Item label="Trạng thái ô">
                  <Space size={6} wrap>
                    <Tag color={BIN_STATUS_TAG[result.detail?.status]?.color ?? 'default'}>
                      {BIN_STATUS_TAG[result.detail?.status]?.label ?? result.detail?.status ?? '—'}
                    </Tag>
                    {result.detail?.zoneType && (
                      <Typography.Text type="secondary">
                        {ZONE_TYPE_LABEL[result.detail.zoneType] ?? result.detail.zoneType}
                      </Typography.Text>
                    )}
                  </Space>
                </Descriptions.Item>
                <Descriptions.Item label="Vị trí">{result.subtitle}</Descriptions.Item>
                <Descriptions.Item label="Sức chứa">
                  {result.detail?.capacity
                    ? `${result.detail.capacity.qty} ${result.detail.capacity.unit}`
                    : 'Chưa khai báo giới hạn'}
                  {' · '}
                  {result.detail?.allowMixedItems ? 'Cho phép trộn mặt hàng' : 'Không trộn mặt hàng'}
                </Descriptions.Item>
                <Descriptions.Item label="Tồn theo hàng / lô">
                  {result.detail?.stock?.length ? (
                    <Space direction="vertical" size={2}>
                      {result.detail.stock.map((s, idx) => (
                        <span key={`${s.itemId}-${s.lotId ?? idx}`}>
                          <b>{s.itemCode}</b>
                          {s.lotNo ? ` · Lô ${s.lotNo}` : ''}
                          {s.expDate ? ` (HSD ${s.expDate})` : ''}: {s.qty} {s.unitCode}
                        </span>
                      ))}
                    </Space>
                  ) : (
                    'Ô đang trống'
                  )}
                </Descriptions.Item>
                <Descriptions.Item label="Chứng từ gần nhất">
                  {result.detail?.latestDocument ? (
                    <Space size={6}>
                      <Button
                        type="link"
                        size="small"
                        style={{ padding: 0, height: 'auto' }}
                        onClick={() => {
                          onClose?.();
                          openReference({
                            type: result.detail.latestDocument.docKind,
                            id: result.detail.latestDocument.docId,
                            canOpen: true,
                          });
                        }}
                      >
                        {result.detail.latestDocument.docNo}
                      </Button>
                      <Typography.Text type="secondary">
                        ({result.detail.latestDocument.postingDate})
                      </Typography.Text>
                    </Space>
                  ) : (
                    'Chưa có phát sinh ghi sổ'
                  )}
                </Descriptions.Item>
              </>
            )}

            {result.type === 'rack' && (
              <>
                <Descriptions.Item label="Trạng thái kệ">
                  <Tag color={BIN_STATUS_TAG[result.detail?.status]?.color ?? 'default'}>
                    {BIN_STATUS_TAG[result.detail?.status]?.label ?? result.detail?.status ?? '—'}
                  </Tag>
                </Descriptions.Item>
                <Descriptions.Item label="Vị trí">{result.subtitle}</Descriptions.Item>
                <Descriptions.Item label="Số ô hoạt động">{result.detail?.binCount ?? 0} ô</Descriptions.Item>
              </>
            )}

            {result.type === 'item' && (
              <>
                <Descriptions.Item label="Trạng thái">
                  <Tag color={result.detail?.status === 'active' ? 'green' : 'default'}>
                    {result.detail?.status === 'active' ? 'Đang theo dõi' : 'Ngừng theo dõi'}
                  </Tag>
                </Descriptions.Item>
                <Descriptions.Item label="Quy cách quản lý">
                  ĐVT: <b>{result.detail?.baseUnitCode}</b>
                  {result.detail?.groupName ? ` · Nhóm: ${result.detail.groupName}` : ''}
                  {result.detail?.lotTracked ? ' · Quản lý lô / HSD' : ''}
                  {result.detail?.incomingQuality ? ' · Kiểm tra QC đầu vào' : ''}
                </Descriptions.Item>
                <Descriptions.Item label="Tồn theo kho">
                  {result.detail?.byWarehouse?.length
                    ? result.detail.byWarehouse.map((w) => `${w.warehouseCode}: ${w.qty} ${result.detail.baseUnitCode}`).join(' · ')
                    : `0 ${result.detail?.baseUnitCode ?? ''}`}
                </Descriptions.Item>
              </>
            )}

            {result.type === 'lot' && (
              <>
                <Descriptions.Item label="Mặt hàng">
                  {result.detail?.itemCode} – {result.detail?.itemName}
                </Descriptions.Item>
                <Descriptions.Item label="Trạng thái lô">
                  <Tag color={LOT_STATUS_TAG[result.detail?.status]?.color ?? 'default'}>
                    {LOT_STATUS_TAG[result.detail?.status]?.label ?? result.detail?.status ?? '—'}
                  </Tag>
                </Descriptions.Item>
                <Descriptions.Item label="Trạng thái QC">
                  {result.detail?.qc ? (
                    <Space size={6} wrap>
                      <Tag color={QC_STATUS_TAG[result.detail.qc.status]?.color ?? 'default'}>
                        {QC_STATUS_TAG[result.detail.qc.status]?.label ?? result.detail.qc.status}
                      </Tag>
                      {result.detail.qc.evidenceRef && (
                        <Typography.Text type="secondary">Hồ sơ: {result.detail.qc.evidenceRef}</Typography.Text>
                      )}
                      {result.detail.qc.receiptDocNo && (
                        <Typography.Text type="secondary">({result.detail.qc.receiptDocNo})</Typography.Text>
                      )}
                    </Space>
                  ) : result.detail?.incomingQuality ? (
                    <Tag color="orange">Chờ lập hồ sơ QC</Tag>
                  ) : (
                    'Không yêu cầu QC đầu vào'
                  )}
                </Descriptions.Item>
                {(result.detail?.expDate || result.detail?.mfgDate || result.detail?.lotTracked) && (
                  <Descriptions.Item label="Hạn sử dụng">
                    <Typography.Text type={result.detail?.isExpired ? 'danger' : undefined} strong={result.detail?.isExpired}>
                      {result.detail?.expDate || 'Không có hạn dùng'}
                    </Typography.Text>
                    {result.detail?.mfgDate ? ` (NSX: ${result.detail.mfgDate})` : ''}
                  </Descriptions.Item>
                )}
                <Descriptions.Item label="Tồn theo vị trí">
                  {result.detail?.bins?.length
                    ? result.detail.bins
                        .map((b) => `${b.warehouseCode}/${b.binCode}: ${b.qty} ${result.detail.baseUnitCode}`)
                        .join(' · ')
                    : `0 ${result.detail?.baseUnitCode ?? ''}`}
                </Descriptions.Item>
              </>
            )}

            {result.type === 'pallet' && (
              <Descriptions.Item label="Hàng / lô trên pallet">
                {result.detail?.items?.length
                  ? result.detail.items.map((it) => `${it.itemCode}${it.lotNo ? ` (lô ${it.lotNo})` : ''}: ${it.qty}`).join(' · ')
                  : 'Chưa có dữ liệu hàng trên pallet'}
              </Descriptions.Item>
            )}

            {result.type === 'document' && (
              <>
                <Descriptions.Item label="Trạng thái">
                  <Tag color={DOC_STATUS_TAG[result.detail?.status]?.color ?? 'default'}>
                    {DOC_STATUS_TAG[result.detail?.status]?.label ?? result.detail?.status ?? '—'}
                  </Tag>
                </Descriptions.Item>
                <Descriptions.Item label="Thông tin">
                  {result.detail?.warehouseCode
                    ? `Kho ${result.detail.warehouseCode}${result.detail.destWarehouseCode ? ` → ${result.detail.destWarehouseCode}` : ''} · Ngày ${result.detail.postingDate ?? result.detail.docDate}`
                    : result.subtitle}
                </Descriptions.Item>
                <Descriptions.Item label="Chứng từ nguồn">
                  {result.detail?.sourceDocument ? (
                    <Button
                      type="link"
                      size="small"
                      style={{ padding: 0, height: 'auto' }}
                      onClick={() => {
                        onClose?.();
                        openReference({
                          type: result.detail.sourceDocument.docKind,
                          id: result.detail.sourceDocument.docId,
                          canOpen: true,
                        });
                      }}
                    >
                      {result.detail.sourceDocument.docNo}
                    </Button>
                  ) : (
                    'Không liên kết chứng từ nguồn'
                  )}
                </Descriptions.Item>
              </>
            )}
          </Descriptions>
          {result.warnings?.length > 0 && (
            <Alert type="warning" showIcon style={{ marginTop: 8 }} message={result.warnings.join(' ')} />
          )}
        </Card>
      )}
    </Modal>
  );
}
