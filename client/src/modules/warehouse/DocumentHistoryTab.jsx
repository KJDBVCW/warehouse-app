import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Col, Collapse, Empty, Modal, Row, Spin, Table, Tag, Typography } from 'antd';
import { DownloadOutlined, EyeOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { AUDIT_ACTION_LABELS, fmtMoney, inventoryApi } from '../../api/inventory.js';
import { fmtQty } from '../../components/catalog.jsx';

/** TV7 – Màn hình "Lịch sử chứng từ" trong phiếu (chỉ đọc – TV8). */
export default function DocumentHistoryTab({ doc }) {
  const { message } = App.useApp();
  const [diffRow, setDiffRow] = useState(null);

  const histQ = useQuery({
    queryKey: ['inv-doc-history', doc?.id, doc?.version],
    queryFn: () => inventoryApi.history(doc.id),
    enabled: !!doc?.id,
  });

  if (histQ.isLoading) {
    return (
      <div style={{ textAlign: 'center', padding: 32 }}>
        <Spin />
      </div>
    );
  }

  const { timeline = [], postingSnapshots = [], archivedLedgers = [], removedAttachments = [] } = histQ.data ?? {};

  return (
    <div>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message={`Cấu hình duyệt: Cấp 1 = ${doc.approvalConfig?.level1?.roleName ?? 'Chưa cấu hình'} | Cấp 2 = ${doc.approvalConfig?.level2?.roleName ?? 'Chưa cấu hình'} | Số lần ghi sổ: ${doc.postingCount ?? 0}`}
      />

      <Typography.Title level={5} style={{ marginTop: 8 }}>
        1. Dòng thời gian thao tác ({timeline.length})
      </Typography.Title>
      <Table
        size="small"
        rowKey="id"
        pagination={{ pageSize: 15 }}
        dataSource={timeline}
        columns={[
          {
            title: 'Thời điểm',
            dataIndex: 'occurredAt',
            width: 150,
            render: (v) => dayjs(v).format('DD/MM/YYYY HH:mm:ss'),
          },
          {
            title: 'Hành động',
            dataIndex: 'action',
            width: 155,
            render: (a) => {
              const m = AUDIT_ACTION_LABELS[a] ?? { label: a, color: 'default' };
              return <Tag color={m.color}>{m.label}</Tag>;
            },
          },
          { title: 'Người thực hiện', dataIndex: 'userName', width: 150 },
          { title: 'IP', dataIndex: 'ip', width: 110, render: (v) => v ?? '' },
          { title: 'Phiên bản', dataIndex: 'version', width: 75, render: (v) => (v ? `v${v}` : '') },
          {
            title: 'Lý do / Ghi chú',
            render: (_, r) => r.comment || r.after?.fileName || r.before?.fileName || '',
          },
          {
            title: 'Chi tiết',
            width: 115,
            render: (_, r) =>
              r.before || r.after ? (
                <Button size="small" icon={<EyeOutlined />} onClick={() => setDiffRow(r)}>
                  Trước – Sau
                </Button>
              ) : null,
          },
        ]}
      />

      <Typography.Title level={5} style={{ marginTop: 18 }}>
        2. Các lần ghi sổ và ảnh chụp ({postingSnapshots.length})
      </Typography.Title>
      {postingSnapshots.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chứng từ chưa từng được ghi sổ." />
      ) : (
        <Collapse
          size="small"
          items={postingSnapshots.map((s) => ({
            key: String(s.id),
            label: (
              <span>
                <b>Lần ghi sổ #{s.postingSeq}</b> · {dayjs(s.postedAt).format('DD/MM/YYYY HH:mm:ss')} · {s.postedByName} · v
                {s.docVersion} · Ngày HT: {dayjs(s.snapshot.postingDate).format('DD/MM/YYYY')} · Tổng tiền:{' '}
                <b>{fmtMoney(s.snapshot.totalAmount)} đ</b>
              </span>
            ),
            children: (
              <Table
                size="small"
                rowKey="lineNo"
                pagination={false}
                dataSource={s.snapshot.lines ?? []}
                columns={[
                  { title: '#', dataIndex: 'lineNo', width: 45 },
                  { title: 'Mã hàng', dataIndex: 'itemCode', width: 110 },
                  { title: 'Tên hàng', dataIndex: 'itemName' },
                  { title: 'Ô', dataIndex: 'binCode', width: 100 },
                  { title: 'Lô', dataIndex: 'lotNo', width: 110, render: (v) => v ?? '' },
                  { title: 'SL', dataIndex: 'qty', width: 85, align: 'right', render: fmtQty },
                  { title: 'ĐVT', dataIndex: 'unitCode', width: 70 },
                  { title: 'SL chính', dataIndex: 'baseQty', width: 90, align: 'right', render: fmtQty },
                  { title: 'Đơn giá', dataIndex: 'unitCost', width: 100, align: 'right', render: fmtMoney },
                  { title: 'Thành tiền', dataIndex: 'amount', width: 115, align: 'right', render: fmtMoney },
                ]}
              />
            ),
          }))}
        />
      )}

      <Typography.Title level={5} style={{ marginTop: 18 }}>
        3. Các dòng sổ kho đã gỡ khi bỏ ghi sổ ({archivedLedgers.length})
      </Typography.Title>
      {archivedLedgers.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chưa có dòng sổ kho nào bị gỡ." />
      ) : (
        <Table
          size="small"
          rowKey="id"
          pagination={{ pageSize: 10 }}
          scroll={{ x: 960 }}
          dataSource={archivedLedgers}
          columns={[
            { title: 'Lần GS', dataIndex: 'postingSeq', width: 65, render: (v) => `#${v}` },
            {
              title: 'Gỡ lúc',
              dataIndex: 'unpostedAt',
              width: 145,
              render: (v) => dayjs(v).format('DD/MM/YYYY HH:mm:ss'),
            },
            { title: 'Người bỏ ghi', dataIndex: 'unpostedByName', width: 130 },
            { title: 'Lý do bỏ ghi', dataIndex: 'unpostReason', width: 180 },
            { title: 'Ngày HT', dataIndex: 'postingDate', width: 100, render: (v) => dayjs(v).format('DD/MM/YYYY') },
            { title: 'Hàng', render: (_, r) => `${r.itemCode}` },
            { title: 'Ô', dataIndex: 'binCode', width: 95 },
            { title: 'Lô', dataIndex: 'lotNo', width: 100, render: (v) => v ?? '' },
            { title: 'SL nhập', dataIndex: 'qtyIn', width: 85, align: 'right', render: (v) => (v > 0 ? fmtQty(v) : '') },
            { title: 'SL xuất', dataIndex: 'qtyOut', width: 85, align: 'right', render: (v) => (v > 0 ? fmtQty(v) : '') },
            { title: 'Đơn giá', dataIndex: 'unitCost', width: 95, align: 'right', render: fmtMoney },
          ]}
        />
      )}

      <Typography.Title level={5} style={{ marginTop: 18 }}>
        4. Tệp đính kèm đã gỡ ({removedAttachments.length})
      </Typography.Title>
      {removedAttachments.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chưa có tệp đính kèm nào bị gỡ." />
      ) : (
        <Table
          size="small"
          rowKey="id"
          pagination={false}
          dataSource={removedAttachments}
          columns={[
            { title: 'Tên tệp', dataIndex: 'originalName' },
            { title: 'Người tải lên', dataIndex: 'uploadedByName', width: 130 },
            {
              title: 'Gỡ lúc',
              dataIndex: 'removedAt',
              width: 150,
              render: (v) => dayjs(v).format('DD/MM/YYYY HH:mm:ss'),
            },
            { title: 'Người gỡ', dataIndex: 'removedByName', width: 130 },
            { title: 'Lý do gỡ', dataIndex: 'removeReason' },
            {
              title: '',
              width: 95,
              render: (_, r) => (
                <Button
                  size="small"
                  type="link"
                  icon={<DownloadOutlined />}
                  onClick={() => inventoryApi.downloadAttachment(doc.id, r.id, r.originalName).catch((e) => message.error(e.message))}
                >
                  Tải về
                </Button>
              ),
            },
          ]}
        />
      )}

      <Modal
        open={!!diffRow}
        title={
          diffRow
            ? `Chi tiết thay đổi – ${AUDIT_ACTION_LABELS[diffRow.action]?.label ?? diffRow.action} (${dayjs(diffRow.occurredAt).format('DD/MM/YYYY HH:mm:ss')})`
            : ''
        }
        width={960}
        footer={<Button onClick={() => setDiffRow(null)}>Đóng</Button>}
        onCancel={() => setDiffRow(null)}
      >
        {diffRow && (
          <Row gutter={12}>
            <Col span={12}>
              <Typography.Text strong>Trước khi thay đổi</Typography.Text>
              <pre
                style={{
                  maxHeight: 420,
                  overflow: 'auto',
                  background: '#fafafa',
                  border: '1px solid #f0f0f0',
                  padding: 10,
                  fontSize: 12,
                  marginTop: 6,
                }}
              >
                {diffRow.before ? JSON.stringify(diffRow.before, null, 2) : '(Không có)'}
              </pre>
            </Col>
            <Col span={12}>
              <Typography.Text strong>Sau khi thay đổi</Typography.Text>
              <pre
                style={{
                  maxHeight: 420,
                  overflow: 'auto',
                  background: '#f6ffed',
                  border: '1px solid #b7eb8f',
                  padding: 10,
                  fontSize: 12,
                  marginTop: 6,
                }}
              >
                {diffRow.after ? JSON.stringify(diffRow.after, null, 2) : '(Không có)'}
              </pre>
            </Col>
          </Row>
        )}
      </Modal>
    </div>
  );
}
