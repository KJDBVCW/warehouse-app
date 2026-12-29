import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Alert, Button } from 'antd';
import { UploadOutlined } from '@ant-design/icons';
import { ImportModal } from '../../components/catalog.jsx';
import { useCan } from '../../auth/usePermission.js';
import InventoryDocTab from '../warehouse/InventoryDocTab.jsx';

/** MH26 – Số dư ban đầu (loại DK): nhập tay hoặc từ Excel, duyệt theo cấu hình duyệt. */
export default function OpeningBalancePage() {
  const { can } = useCan();
  const qc = useQueryClient();
  const [importOpen, setImportOpen] = useState(false);

  return (
    <>
      <InventoryDocTab
        docType="DK"
        title="Tồn kho vật tư, hàng hóa và CCDC đầu kỳ"
        headerAlert={
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 16 }}
            message="Nạp tồn đầu kỳ một lần theo kho, ô, mặt hàng, lô, số lượng và giá trị. Chốt tồn sau khi hoàn tất chứng từ kho và hàng đang vận chuyển. Với mặt hàng theo lô, chọn Khả dụng, Chờ kiểm tra chất lượng hoặc Khóa ngay trên dòng lô mới."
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
      {can('OPENING_BALANCE', 'import') && (
        <ImportModal
          template="opening-balance"
          title="Nhập số dư đầu kỳ từ Excel"
          open={importOpen}
          onClose={() => setImportOpen(false)}
          onDone={() => qc.invalidateQueries({ queryKey: ['inv-docs'] })}
        />
      )}
    </>
  );
}
