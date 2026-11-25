import { Dropdown } from 'antd';
import './documentList.css';

/** Mũi tên nét mảnh ⌄ dùng thống nhất cho toàn bộ nút xổ và nút thu gọn (không dùng tam giác đặc). */
export function ThinChevron({ direction = 'down', size = 12, strokeWidth = 1.6 }) {
  const rotate = direction === 'up' ? 'rotate(180deg)' : 'none';
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 12 12"
      fill="none"
      aria-hidden="true"
      style={{ display: 'block', transform: rotate, transition: 'transform 0.15s ease' }}
    >
      <path
        d="M2.25 4.25L6 8L9.75 4.25"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Mũi tên gập góc ⤶ (xuống rồi sang trái) ở đầu thanh công cụ danh sách. */
export function CornerDownLeftIcon({ size = 15 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" style={{ display: 'block' }}>
      <path
        d="M11.5 3.5V9.5C11.5 10.05 11.05 10.5 10.5 10.5H4.5M4.5 10.5L7 8M4.5 10.5L7 13"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Nút tách đôi Kiểu 2 (GĐ6C A6 & A1):
 * - Viền mảnh màu xanh dương quanh cả khối, đường kẻ dọc mảnh chia đôi, mũi tên nét mảnh bên phải.
 * - Rê chuột vào nửa nào thì nửa đó sáng nền xanh rất nhạt.
 * - Nếu không có mục menu nào hợp lệ → chỉ hiển thị nửa chính (vẫn giữ viền xanh).
 */
export default function SplitActionButton({
  label,
  icon = null,
  onPrimaryClick,
  menuItems = [],
  size = 'sm',
  variant = 'outline',
  disabled = false,
  stopPropagation = false,
}) {
  const validItems = (menuItems ?? []).filter(Boolean);
  const cls = `wh-split-btn wh-split-btn--${size}${variant === 'solid' ? ' wh-split-btn--solid' : ''}`;

  const handleMainClick = (e) => {
    if (stopPropagation) e.stopPropagation();
    onPrimaryClick?.(e);
  };

  return (
    <span className={cls} onClick={stopPropagation ? (e) => e.stopPropagation() : undefined}>
      <button type="button" className="wh-split-btn__main" disabled={disabled} onClick={handleMainClick}>
        {icon && <span style={{ marginRight: 5, display: 'inline-flex', alignItems: 'center' }}>{icon}</span>}
        <span>{label}</span>
      </button>
      {validItems.length > 0 && (
        <>
          <span className="wh-split-btn__divider" />
          <Dropdown menu={{ items: validItems }} trigger={['click']} placement="bottomRight" disabled={disabled}>
            <button
              type="button"
              className="wh-split-btn__arrow"
              disabled={disabled}
              aria-label={`Mở thêm thao tác ${label}`}
              onClick={(e) => {
                if (stopPropagation) e.stopPropagation();
              }}
            >
              <ThinChevron direction="down" size={size === 'sm' ? 11 : 12} />
            </button>
          </Dropdown>
        </>
      )}
    </span>
  );
}
