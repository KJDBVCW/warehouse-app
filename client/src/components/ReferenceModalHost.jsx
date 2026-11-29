import { createContext, useCallback, useContext, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Descriptions, Modal, Space, Spin, Tag, Typography } from 'antd';
import { documentApi, inventoryApi } from '../api/inventory.js';
import { useCan } from '../auth/usePermission.js';
import { DocumentExtraFields, useDocumentExtraFields } from './DocumentExtraFields.jsx';
import { fmtQty } from './catalog.jsx';
import InventoryDocModal from '../modules/warehouse/InventoryDocModal.jsx';
import PurchaseOrderModal from '../modules/purchasing/PurchaseOrderModal.jsx';
import SalesOrderModal from '../modules/sales/SalesOrderModal.jsx';
import InvoiceModal from '../modules/invoices/InvoiceModal.jsx';
import ProductionOrderModal from '../modules/warehouse/ProductionOrderModal.jsx';
import StocktakeModal from '../modules/warehouse/StocktakeModal.jsx';
import ReferenceLinks from './ReferenceLinks.jsx';

const ReferenceModalContext = createContext({
  openReference: () => {},
});

export function useReferenceModal() {
  return useContext(ReferenceModalContext);
}

const DISC_STATUS = {
  pending: { label: 'Chờ xử lý', color: 'red' },
  in_progress: { label: 'Đang xử lý', color: 'orange' },
  resolved: { label: 'Đã xử lý', color: 'green' },
};

const RESOLUTION_LABELS = {
  transfer_loss: 'Xuất hao hụt chuyển kho',
  return_transfer: 'Chuyển kho ngược trả kho đi',
  supplement_transfer: 'Chuyển kho bổ sung phần thừa',
  return_surplus_physical: 'Trả hàng thừa ngoài sổ',
};

