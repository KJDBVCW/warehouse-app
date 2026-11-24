import { Card, Empty, Typography } from 'antd';

/** Trang chờ cho chức năng chưa xây, ghi rõ giai đoạn sẽ làm. */
export default function PhasePlaceholder({ title, phase }) {
  return (
    <Card title={title}>
      <Empty
        description={
          <Typography.Text type="secondary">
            Chức năng này sẽ được xây ở {phase ?? 'giai đoạn sau'}.
          </Typography.Text>
        }
      />
    </Card>
  );
}
