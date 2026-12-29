import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Drawer, Input, Table } from 'antd';
import { fmtMoney, salesOrderApi } from '../../api/inventory.js';
import DeliveryPaymentPanel from './DeliveryPaymentPanel.jsx';

export default function SalesPaymentsTab({ formOnly = false, onClose }) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [order, setOrder] = useState(null);
  const orders = useQuery({
    queryKey: ['sales-orders', 'payments', page, search],
    queryFn: () => salesOrderApi.list({ page, pageSize: 20, status: 'approved', q: search || undefined }),
  });

  const content = <>
    <Input.Search allowClear placeholder="Tìm đơn bán hoặc khách hàng" style={{ maxWidth: 320, marginBottom: 16 }}
      onSearch={(value) => { setSearch(value.trim()); setPage(1); }} />
    {orders.isError && <Alert showIcon type="error" message={orders.error.message} />}
    <Table rowKey="id" size="small" loading={orders.isFetching} dataSource={orders.data?.data ?? []}
      pagination={{ current: page, pageSize: 20, total: orders.data?.total, showSizeChanger: false, onChange: setPage }}
      columns={[
        { title: 'Đơn bán', dataIndex: 'docNo', render: (value, row) => <Button type="link" onClick={() => setOrder(row)}>{value}</Button> },
        { title: 'Khách hàng', dataIndex: 'customerName' },
        { title: 'Giá trị đơn', dataIndex: 'grandTotal', align: 'right', render: fmtMoney },
        { title: 'Thao tác', key: 'payment', render: (_, row) => <Button onClick={() => setOrder(row)}>Xem các đợt thanh toán</Button> },
      ]} />
  </>;
  if (formOnly) return <Drawer open width={780} title={order ? `Thu tiền – ${order.docNo}` : 'Thu tiền · Chọn đơn bán'} onClose={onClose}
    extra={order && <Button onClick={() => setOrder(null)}>Đổi đơn bán</Button>}>
    {order ? <DeliveryPaymentPanel key={order.id} orderId={order.id} /> : content}
  </Drawer>;

  return <Card title="Thu tiền theo đơn bán">
    {content}
    {order && <Drawer open width={760} title={`Thanh toán – ${order.docNo}`} onClose={() => setOrder(null)}>
      <DeliveryPaymentPanel key={order.id} orderId={order.id} />
    </Drawer>}
  </Card>;
}