function DiscrepancyDetailModal({ discrepancyId, open, onClose }) {
  const { can } = useCan();
  const { message } = App.useApp();
  const fields = useDocumentExtraFields('BBCL', discrepancyId, open);
  const [saving, setSaving] = useState(false);
  const q = useQuery({
    queryKey: ['transfer-discrepancy', discrepancyId],
    queryFn: () => inventoryApi.getDiscrepancy(discrepancyId),
    enabled: open && !!discrepancyId,
  });
  const d = q.data;
  const st = d ? DISC_STATUS[d.status] ?? { label: d.status, color: 'default' } : null;
  const editable = Boolean(d && d.status !== 'resolved' && can('INV_TRANSFER', 'update'));
  const saveFields = async () => {
    setSaving(true);
    try {
      await documentApi.saveDiscrepancyFields(discrepancyId, fields.payload);
      fields.saved();
      message.success('Đã lưu thông tin bổ sung.');
    } catch (error) {
      message.error(error.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width={720}
      destroyOnClose
      title={
        <Space>
          <span>Biên bản chênh lệch chuyển kho {d?.docNo ?? ''}</span>
          {st && <Tag color={st.color}>{st.label}</Tag>}
        </Space>
      }
    >
      {q.isLoading ? (
        <Spin />
      ) : d ? (
        <Descriptions bordered size="small" column={2}>
          <Descriptions.Item label="Số biên bản">
            <Typography.Text strong>{d.docNo}</Typography.Text>
          </Descriptions.Item>
          <Descriptions.Item label="Ngày phiếu CK">{d.transferPostingDate || d.transferDocDate}</Descriptions.Item>
          <Descriptions.Item label="Kho đi / Ô đi">
            {d.fromWarehouseCode} ({d.fromBinCode})
          </Descriptions.Item>
          <Descriptions.Item label="Kho đến / Ô đến">
            {d.toWarehouseCode} {d.toBinCode ? `(${d.toBinCode})` : ''}
          </Descriptions.Item>
          <Descriptions.Item label="Mặt hàng" span={2}>
            {d.itemCode} – {d.itemName} {d.lotNo ? `[Lô: ${d.lotNo}]` : ''}
          </Descriptions.Item>
          <Descriptions.Item label="SL xuất đi">
            {fmtQty(d.shippedBaseQty)} {d.baseUnitCode}
          </Descriptions.Item>
          <Descriptions.Item label="SL thực nhận">
            {fmtQty(d.receivedBaseQty)} {d.baseUnitCode}
          </Descriptions.Item>
          <Descriptions.Item label="Chênh lệch">
            <Typography.Text strong type={d.diffBaseQty < 0 ? 'danger' : 'warning'}>
              {d.diffBaseQty > 0 ? `+${fmtQty(d.diffBaseQty)}` : fmtQty(d.diffBaseQty)} {d.baseUnitCode}
            </Typography.Text>
          </Descriptions.Item>
          <Descriptions.Item label="Hướng xử lý">
            {d.resolutionType ? RESOLUTION_LABELS[d.resolutionType] ?? d.resolutionType : 'Chưa xử lý'}
          </Descriptions.Item>
          {d.resolutionNote && (
            <Descriptions.Item label="Ghi chú xử lý" span={2}>
              {d.resolutionNote}
            </Descriptions.Item>
          )}
          <Descriptions.Item label="Tham chiếu" span={2}>
            <ReferenceLinks references={d.references} maxVisible={10} />
          </Descriptions.Item>
        </Descriptions>
      ) : null}
      {d && <DocumentExtraFields fields={fields} disabled={!editable}
        action={editable && <Button size="small" loading={saving} disabled={!fields.payload} onClick={saveFields}>Lưu thông tin</Button>} />}
    </Modal>
  );
}

let stackSeq = 1;

/**
 * Host mở chứng từ tham chiếu xếp chồng (GĐ6C B2):
 * Bấm vào mã chứng từ tham chiếu từ bất kỳ bảng danh sách hoặc modal nào sẽ mở modal chứng từ đích
 * xếp chồng lên trên; đóng modal trên quay lại đúng modal trước đó.
 */
export function ReferenceModalHostProvider({ children }) {
  const qc = useQueryClient();
  const [stack, setStack] = useState([]);

  const openReference = useCallback((ref) => {
    if (!ref || !ref.canOpen || !ref.id || !ref.type) return;
    setStack((prev) => [
      ...prev,
      {
        key: `ref-${stackSeq++}`,
        type: String(ref.type).toUpperCase(),
        id: ref.id,
        viewMode: ref.viewMode ?? 'warehouse',
      },
    ]);
  }, []);

  const closeByKey = useCallback((key) => {
    setStack((prev) => prev.filter((item) => item.key !== key));
  }, []);

  const invalidateRelated = useCallback(() => {
    qc.invalidateQueries({ queryKey: ['inv-docs'] });
    qc.invalidateQueries({ queryKey: ['purchase-orders'] });
    qc.invalidateQueries({ queryKey: ['sales-orders'] });
    qc.invalidateQueries({ queryKey: ['invoices'] });
    qc.invalidateQueries({ queryKey: ['production-orders'] });
    qc.invalidateQueries({ queryKey: ['stocktakes'] });
    qc.invalidateQueries({ queryKey: ['transfer-discrepancies'] });
    qc.invalidateQueries({ queryKey: ['doc-references'] });
  }, [qc]);

  return (
    <ReferenceModalContext.Provider value={{ openReference }}>
      {children}
      {stack.map((item) => {
        const onClose = () => closeByKey(item.key);
        if (['NK', 'XK', 'CK', 'LR', 'DK'].includes(item.type)) {
          return (
            <InventoryDocModal
              key={item.key}
              docType={item.type}
              docId={item.id}
              viewMode={item.viewMode}
              open
              onClose={onClose}
              onChanged={invalidateRelated}
            />
          );
        }
        if (item.type === 'DMH') {
          return (
            <PurchaseOrderModal
              key={item.key}
              orderId={item.id}
              open
              onClose={onClose}
              onChanged={invalidateRelated}
            />
          );
        }
        if (item.type === 'DBH') {
          return (
            <SalesOrderModal
              key={item.key}
              orderId={item.id}
              open
              onClose={onClose}
              onChanged={invalidateRelated}
            />
          );
        }
        if (item.type === 'HD') {
          return (
            <InvoiceModal
              key={item.key}
              invoiceId={item.id}
              open
              onClose={onClose}
              onChanged={invalidateRelated}
            />
          );
        }
        if (item.type === 'LSX') {
          return (
            <ProductionOrderModal
              key={item.key}
              orderId={item.id}
              open
              onClose={onClose}
              onChanged={invalidateRelated}
            />
          );
        }
        if (item.type === 'KK') {
          return (
            <StocktakeModal
              key={item.key}
              stocktakeId={item.id}
              open
              onClose={onClose}
              onChanged={invalidateRelated}
            />
          );
        }
        if (item.type === 'BBCL') {
          return <DiscrepancyDetailModal key={item.key} discrepancyId={item.id} open onClose={onClose} />;
        }
        return null;
      })}
    </ReferenceModalContext.Provider>
  );
}
