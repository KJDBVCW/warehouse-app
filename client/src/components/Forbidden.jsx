import { Result } from 'antd';

/** Trang báo không có quyền (403). */
export default function Forbidden({ title = 'Bạn không có quyền xem trang này', subTitle }) {
  return (
    <Result
      status="403"
      title={title}
      subTitle={subTitle ?? 'Liên hệ Quản trị hệ thống nếu bạn cần được cấp quyền.'}
    />
  );
}
