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
import { useReferenceModal } from './ReferenceModalHost.jsx';

const TYPE_META = {
  bin: { label: 'Ô vị trí', color: 'blue' },
  rack: { label: 'Kệ kho', color: 'cyan' },
  item: { label: 'Mặt hàng', color: 'green' },
  lot: { label: 'Lô hàng', color: 'purple' },
  document: { label: 'Chứng từ', color: 'geekblue' },
};

const SOURCE_LABEL = {
  webcam: 'Webcam laptop',
  image: 'Tệp ảnh QR',
  usb: 'Máy quét USB',
  manual: 'Nhập / dán mã',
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
  title = 'Quét mã QR (Webcam & Tệp ảnh)',
  hint = 'Đưa mã QR vào khung Webcam máy tính, hoặc chuyển sang tab "Tệp ảnh QR" để chọn ảnh .png/.jpg.',
  onResolved = null,
}) {
  const { message } = App.useApp();
  const navigate = useNavigate();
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
        <Space>
          <Button
            onClick={async () => {
              await stopWebcam();
              onClose?.();
            }}
          >
            Đóng
          </Button>
          {result && (
            <Button type="primary" icon={<CheckCircleOutlined />} onClick={handleOpenTarget}>
              {mode === 'pick' ? 'Áp dụng vào phiếu' : result.type === 'document' ? 'Mở chứng từ' : 'Đi tới trang chi tiết'}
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
          placeholder="Quét bằng máy USB hoặc nhập mã (VD: LOC:K-NVL/A-01-01, ITM:PP-25, DOC:NK2026-00001)..."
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
                <CameraOutlined /> Quét bằng Webcam
              </span>
            ),
            children: (
              <div>
                <Space wrap style={{ marginBottom: 10 }}>
                  {cameras.length > 1 && (
                    <Select placeholder="Chọn camera để quét QR"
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
                      Bật Webcam quét QR
                    </Button>
                  ) : (
                    <Button danger icon={<StopOutlined />} onClick={stopWebcam}>
                      Tắt Webcam
                    </Button>
                  )}
                  <Button icon={<PictureOutlined />} onClick={() => setActiveTab('image')}>
                    Dùng tệp ảnh QR
                  </Button>
                </Space>

                {cameraError && (
                  <Alert
                    type="warning"
                    showIcon
                    style={{ marginBottom: 10 }}
                    message={cameraError}
                    action={
                      <Button size="small" onClick={() => setActiveTab('image')}>
                        Chọn ảnh QR
                      </Button>
                    }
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
                        Bấm <b>"Bật Webcam quét QR"</b> rồi đưa mã QR (khổ ≥ 5×5 cm) vào khung hình. Camera sẽ tự tắt ngay khi quét xong.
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
                <PictureOutlined /> Quét từ tệp ảnh QR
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
                  <p className="ant-upload-text">Bấm chọn hoặc kéo thả tệp ảnh chứa mã QR (.png, .jpg, .webp)</p>
                  <p className="ant-upload-hint">
                    Giải mã thật trực tiếp trên trình duyệt — dùng thay thế khi PC không có webcam hoặc ảnh in bị mờ.
                  </p>
                </Upload.Dragger>

                {/* Vùng DOM ẩn cho Html5Qrcode.scanFile */}
                <div id={fileRegionId} style={{ display: 'none' }} />

                {imagePreviewUrl && (
                  <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginTop: 12 }}>
                    <img
                      src={imagePreviewUrl}
                      alt="Ảnh QR đã chọn"
                      style={{ width: 96, height: 96, objectFit: 'contain', border: '1px solid #d9d9d9', borderRadius: 6, background: '#fff' }}
                    />
                    <div>
                      <Typography.Text strong>Ảnh đã nạp</Typography.Text>
                      {imageDecodedText && (
                        <div>
                          <Typography.Text type="secondary">Chuỗi giải mã: </Typography.Text>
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
            <Descriptions.Item label="Mã chuẩn">{result.normalizedCode}</Descriptions.Item>
            <Descriptions.Item label="Thông tin">{result.subtitle}</Descriptions.Item>
            {result.type === 'bin' && (
              <Descriptions.Item label="Hàng trong ô">
                {result.detail?.stock?.length
                  ? result.detail.stock.map((s) => `${s.itemCode}${s.lotNo ? ` (lô ${s.lotNo})` : ''}: ${s.qty} ${s.unitCode}`).join('; ')
                  : 'Ô đang trống'}
              </Descriptions.Item>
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
