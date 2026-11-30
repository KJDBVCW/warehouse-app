import { Button, Drawer, Space } from 'antd';

export default function SettingsDrawer({
  children, open, title, width = 'min(650px, 100vw)', onClose, busy = false,
  closeLabel = 'Hủy', saveLabel = 'Lưu thay đổi', onSave, footerActions, ...drawerProps
}) {
  const close = () => { if (!busy) onClose(); };

  return (
    <Drawer {...drawerProps} open={open} title={title} width={width} onClose={close}
      footer={<Space wrap style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <Button disabled={busy} onClick={close}>{closeLabel}</Button>
        {footerActions}
        {onSave && <Button type="primary" loading={busy} onClick={onSave}>{saveLabel}</Button>}
      </Space>}>
      {children}
    </Drawer>
  );
}
