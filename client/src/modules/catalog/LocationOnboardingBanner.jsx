import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Space, Tag, Typography } from 'antd';
import { AppstoreOutlined, CompassOutlined, DatabaseOutlined, QuestionCircleOutlined } from '@ant-design/icons';

const STORAGE_KEY = 'wh_location_onboarding_hidden';

/**
 * Thanh hướng dẫn 3 bước cho người dùng mới ở nhóm màn hình Vị trí / POG / Sơ đồ kho.
 * Phân rõ lớp cốt lõi (bắt buộc, không phụ thuộc diện tích cm) và lớp nâng cao (tùy chọn).
 */
export default function LocationOnboardingBanner({ activeStep = 2, summary = {} }) {
  const navigate = useNavigate();
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });

  const toggle = (next) => {
    setHidden(next);
    try {
      localStorage.setItem(STORAGE_KEY, next ? '1' : '0');
    } catch {
      // bỏ qua
    }
  };

  if (hidden) {
    return (
      <div style={{ marginBottom: 10, display: 'flex', justifyContent: 'flex-end' }}>
        <Button size="small" type="link" icon={<QuestionCircleOutlined />} onClick={() => toggle(false)} style={{ padding: 0 }}>
          Hiện hướng dẫn thiết lập vị trí (3 bước)
        </Button>
      </div>
    );
  }

  const steps = [
    {
      num: 1,
      required: true,
      icon: <DatabaseOutlined />,
      title: '1. Tạo Kho → Khu → Ô',
      desc: 'Bắt buộc để nhập, xuất, kiểm kê và quét QR. Không phụ thuộc diện tích thực tế (cm).',
      actionLabel: 'Mở Kho – Khu – Ô',
      to: '/catalog/warehouses',
    },
    {
      num: 2,
      required: false,
      icon: <AppstoreOutlined />,
      title: '2. Quy hoạch vị trí (POG)',
      desc: summary.pogText || 'Tùy chọn. Khai báo quy cách kiện cho mặt hàng rồi gán Hàng ↔ Ô ưu tiên để gợi ý cất hàng.',
      actionLabel: summary.missingPackCount > 0 ? `Khai báo quy cách (${summary.missingPackCount})` : 'Mở Quy hoạch POG',
      to: summary.missingPackCount > 0 ? '/catalog/items?missingPack=1' : '/catalog/pog-ops',
    },
    {
      num: 3,
      required: false,
      icon: <CompassOutlined />,
      title: '3. Sơ đồ mặt bằng kho',
      desc: 'Tùy chọn hiển thị trực quan. Xem dạng lưới ngay hoặc tải bản vẽ tỷ lệ; đổi mặt bằng không ảnh hưởng tồn kho.',
      actionLabel: 'Mở Sơ đồ kho',
      to: '/catalog/layout',
    },
  ];

  return (
    <div
      style={{
        padding: '12px 14px',
        background: '#f8fbfc',
        border: '1px solid #e2eef0',
        borderRadius: 10,
        marginBottom: 14,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10, gap: 8, flexWrap: 'wrap' }}>
        <Space size={6}>
          <QuestionCircleOutlined style={{ color: '#0f766e' }} />
          <Typography.Text strong style={{ fontSize: 13.5 }}>
            Hướng dẫn nhanh thiết lập vị trí & sơ đồ kho (3 bước)
          </Typography.Text>
        </Space>
        <Button size="small" type="text" onClick={() => toggle(true)}>
          Ẩn hướng dẫn
        </Button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 10 }}>
        {steps.map((s) => {
          const isCurrent = s.num === activeStep;
          return (
            <div
              key={s.num}
              style={{
                padding: '10px 12px',
                borderRadius: 8,
                background: '#ffffff',
                border: isCurrent ? '1.5px solid #0f766e' : '1px solid #eaeef0',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <div>
                <Space size={6} style={{ marginBottom: 4 }} wrap>
                  <span style={{ color: isCurrent ? '#0f766e' : '#64748b' }}>{s.icon}</span>
                  <Typography.Text strong style={{ fontSize: 13 }}>
                    {s.title}
                  </Typography.Text>
                  <Tag color={s.required ? 'blue' : 'default'} style={{ margin: 0, fontSize: 11 }}>
                    {s.required ? 'Bắt buộc' : 'Tùy chọn'}
                  </Tag>
                </Space>
                <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 0 }}>
                  {s.desc}
                </Typography.Paragraph>
              </div>
              {!isCurrent || (s.num === 2 && summary.missingPackCount > 0) ? (
                <div>
                  <Button size="small" type={isCurrent ? 'primary' : 'default'} onClick={() => navigate(s.to)}>
                    {s.actionLabel}
                  </Button>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
