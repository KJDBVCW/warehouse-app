import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Modal, Space, Table, Tag, Typography, Upload } from 'antd';
import { DownloadOutlined, InboxOutlined } from '@ant-design/icons';
import { catalogApi } from '../api/catalog.js';
import { toFormErrors } from '../api/client.js';

/** Nhãn trạng thái danh mục. */
export function StatusTag({ status }) {
  if (status === 'active') return <Tag color="green">Đang dùng</Tag>;
  if (status === 'locked') return <Tag color="orange">Khóa</Tag>;
  return <Tag>Ngừng theo dõi</Tag>;
}

/** Danh sách tra cứu dùng chung. */
export const useUnits = () => useQuery({ queryKey: ['units'], queryFn: () => catalogApi.units() });
export const useGroups = () => useQuery({ queryKey: ['item-groups'], queryFn: catalogApi.groups });
export const useWarehouses = () => useQuery({ queryKey: ['warehouses'], queryFn: () => catalogApi.warehouses() });

export const activeOptions = (rows, label = (r) => `${r.code} – ${r.name}`) =>
  (rows ?? []).filter((r) => r.status === 'active').map((r) => ({ value: r.id, label: label(r) }));

/** Hỏi trước khi ngừng theo dõi, rồi gọi API. */
export function useStatusToggle(onDone) {
  const { message, modal } = App.useApp();
  return (api, row, name) => {
    const deactivating = row.status === 'active';
    modal.confirm({
      title: deactivating ? `Ngừng theo dõi ${name}?` : `Dùng lại ${name}?`,
      content: deactivating ? 'Danh mục không bị xóa, chỉ không chọn được ở các phiếu mới. Có thể dùng lại sau.' : undefined,
      okText: deactivating ? 'Ngừng theo dõi' : 'Dùng lại',
      cancelText: 'Hủy',
      onOk: async () => {
        try {
          await (deactivating ? api.deactivate(row.id) : api.activate(row.id));
          message.success('Đã cập nhật.');
          onDone?.();
        } catch (err) {
          message.error(err.message);
        }
      },
    });
  };
}

/** Hộp thoại nhập Excel 2 bước: kiểm tra rồi ghi. */
export function ImportModal({ template, title, open, onClose, onDone }) {
  const { message } = App.useApp();
  const [file, setFile] = useState(null);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setFile(null);
    setResult(null);
  };
  const close = () => {
    reset();
    onClose();
  };

  const validate = async (f) => {
    setFile(f);
    setResult(null);
    setBusy(true);
    try {
      setResult(await catalogApi.importValidate(template, f));
    } catch (err) {
      message.error(err.message);
      setFile(null);
    } finally {
      setBusy(false);
    }
    return false;
  };

  const commit = async () => {
    setBusy(true);
    try {
      const r = await catalogApi.importCommit(template, file);
      message.success(`Đã nhập ${r.imported} dòng.`);
      onDone?.();
      close();
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const okToCommit = result && result.errorCount === 0;

  return (
    <Modal
      open={open}
      title={title}
      width={760}
      onCancel={close}
      footer={
        <Space>
          <Button icon={<DownloadOutlined />} onClick={() => catalogApi.importSample(template).catch((e) => message.error(e.message))}>
            Tải file mẫu
          </Button>
          <Button onClick={close}>Đóng</Button>
          <Button type="primary" disabled={!okToCommit} loading={busy} onClick={commit}>
            {result ? `Nhập ${result.totalRows} dòng` : 'Nhập'}
          </Button>
        </Space>
      }
    >
      <Upload.Dragger accept=".xlsx" maxCount={1} showUploadList={false} beforeUpload={validate} disabled={busy}>
        <p className="ant-upload-drag-icon">
          <InboxOutlined />
        </p>
        <p>{file ? file.name : 'Kéo thả hoặc bấm để chọn file .xlsx theo mẫu'}</p>
        <Typography.Text type="secondary">Bước 1: hệ thống kiểm tra từng dòng. Bước 2: nếu không còn lỗi thì bấm Nhập để ghi tất cả.</Typography.Text>
      </Upload.Dragger>
      {result && (
        <div style={{ marginTop: 16 }}>
          {okToCommit ? (
            <Alert type="success" showIcon message={`${result.totalRows} dòng hợp lệ, sẵn sàng nhập.`} />
          ) : (
            <>
              <Alert
                type="error"
                showIcon
                style={{ marginBottom: 12 }}
                message={`${result.totalRows} dòng, có ${result.errorCount} lỗi. Sửa file rồi chọn lại. Chưa có dòng nào được ghi.`}
              />
              <Table
                size="small"
                rowKey={(r, i) => `${r.row}-${i}`}
                dataSource={result.errors}
                pagination={{ pageSize: 8 }}
                columns={[
                  { title: 'Dòng', dataIndex: 'row', width: 70 },
                  { title: 'Cột', dataIndex: 'field', width: 180 },
                  { title: 'Lỗi', dataIndex: 'message' },
                ]}
              />
            </>
          )}
        </div>
      )}
    </Modal>
  );
}

export const fmtQty = (v) => (v === null || v === undefined ? '' : Number(v).toLocaleString('vi-VN', { maximumFractionDigits: 3 }));

/** Lưu form chung: gọi API, báo lỗi theo trường, đóng hộp thoại khi xong. */
export function useSave(form, onSaved, onClose) {
  const { message } = App.useApp();
  const [saving, setSaving] = useState(false);
  const run = async (fn) => {
    const values = await form.validateFields().catch(() => null);
    if (!values) return;
    setSaving(true);
    try {
      const r = await fn(values);
      message.success('Đã lưu.');
      onSaved?.(r);
      onClose?.();
      return r;
    } catch (err) {
      const fe = toFormErrors(err);
      if (fe.length) form.setFields(fe);
      else message.error(err.message);
      return null;
    } finally {
      setSaving(false);
    }
  };
  return [saving, run];
}
