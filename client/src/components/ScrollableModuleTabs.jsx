import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from 'antd';
import { LeftOutlined, RightOutlined } from '@ant-design/icons';

/**
 * Thanh tab điều hướng ngang dùng chung cho các phân hệ nhiều tab (Kho, Hàng hóa & kho, Báo cáo):
 * - Luôn có thanh cuộn ngang mượt + 2 nút mũi tên Trái / Phải để chuyển qua lại giữa các tab khi màn hình hẹp.
 * - Không giấu tab vào nút "..." khó thấy như Tabs mặc định.
 */
export default function ScrollableModuleTabs({ items = [], activeKey, onChange }) {
  const trackRef = useRef(null);
  const activeBtnRef = useRef(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const updateScrollState = useCallback(() => {
    const el = trackRef.current;
    if (!el) return;
    setCanLeft(el.scrollLeft > 2);
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }, []);

  useEffect(() => {
    updateScrollState();
    const el = trackRef.current;
    if (!el) return;
    const ro = new ResizeObserver(updateScrollState);
    ro.observe(el);
    window.addEventListener('resize', updateScrollState);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateScrollState);
    };
  }, [items.length, updateScrollState]);

  useEffect(() => {
    if (activeBtnRef.current && trackRef.current) {
      activeBtnRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
      const t = setTimeout(updateScrollState, 220);
      return () => clearTimeout(t);
    }
  }, [activeKey, updateScrollState]);

  const scrollByStep = (delta) => {
    const el = trackRef.current;
    if (!el) return;
    el.scrollBy({ left: delta, behavior: 'smooth' });
  };

  const current = items.find((i) => i.key === activeKey) ?? items[0];

  return (
    <div>
      <div className="module-tab-bar">
        <Button
          size="small"
          type="text"
          className="module-tab-bar__arrow"
          icon={<LeftOutlined />}
          disabled={!canLeft}
          onClick={() => scrollByStep(-240)}
          title="Cuộn sang trái"
        />
        <div
          ref={trackRef}
          className="module-tab-bar__track"
          onScroll={updateScrollState}
          onWheel={(e) => {
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && trackRef.current) {
              const el = trackRef.current;
              if (el.scrollWidth > el.clientWidth) {
                e.preventDefault();
                el.scrollLeft += e.deltaY;
              }
            }
          }}
        >
          {items.map((item) => {
            const isActive = item.key === current?.key;
            return (
              <button
                key={item.key}
                ref={isActive ? activeBtnRef : null}
                type="button"
                className={`module-tab-bar__item${isActive ? ' is-active' : ''}`}
                onClick={() => onChange?.(item.key)}
              >
                {item.label}
              </button>
            );
          })}
        </div>
        <Button
          size="small"
          type="text"
          className="module-tab-bar__arrow"
          icon={<RightOutlined />}
          disabled={!canRight}
          onClick={() => scrollByStep(240)}
          title="Cuộn sang phải"
        />
      </div>
      <div>{current?.children ?? null}</div>
    </div>
  );
}
