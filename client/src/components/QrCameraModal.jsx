import { useEffect, useId, useRef, useState } from 'react';
import { Alert, Button, Input, Modal, Space, Typography } from 'antd';
import { CameraOutlined } from '@ant-design/icons';
import { Html5Qrcode } from 'html5-qrcode';

/**
 * Modal quét mã QR bằng camera (dùng `html5-qrcode` cho máy tính bảng / điện thoại)
 * kèm ô nhập dự phòng cho máy quét USB hoặc gõ tay.
 */
export default function QrCameraModal({ open, title = 'Quét mã QR bằng camera', onScanned, onClose }) {
  const domId = useId().replace(/:/g, '_');
  const scannerRef = useRef(null);
  const [camError, setCamError] = useState(null);
  const [manual, setManual] = useState('');

  useEffect(() => {
    if (!open) return undefined;
    let active = true;
    setCamError(null);
    const scanner = new Html5Qrcode(`qr-cam-${domId}`);
    scannerRef.current = scanner;

    scanner
      .start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 240, height: 240 } },
        (decodedText) => {
          if (!active) return;
          active = false;
          scanner.stop().catch(() => {});
          onScanned?.(decodedText.trim());
          onClose?.();
        },
        () => {},
      )
      .catch(() => {
        if (active) {
          setCamError('Không truy cập được camera (chưa cấp quyền hoặc thiết bị không có camera). Bạn vẫn có thể quét bằng máy quét USB hoặc nhập mã bên dưới.');
        }
      });

    return () => {
      active = false;
      try {
        if (scanner.isScanning) scanner.stop().catch(() => {});
      } catch {
        // bỏ qua lỗi dừng camera
      }
    };
  }, [open, domId, onScanned, onClose]);

  const submitManual = () => {
    const val = manual.trim();
    if (!val) return;
    setManual('');
    onScanned?.(val);
    onClose?.();
  };

  return (
    <Modal
      open={open}
      title={
        <Space>
          <CameraOutlined />
          <span>{title}</span>
        </Space>
      }
      footer={<Button onClick={onClose}>Đóng</Button>}
      onCancel={onClose}
      destroyOnClose
      width={440}
    >
      <Space direction="vertical" style={{ width: '100%' }} size={12}>
        {camError && <Alert type="warning" showIcon message={camError} />}
        <div
          id={`qr-cam-${domId}`}
          style={{ width: '100%', minHeight: camError ? 0 : 260, background: '#111', borderRadius: 8, overflow: 'hidden' }}
        />
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          Định dạng chuẩn: <code>LOC:KHO/Ô</code>, <code>RCK:KHO/KỆ</code>, <code>ITM:MÃ_HÀNG</code>, <code>LOT:MÃ_HÀNG/SỐ_LÔ</code>, <code>DOC:SỐ_PHIẾU</code>
        </Typography.Text>
        <Input.Search
          value={manual}
          onChange={(e) => setManual(e.target.value)}
          onSearch={submitManual}
          placeholder="Hoặc quét USB / nhập mã QR rồi Enter..."
          enterButton="Xác nhận"
          autoFocus
        />
      </Space>
    </Modal>
  );
}
