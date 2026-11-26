import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Select } from 'antd';
import { catalogApi } from '../api/catalog.js';

/**
 * GĐ6D Phần 2.5: Ô chọn vị trí có lọc sẵn theo POG và sức chứa kiện.
 * - Khi đã chọn mặt hàng và kho, gọi `/api/bins/for-item` để chỉ hiện các ô POG của mặt hàng
 *   (ô còn chỗ xếp trước kèm "còn X/Y kiện", ô đã đầy hiển thị mờ và không chọn được).
 * - Nếu chưa chọn mặt hàng, dùng danh sách ô chung của kho (fallbackBins).
 */
export default function PogBinSelect({
  warehouseId,
  itemId,
  mode = 'inbound',
  value,
  onChange,
  disabled = false,
  placeholder = 'Chọn ô',
  style,
  fallbackBins = [],
}) {
  const enabled = !!warehouseId && !!itemId;
  const q = useQuery({
    queryKey: ['bins-for-item', warehouseId, itemId, mode],
    queryFn: () => catalogApi.binsForItem({ warehouseId, itemId, mode }),
    enabled,
    staleTime: 10_000,
  });

  const options = useMemo(() => {
    if (!enabled) {
      return fallbackBins.map((b) => ({
        value: b.id,
        label: `${b.code} (khu ${b.zoneCode})`,
      }));
    }
    const list = q.data?.bins ?? [];
    const mapped = list.map((b) => ({
      value: b.id,
      label: b.label,
      disabled: !!b.disabled,
    }));
    // Giữ hiển thị giá trị cũ của phiếu nháp nếu ô đã chọn trước đó không nằm trong danh sách lọc
    if (value && !mapped.some((o) => o.value === value)) {
      const fb = fallbackBins.find((b) => b.id === value);
      if (fb) {
        mapped.unshift({
          value: fb.id,
          label: `${fb.code} (khu ${fb.zoneCode})`,
        });
      }
    }
    return mapped;
  }, [enabled, q.data, fallbackBins, value]);

  const notFoundText = useMemo(() => {
    if (!warehouseId) return 'Chọn kho trước';
    if (!itemId) return 'Chọn mặt hàng trước để lọc ô POG';
    if (q.isLoading) return 'Đang tải danh sách ô...';
    if (q.data?.pogFiltered) {
      const ni = q.data?.newItemsWarehouse;
      return ni
        ? `Chưa có ô POG tại kho này — hãy đưa vào ${ni.code} (${ni.name})`
        : 'Mặt hàng chưa có ô POG tại kho này (hãy đưa vào Kho hàng mới)';
    }
    return 'Không có ô phù hợp trong kho';
  }, [warehouseId, itemId, q.isLoading, q.data]);

  return (
    <Select
      showSearch
      optionFilterProp="label"
      placeholder={placeholder}
      style={style}
      value={value}
      options={options}
      loading={enabled && q.isLoading}
      disabled={disabled || !warehouseId}
      notFoundContent={notFoundText}
      onChange={onChange}
    />
  );
}
