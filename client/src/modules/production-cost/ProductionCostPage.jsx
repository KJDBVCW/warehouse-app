import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button, Card, Col, Descriptions, Empty, Form, InputNumber, Row, Space } from 'antd';
import { useCan } from '../../auth/usePermission.js';
import ScrollableModuleTabs from '../../components/ScrollableModuleTabs.jsx';
import { reportPath } from '../reports/reportLinks.js';
import { calculateCost } from './calculateCost.js';

const costFields = [
  ['opening', 'Chi phí dở dang đầu kỳ'],
  ['materials', 'Chi phí nguyên vật liệu trực tiếp'],
  ['labor', 'Chi phí nhân công trực tiếp'],
  ['overhead', 'Chi phí sản xuất chung đã phân bổ'],
  ['closing', 'Chi phí dở dang cuối kỳ'],
  ['quantity', 'Sản lượng hoàn thành'],
];

const currency = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
const money = (value) => currency.format(value);
const unitPrice = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });

export default function ProductionCostPage() {
  const { can } = useCan();
  const [params, setParams] = useSearchParams();
  const [form] = Form.useForm();
  const [result, setResult] = useState(null);
  const tab = params.get('tab') === 'transfer' ? 'transfer' : 'finished';
  const openTab = (key) => setParams({ tab: key });

  function run(values) {
    const next = calculateCost(values);
    if (!next) {
      form.setFields([{ name: 'closing', errors: ['Dở dang cuối kỳ vượt tổng chi phí cần phân bổ.'] }]);
      return;
    }
    setResult(next);
  }

  return <ScrollableModuleTabs activeKey={tab} onChange={openTab} items={[
    {
      key: 'finished', label: 'Tính giá thành thành phẩm',
      children: <Card title="Tính giá thành thành phẩm"
        extra={can('PRODUCTION_COST') && <Link to={reportPath('production-cost')}>Đối chiếu chi phí NVL theo lệnh</Link>}>
        <p>Nhập số liệu đã đối chiếu cho một thành phẩm trong cùng kỳ hoặc cùng lệnh sản xuất.</p>
        <Form form={form} layout="vertical" onFinish={run} onValuesChange={() => setResult(null)}>
          <Row gutter={[16, 0]}>
            {costFields.map(([name, label]) => <Col key={name} xs={24} md={12} xl={8}>
              <Form.Item name={name} label={label} rules={[
                { required: true, message: 'Nhập số liệu đã đối chiếu.' },
                { type: name === 'quantity' ? 'number' : 'integer', min: name === 'quantity' ? 0.001 : 0,
                  max: 1e12, message: name === 'quantity' ? 'Sản lượng phải từ 0,001 đến 1.000.000.000.000.'
                    : 'Nhập số tiền nguyên từ 0 đến 1.000.000.000.000 đồng.' },
              ]}>
                <InputNumber style={{ width: '100%' }} min={name === 'quantity' ? 0.001 : 0} max={1e12}
                  precision={name === 'quantity' ? 3 : 0} addonAfter={name === 'quantity' ? undefined : '₫'}
                  placeholder={name === 'quantity' ? 'Nhập sản lượng theo ĐVT đã đối chiếu' : 'Nhập 0 nếu không phát sinh'} />
              </Form.Item>
            </Col>)}
          </Row>
          <Button type="primary" htmlType="submit">Tính giá thành</Button>
        </Form>
        {result && <Descriptions bordered size="small" column={{ xs: 1, sm: 2 }} style={{ marginTop: 16 }} items={[
          { key: 'available', label: 'Tổng chi phí cần phân bổ', children: money(result.available) },
          { key: 'finished', label: 'Tổng giá thành thành phẩm', children: money(result.finished) },
          { key: 'unit', label: 'Giá thành bình quân một đơn vị', children: `${unitPrice.format(result.unitCost)} ₫` },
        ]} />}
      </Card>,
    }, {
      key: 'transfer', label: 'Kết chuyển chi phí',
      children: <Card title="Kết chuyển chi phí">
        {result ? <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <p>Bảng xem trước để đối chiếu trước khi lập bút toán kế toán.</p>
          <Descriptions bordered size="small" column={1} items={[
            { key: 'incurred', label: 'Chi phí phát sinh tập hợp trong kỳ', children: money(result.incurred) },
            { key: 'available', label: 'Tổng chi phí gồm dở dang đầu kỳ', children: money(result.available) },
            { key: 'finished', label: 'Chi phí chuyển sang thành phẩm hoàn thành', children: money(result.finished) },
            { key: 'closing', label: 'Chi phí còn lại ở sản xuất dở dang cuối kỳ', children: money(result.closing) },
          ]} />
        </Space> : <Empty description="Cần tính giá thành trước khi xem số liệu kết chuyển">
          <Button onClick={() => openTab('finished')}>Tính giá thành thành phẩm</Button>
        </Empty>}
      </Card>,
    },
  ]} />;
}
