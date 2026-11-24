import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Alert, Button } from 'antd';
import { UploadOutlined } from '@ant-design/icons';
import { ImportModal } from '../../components/catalog.jsx';
import { useCan } from '../../auth/usePermission.js';
import InventoryDocTab from '../warehouse/InventoryDocTab.jsx';

/** MH26 – Số dư ban đầu (loại DK): nhập tay hoặc từ Excel, duyệt 2 cấp theo cấu hình duyệt. */
export default function OpeningBalancePage() {
  const { can } = useCan();
  const qc = useQueryClient();
  const [importOpen, setImportOpen] = useState(false);

  return (
    <>
      <InventoryDocTab
        docType="DK"
        headerAlert={
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 16 }}
            message="Số dư đầu kỳ theo kho, ô, mặt hàng, lô. Lưu ý: người duyệt cấp 1 và cấp 2 của Số dư đầu kỳ đang để trống theo SRS; vào Quản trị hệ thống → Cấu hình duyệt để thiết lập vai trò duyệt trước khi duyệt ghi sổ."
          />
        }
        extraActions={
          can('OPENING_BALANCE', 'import') && (
            <Button icon={<UploadOutlined />} onClick={() => setImportOpen(true)}>
              Nhập từ Excel
            </Button>
          )
        }
      />
      <ImportModal
        template="opening-balance"
        title="Nhập số dư đầu kỳ từ Excel"
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onDone={() => qc.invalidateQueries({ queryKey: ['inv-docs'] })}
      />
    </>
  );
}
