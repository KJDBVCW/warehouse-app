import { useState } from 'react';
import { useInfiniteQuery, useQueries } from '@tanstack/react-query';
import { Select } from 'antd';
import { catalogApi } from '../api/catalog.js';

const toOption = (item) => ({ value: item.id, label: `${item.code} – ${item.name}`, item });

export default function CatalogItemSelect({ status, value, onChange, ...props }) {
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const q = search.trim();
  const list = useInfiniteQuery({
    queryKey: ['catalog-item-select', status, q], enabled: open, initialPageParam: 1, staleTime: 15000,
    queryFn: ({ pageParam }) => catalogApi.items({ status, q, page: pageParam, pageSize: 30 }),
    getNextPageParam: (page) => page.page * page.pageSize < page.total ? page.page + 1 : undefined,
  });
  const items = new Map((list.data?.pages ?? []).flatMap((page) => page.data).map((item) => [item.id, item]));
  const missing = [...new Set(Array.isArray(value) ? value : [value])].filter((id) => id && !items.has(id));
  const selected = useQueries({
    queries: missing.map((id) => ({ queryKey: ['catalog-item-select-detail', id], queryFn: () => catalogApi.getItem(id), staleTime: 15000 })),
  });
  const selectedLabels = new Map(selected.flatMap(({ data }) => data ? [[data.id, toOption(data).label]] : []));

  return <Select {...props} value={value} onChange={onChange} showSearch filterOption={false}
    options={[...items.values()].map(toOption)} searchValue={search} onSearch={setSearch}
    labelRender={({ value: id, label }) => selectedLabels.get(id) ?? label ?? id}
    onOpenChange={(next) => { setOpen(next); if (!next) setSearch(''); }}
    loading={list.isFetching} notFoundContent={list.isError ? 'Không tải được danh mục mặt hàng.' : undefined}
    onPopupScroll={({ currentTarget }) => {
      if (list.hasNextPage && !list.isFetching && currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight < 48) {
        void list.fetchNextPage();
      }
    }} />;
}
