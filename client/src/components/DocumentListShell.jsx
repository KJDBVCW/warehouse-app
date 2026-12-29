import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Checkbox,
  DatePicker,
  Dropdown,
  Input,
  Modal,
  Pagination,
  Popover,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  FileExcelOutlined,
  FilterOutlined,
  PlusOutlined,
  PrinterOutlined,
  ReloadOutlined,
  SearchOutlined,
  SettingOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { catalogApi } from '../api/catalog.js';
import { documentApi, fmtMoney } from '../api/inventory.js';
import { useAuth } from '../auth/AuthContext.jsx';
import SplitActionButton, { CornerDownLeftIcon, ThinChevron } from './SplitActionButton.jsx';
import { DocumentFieldSettings, documentFieldType, useDocumentFields } from './DocumentExtraFields.jsx';
import './documentList.css';

const DATE_PRESETS = [
  { key: 'ytd', label: 'Đầu năm tới hiện tại' },
  { key: 'this_month', label: 'Tháng này' },
  { key: 'last_month', label: 'Tháng trước' },
  { key: 'this_quarter', label: 'Quý này' },
  { key: 'all', label: 'Toàn thời gian' },
  { key: 'custom', label: 'Tùy chọn' },
];

export function resolveDatePreset(presetKey, customRange = null) {
  const now = dayjs();
  if (presetKey === 'ytd') {
    return { from: now.startOf('year').format('YYYY-MM-DD'), to: now.format('YYYY-MM-DD'), label: 'Đầu năm tới hiện tại' };
  }
  if (presetKey === 'this_month') {
    return { from: now.startOf('month').format('YYYY-MM-DD'), to: now.endOf('month').format('YYYY-MM-DD'), label: 'Tháng này' };
  }
  if (presetKey === 'last_month') {
    const prev = now.subtract(1, 'month');
    return { from: prev.startOf('month').format('YYYY-MM-DD'), to: prev.endOf('month').format('YYYY-MM-DD'), label: 'Tháng trước' };
  }
  if (presetKey === 'this_quarter') {
    const qStartMonth = Math.floor(now.month() / 3) * 3;
    const start = now.month(qStartMonth).startOf('month');
    const end = start.add(2, 'month').endOf('month');
    return { from: start.format('YYYY-MM-DD'), to: end.format('YYYY-MM-DD'), label: 'Quý này' };
  }
  if (presetKey === 'custom' && customRange?.[0] && customRange?.[1]) {
    return {
      from: customRange[0].format('YYYY-MM-DD'),
      to: customRange[1].format('YYYY-MM-DD'),
      label: `${customRange[0].format('DD/MM/YYYY')} – ${customRange[1].format('DD/MM/YYYY')}`,
    };
  }
  return { from: undefined, to: undefined, label: 'Toàn thời gian' };
}

/**
 * Khung danh sách chứng từ Master–Detail dùng chung cho toàn bộ 11 màn hình chứng từ (GĐ6C Phần A):
 * - Thanh công cụ: ⤶ thu/mở chi tiết | Thực hiện hàng loạt ⌄ (chỉ In hàng loạt & Xuất Excel dòng đã chọn) |
 *   Lọc ⌄ (mặc định "Đầu năm tới hiện tại") | Nhãn kỳ | Tìm kiếm | Làm mới | Xuất Excel | ⚙ Cài đặt cột (chỉ ADMIN sửa) | Thêm | ⌄
 * - Bảng trên (Master): checkbox, sắp xếp, dòng Tổng toàn bộ bản ghi đã lọc, cột Chức năng nút tách đôi Xem | ⌄ (Kiểu 2)
 * - Thanh kéo chia đôi + nút tròn nhỏ mũi tên nét mảnh ở giữa (Kiểu A)
 * - Bảng dưới ("Chi tiết"): hiển thị các dòng hàng của chứng từ đang chọn + dòng Tổng
 * - Phân trang: "Tổng số: N bản ghi", "20 / 50 / 100 bản ghi trên 1 trang", Trước – số trang – Sau.
 */
export default function DocumentListShell({
  screenKey,
  title,
  queryKeyBase,
  fetchList,
  fetchDetail,
  columns,
  detailColumns,
  extractDetailLines = (detail) => detail?.lines ?? [],
  detailAmountKey = 'amount',
  detailSummaryRender = null,
  summaryAmountColKey = null,
  summaryTotalExtractor = (resp) => resp?.filteredTotalAmount ?? null,
  statusOptions = [],
  showWarehouseFilter = true,
  partnerFilterRole = null, // 'supplier' | 'customer' | 'all' | null
  extraFilterDefs = [], // [{ key, label, options: [{ value, label }] }]
  defaultExtraFilters,
  extraExportFilters = {},
  fixedFilters,
  canCreate = false,
  createLabel = 'Thêm',
  onCreateDefault,
  createMenuItems = [],
  onOpenRow,
  buildRowMenuItems = () => [],
  batchPrintEnabled = false,
  batchPrintForm = undefined,
  canBatchPrint = false,
  extraToolbarButtons = null,
  defaultDatePreset = 'ytd',
  reloadToken = 0,
}) {
  const { message } = App.useApp();
  const { user } = useAuth();
  const qc = useQueryClient();
  const isAdmin = !!user?.isAdmin || (user?.roles ?? []).some((r) => r.code === 'ADMIN');

  // Bộ lọc đang áp dụng
  const [datePreset, setDatePreset] = useState(defaultDatePreset);
  const [customRange, setCustomRange] = useState(null);
  const [filters, setFilters] = useState({
    status: undefined,
    warehouseId: undefined,
    partnerId: undefined,
    createdBy: undefined,
  });
  const [extraFilters, setExtraFilters] = useState(() => defaultExtraFilters ?? {});
  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');

  // Bản nháp trong popover Lọc
  const [filterOpen, setFilterOpen] = useState(false);
  const [draftPreset, setDraftPreset] = useState(defaultDatePreset);
  const [draftCustomRange, setDraftCustomRange] = useState(null);
  const [draftFilters, setDraftFilters] = useState({});
  const [draftExtraFilters, setDraftExtraFilters] = useState({});

  // Phân trang & sắp xếp
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [sortBy, setSortBy] = useState(undefined);
  const [sortDir, setSortDir] = useState(undefined);

  // Chọn dòng checkbox & dòng đang xem chi tiết
  const [selectedRowKeys, setSelectedRowKeys] = useState([]);
  const [activeRow, setActiveRow] = useState(null);

  // Thu/mở & kéo giãn bảng chi tiết dưới
  const [detailCollapsed, setDetailCollapsed] = useState(false);
  const [detailHeight, setDetailHeight] = useState(250);
  const draggingRef = useRef(false);
  const startYRef = useRef(0);
  const startHRef = useRef(250);

  // Cài đặt cột (dùng chung toàn công ty – chỉ ADMIN lưu)
  const [colModalOpen, setColModalOpen] = useState(false);
  const [fieldSettingsOpen, setFieldSettingsOpen] = useState(false);
  const [draftColConfig, setDraftColConfig] = useState([]);
  const [savingCols, setSavingCols] = useState(false);
  const [exporting, setExporting] = useState(false);

  const resolvedDate = useMemo(() => resolveDatePreset(datePreset, customRange), [datePreset, customRange]);

  const queryParams = useMemo(() => {
    const out = {
      page,
      pageSize,
      from: resolvedDate.from,
      to: resolvedDate.to,
      status: filters.status,
      warehouseId: filters.warehouseId,
      partnerId: filters.partnerId,
      createdBy: filters.createdBy,
      q: q || undefined,
      sortBy,
      sortDir,
      ...extraFilters,
      ...fixedFilters,
    };
    return out;
  }, [page, pageSize, resolvedDate.from, resolvedDate.to, filters, q, sortBy, sortDir, extraFilters, fixedFilters]);

  // Danh mục phục vụ bộ lọc
  const warehousesQ = useQuery({
    queryKey: ['warehouses-mine'],
    queryFn: () => catalogApi.warehouses({ mine: true }),
    enabled: showWarehouseFilter && filterOpen,
  });
  const partnersQ = useQuery({
    queryKey: ['partners-filter', partnerFilterRole],
    queryFn: () =>
      catalogApi
        .partners({
          ...(partnerFilterRole && partnerFilterRole !== 'all' ? { role: partnerFilterRole } : {}),
          pageSize: 200,
        })
        .then((r) => r.data),
    enabled: !!partnerFilterRole && filterOpen,
  });
  const creatorsQ = useQuery({
    queryKey: ['doc-creators'],
    queryFn: () => documentApi.creators(),
    enabled: filterOpen,
  });

  // Cấu hình cột công ty
  const colCfgQ = useQuery({
    queryKey: ['list-column-config', screenKey],
    queryFn: () => documentApi.getColumnConfig(screenKey),
    staleTime: 60_000,
  });

  // Dữ liệu bảng trên (Master)
  const listQ = useQuery({
    queryKey: [queryKeyBase, screenKey, queryParams, reloadToken],
    queryFn: () => fetchList(queryParams),
  });

  const rows = listQ.data?.data ?? [];
  const fieldType = documentFieldType(screenKey);
  const definitions = useDocumentFields(fieldType);
  const ids = rows.map((row) => row.id);
  const customValues = useQuery({
    queryKey: ['document-field-values', fieldType, ids],
    queryFn: () => documentApi.fieldValues(fieldType, ids),
    enabled: !!ids.length && definitions.data?.some((field) => field.active),
  });
  const total = listQ.data?.total ?? 0;
  const filteredTotal = summaryTotalExtractor(listQ.data);

  // Tự chọn dòng đầu tiên khi danh sách thay đổi và chưa có dòng chọn hợp lệ
  useEffect(() => {
    if (!rows.length) {
      setActiveRow(null);
      return;
    }
    setActiveRow((prev) => {
      if (prev && rows.some((r) => r.id === prev.id)) {
        return rows.find((r) => r.id === prev.id);
      }
      return rows[0];
    });
  }, [rows]);

  // Dữ liệu bảng dưới ("Chi tiết")
  const detailQ = useQuery({
    queryKey: ['doc-detail', screenKey, activeRow?.id, activeRow?.version, reloadToken],
    queryFn: () => fetchDetail(activeRow),
    enabled: !!activeRow?.id && !detailCollapsed && typeof fetchDetail === 'function',
  });

  const detailLines = useMemo(() => {
    if (!detailQ.data) return [];
    return extractDetailLines(detailQ.data) ?? [];
  }, [detailQ.data, extractDetailLines]);
  const displayedDetailColumns = useMemo(() => {
    const table = detailQ.data?.lineTable;
    if (!table?.columns.length) return detailColumns;
    const rowIndex = new Map((detailQ.data.lines ?? []).map((line, index) => [line.id, index]));
    return [...(detailColumns ?? []), ...table.columns.map(({ key, title }) => ({
      key: `line-extra-${key}`, title, width: 160, ellipsis: true,
      render: (_, line, index) => table.rows[rowIndex.get(line.id) ?? index]?.[key] || '—',
    }))];
  }, [detailColumns, detailQ.data]);

  // Xử lý kéo thanh chia đôi
  useEffect(() => {
    const onMove = (e) => {
      if (!draggingRef.current) return;
      const dy = startYRef.current - e.clientY;
      const next = Math.max(150, Math.min(520, startHRef.current + dy));
      setDetailHeight(next);
    };
    const onUp = () => {
      draggingRef.current = false;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);

  // Tính cột hiển thị theo cấu hình công ty
  const configurableCols = useMemo(() => [
    ...columns.filter((c) => c.key !== '_actions'),
    ...(definitions.data ?? []).filter((field) => field.active).map((field) => ({
      key: `extra_${field.id}`,
      title: field.label,
      width: 150,
      ellipsis: true,
      render: (_, row) => {
        const value = customValues.data?.[row.id]?.[field.id];
        return field.kind === 'date' && value ? dayjs(value).format('DD/MM/YYYY') : value ?? '—';
      },
    })),
  ], [columns, definitions.data, customValues.data]);

  const effectiveColsConfig = useMemo(() => {
    const saved = colCfgQ.data?.columns;
    if (!Array.isArray(saved) || !saved.length) {
      return configurableCols.map((c, idx) => ({ key: c.key, visible: c.defaultHidden ? false : true, order: idx }));
    }
    const savedMap = new Map(saved.map((s, idx) => [s.key, { visible: s.visible !== false, order: s.order ?? idx }]));
    const merged = configurableCols.map((c, idx) => {
      const s = savedMap.get(c.key);
      return {
        key: c.key,
        visible: s ? s.visible : !c.defaultHidden,
        order: s ? s.order : 1000 + idx,
      };
    });
    merged.sort((a, b) => a.order - b.order);
    return merged;
  }, [configurableCols, colCfgQ.data]);

  const visibleMasterColumns = useMemo(() => {
    const colByKey = new Map(configurableCols.map((c) => [c.key, c]));
    const ordered = effectiveColsConfig
      .filter((cfg) => cfg.visible && colByKey.has(cfg.key))
      .map((cfg) => {
        const c = colByKey.get(cfg.key);
        return {
          ...c,
          sortOrder: c.sortKey && sortBy === c.sortKey ? (sortDir === 'asc' ? 'ascend' : 'descend') : null,
          sorter: c.sortKey ? true : false,
        };
      });

    // Cột Chức năng luôn cố định bên phải với nút tách đôi Kiểu 2 (Xem | ⌄)
    ordered.push({
      key: '_actions',
      title: 'Chức năng',
      width: 112,
      fixed: 'right',
      align: 'center',
      render: (_, row) => (
        <SplitActionButton
          label="Xem"
          size="sm"
          stopPropagation
          onPrimaryClick={() => onOpenRow?.(row)}
          menuItems={buildRowMenuItems(row)}
        />
      ),
    });
    return ordered;
  }, [configurableCols, effectiveColsConfig, sortBy, sortDir, onOpenRow, buildRowMenuItems]);

  // Mở popover Lọc → đồng bộ bản nháp
  const handleFilterOpenChange = (open) => {
    if (open) {
      setDraftPreset(datePreset);
      setDraftCustomRange(customRange);
      setDraftFilters({ ...filters });
      setDraftExtraFilters({ ...extraFilters });
    }
    setFilterOpen(open);
  };

  const applyFilters = () => {
    setDatePreset(draftPreset);
    setCustomRange(draftPreset === 'custom' ? draftCustomRange : null);
    setFilters({ ...draftFilters });
    setExtraFilters({ ...draftExtraFilters });
    setPage(1);
    setSelectedRowKeys([]);
    setFilterOpen(false);
  };

  const resetFilters = () => {
    setDraftPreset(defaultDatePreset);
    setDraftCustomRange(null);
    setDraftFilters({ status: undefined, warehouseId: undefined, partnerId: undefined, createdBy: undefined });
    setDraftExtraFilters({});
  };

  // Xuất Excel danh sách hoặc các dòng đã chọn
  const handleExportExcel = async (onlySelected = false) => {
    try {
      setExporting(true);
      const exportCols = visibleMasterColumns
        .filter((c) => c.key !== '_actions' && c.exportKey !== false)
        .map((c) => ({
          key: c.exportKey || c.dataIndex || c.key,
          title: typeof c.title === 'string' ? c.title : c.exportTitle || c.key,
        }));
      await documentApi.exportExcel(
        {
          screenKey,
          title,
          filters: { ...queryParams, ...extraExportFilters },
          ids: onlySelected ? selectedRowKeys : undefined,
          columns: exportCols,
        },
        `danh-sach-${screenKey.toLowerCase()}.xlsx`,
      );
    } catch (err) {
      message.error(err.message);
    } finally {
      setExporting(false);
    }
  };

  // In hàng loạt 01-VT / 02-VT
  const handleBatchPrint = async () => {
    const selectedRows = rows.filter((r) => selectedRowKeys.includes(r.id));
    const postedIds = selectedRows.filter((r) => r.status === 'posted').map((r) => r.id);
    if (!postedIds.length) {
      message.warning('Chỉ in được các chứng từ đã ghi sổ. Hãy chọn ít nhất 1 chứng từ đã ghi sổ.');
      return;
    }
    if (postedIds.length < selectedRows.length) {
      message.info(`Bỏ qua ${selectedRows.length - postedIds.length} chứng từ chưa ghi sổ; tiến hành in ${postedIds.length} chứng từ.`);
    }
    try {
      setExporting(true);
      await documentApi.batchPrint(postedIds, batchPrintForm);
    } catch (err) {
      message.error(err.message);
    } finally {
      setExporting(false);
    }
  };

  // Menu "Thực hiện hàng loạt" (CHỈ In hàng loạt & Xuất Excel dòng đã chọn — KHÔNG duyệt/ghi sổ hàng loạt!)
  const bulkMenuItems = useMemo(() => {
    const items = [];
    if (batchPrintEnabled && canBatchPrint) {
      items.push({
        key: 'batch-print',
        icon: <PrinterOutlined />,
        label: `In hàng loạt (${selectedRowKeys.length} dòng đã chọn)`,
        onClick: handleBatchPrint,
      });
    }
    items.push({
      key: 'export-selected',
      icon: <FileExcelOutlined />,
      label: `Xuất Excel các dòng đã chọn (${selectedRowKeys.length})`,
      onClick: () => handleExportExcel(true),
    });
    return items;
  }, [batchPrintEnabled, canBatchPrint, selectedRowKeys]);

  // Mở modal cài đặt cột
  const openColSettings = () => {
    setDraftColConfig(effectiveColsConfig.map((c) => ({ ...c })));
    setColModalOpen(true);
  };

  const moveCol = (idx, dir) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= draftColConfig.length) return;
    setDraftColConfig((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, item);
      return copy.map((c, i) => ({ ...c, order: i }));
    });
  };

  const saveColSettings = async () => {
    if (!draftColConfig.some((c) => c.visible)) {
      message.warning('Phải giữ hiển thị ít nhất 1 cột.');
      return;
    }
    try {
      setSavingCols(true);
      await documentApi.saveColumnConfig(
        screenKey,
        draftColConfig.map((c, i) => ({ key: c.key, visible: !!c.visible, order: i })),
      );
      qc.invalidateQueries({ queryKey: ['list-column-config', screenKey] });
      message.success('Đã lưu cấu hình cột dùng chung.');
      setColModalOpen(false);
    } catch (err) {
      message.error(err.message);
    } finally {
      setSavingCols(false);
    }
  };

  const resetDefaultCols = () => {
    setDraftColConfig(
      configurableCols.map((c, idx) => ({ key: c.key, visible: c.defaultHidden ? false : true, order: idx })),
    );
  };

  // Nhãn các bộ lọc đang bật
  const activeFilterTags = useMemo(() => {
    const tags = [];
    if (filters.status) {
      const opt = statusOptions.find((o) => o.value === filters.status);
      tags.push({
        key: 'status',
        label: `Trạng thái: ${opt?.label ?? filters.status}`,
        onClose: () => {
          setFilters((f) => ({ ...f, status: undefined }));
          setPage(1);
        },
      });
    }
    if (filters.warehouseId) {
      tags.push({
        key: 'warehouseId',
        label: `Kho #${filters.warehouseId}`,
        onClose: () => {
          setFilters((f) => ({ ...f, warehouseId: undefined }));
          setPage(1);
        },
      });
    }
    if (filters.partnerId) {
      tags.push({
        key: 'partnerId',
        label: `Đối tác #${filters.partnerId}`,
        onClose: () => {
          setFilters((f) => ({ ...f, partnerId: undefined }));
          setPage(1);
        },
      });
    }
    if (filters.createdBy) {
      tags.push({
        key: 'createdBy',
        label: `Người lập #${filters.createdBy}`,
        onClose: () => {
          setFilters((f) => ({ ...f, createdBy: undefined }));
          setPage(1);
        },
      });
    }
    for (const def of extraFilterDefs) {
      const val = extraFilters[def.key];
      if (val !== undefined && val !== null && val !== '') {
        const opt = def.options?.find((o) => o.value === val);
        tags.push({
          key: `extra-${def.key}`,
          label: `${def.label}: ${opt?.label ?? val}`,
          onClose: () => {
            setExtraFilters((ef) => ({ ...ef, [def.key]: undefined }));
            setPage(1);
          },
        });
      }
    }
    return tags;
  }, [filters, extraFilters, statusOptions, extraFilterDefs]);

  // Nội dung popover Lọc
  const filterPopoverContent = (
    <div style={{ width: 340 }}>
      <Space direction="vertical" style={{ width: '100%' }} size={10}>
        <div>
          <Typography.Text style={{ fontSize: 12 }} type="secondary">
            Khoảng thời gian
          </Typography.Text>
          <Select placeholder="Chọn khoảng thời gian"
            style={{ width: '100%', marginTop: 4 }}
            value={draftPreset}
            onChange={(v) => setDraftPreset(v)}
            options={DATE_PRESETS.map((p) => ({ value: p.key, label: p.label }))}
          />
          {draftPreset === 'custom' && (
            <DatePicker.RangePicker placeholder={["Từ ngày (dd/mm/yyyy)","Đến ngày (dd/mm/yyyy)"]}
              style={{ width: '100%', marginTop: 6 }}
              format="DD/MM/YYYY"
              value={draftCustomRange}
              onChange={(r) => setDraftCustomRange(r)}
            />
          )}
        </div>

        {statusOptions.length > 0 && (
          <div>
            <Typography.Text style={{ fontSize: 12 }} type="secondary">
              Trạng thái
            </Typography.Text>
            <Select
              allowClear
              style={{ width: '100%', marginTop: 4 }}
              placeholder="Tất cả trạng thái"
              value={draftFilters.status}
              onChange={(v) => setDraftFilters((f) => ({ ...f, status: v }))}
              options={statusOptions}
            />
          </div>
        )}

        {showWarehouseFilter && (
          <div>
            <Typography.Text style={{ fontSize: 12 }} type="secondary">
              Kho
            </Typography.Text>
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              style={{ width: '100%', marginTop: 4 }}
              placeholder="Tất cả kho được phép"
              value={draftFilters.warehouseId}
              onChange={(v) => setDraftFilters((f) => ({ ...f, warehouseId: v }))}
              options={(warehousesQ.data ?? []).map((w) => ({ value: w.id, label: `${w.code} – ${w.name}` }))}
            />
          </div>
        )}

        {partnerFilterRole && (
          <div>
            <Typography.Text style={{ fontSize: 12 }} type="secondary">
              {partnerFilterRole === 'supplier' ? 'Nhà cung cấp' : partnerFilterRole === 'customer' ? 'Khách hàng' : 'Đối tác'}
            </Typography.Text>
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              style={{ width: '100%', marginTop: 4 }}
              placeholder="Tất cả"
              value={draftFilters.partnerId}
              onChange={(v) => setDraftFilters((f) => ({ ...f, partnerId: v }))}
              options={(partnersQ.data ?? []).map((p) => ({ value: p.id, label: `${p.code} – ${p.name}` }))}
            />
          </div>
        )}

        <div>
          <Typography.Text style={{ fontSize: 12 }} type="secondary">
            Người lập
          </Typography.Text>
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            style={{ width: '100%', marginTop: 4 }}
            placeholder="Tất cả người lập"
            value={draftFilters.createdBy}
            onChange={(v) => setDraftFilters((f) => ({ ...f, createdBy: v }))}
            options={(creatorsQ.data ?? []).map((u) => ({ value: u.id, label: `${u.fullName} (${u.username})` }))}
          />
        </div>

        {extraFilterDefs.map((def) => (
          <div key={def.key}>
            <Typography.Text style={{ fontSize: 12 }} type="secondary">
              {def.label}
            </Typography.Text>
            <Select
              allowClear
              style={{ width: '100%', marginTop: 4 }}
              placeholder="Tất cả"
              value={draftExtraFilters[def.key]}
              onChange={(v) => setDraftExtraFilters((ef) => ({ ...ef, [def.key]: v }))}
              options={def.options}
            />
          </div>
        ))}

        <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: 6, borderTop: '1px solid #f0f0f0' }}>
          <Button size="small" onClick={resetFilters}>
            Đặt lại
          </Button>
          <Button size="small" type="primary" onClick={applyFilters}>
            Áp dụng
          </Button>
        </div>
      </Space>
    </div>
  );

  // Dòng Tổng ở cuối bảng Master (tổng toàn bộ bản ghi đã lọc!)
  const renderMasterSummary = () => {
    if (!summaryAmountColKey || filteredTotal === null || filteredTotal === undefined) return null;
    const amountColIdx = visibleMasterColumns.findIndex((c) => c.key === summaryAmountColKey);
    if (amountColIdx < 0) return null;
    // +1 vì có cột checkbox chọn dòng
    const totalColCount = visibleMasterColumns.length + 1;
    return (
      <Table.Summary fixed="bottom">
        <Table.Summary.Row style={{ background: '#fafafa', fontWeight: 600 }}>
          <Table.Summary.Cell index={0} />
          {visibleMasterColumns.map((col, i) => {
            if (i === 0) {
              return (
                <Table.Summary.Cell key={col.key} index={i + 1}>
                  Tổng
                </Table.Summary.Cell>
              );
            }
            if (i === amountColIdx) {
              return (
                <Table.Summary.Cell key={col.key} index={i + 1} align="right">
                  {fmtMoney(filteredTotal)}
                </Table.Summary.Cell>
              );
            }
            return <Table.Summary.Cell key={col.key} index={i + 1} />;
          })}
          {totalColCount === 0 && null}
        </Table.Summary.Row>
      </Table.Summary>
    );
  };

  // Dòng Tổng của bảng Chi tiết dưới
  const renderDetailSummary = () => {
    if (typeof detailSummaryRender === 'function') return detailSummaryRender(detailLines, detailQ.data);
    if (!detailLines.length || !detailAmountKey) return null;
    const amountColIdx = (displayedDetailColumns ?? []).findIndex((c) => c.key === detailAmountKey || c.dataIndex === detailAmountKey);
    if (amountColIdx < 0) return null;
    const sumAmount = detailLines.reduce((s, r) => s + Number(r[detailAmountKey] ?? 0), 0);
    return (
      <Table.Summary fixed="bottom">
        <Table.Summary.Row style={{ background: '#fafafa', fontWeight: 600 }}>
          {displayedDetailColumns.map((col, i) => {
            if (i === 0) {
              return (
                <Table.Summary.Cell key={col.key} index={i}>
                  Tổng
                </Table.Summary.Cell>
              );
            }
            if (i === amountColIdx) {
              return (
                <Table.Summary.Cell key={col.key} index={i} align="right">
                  {fmtMoney(sumAmount)}
                </Table.Summary.Cell>
              );
            }
            return <Table.Summary.Cell key={col.key} index={i} />;
          })}
        </Table.Summary.Row>
      </Table.Summary>
    );
  };

  return (
    <div className="wh-doc-list-shell">
      {/* Thanh công cụ thống nhất kiểu MISA (A1) */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          marginBottom: 10,
        }}
      >
        <Space wrap size={8}>
          {/* Nút mũi tên gập góc ⤶ thu/mở bảng chi tiết dưới */}
          <Tooltip title={detailCollapsed ? 'Hiện bảng chi tiết chứng từ bên dưới' : 'Ẩn bảng chi tiết chứng từ bên dưới'}>
            <button
              type="button"
              className={`wh-corner-toggle-btn${!detailCollapsed ? ' wh-corner-toggle-btn--active' : ''}`}
              onClick={() => setDetailCollapsed((v) => !v)}
              aria-label="Thu gọn hoặc mở rộng bảng chi tiết"
            >
              <CornerDownLeftIcon size={15} />
            </button>
          </Tooltip>

          {/* Thực hiện hàng loạt ⌄ */}
          <Dropdown menu={{ items: bulkMenuItems }} trigger={['click']} disabled={selectedRowKeys.length === 0 || exporting}>
            <Button disabled={selectedRowKeys.length === 0 || exporting}>
              <Space size={6}>
                <span>
                  Thực hiện hàng loạt{selectedRowKeys.length > 0 ? ` (${selectedRowKeys.length})` : ''}
                </span>
                <ThinChevron direction="down" size={11} />
              </Space>
            </Button>
          </Dropdown>

          {/* Lọc ⌄ */}
          <Popover
            trigger="click"
            placement="bottomLeft"
            open={filterOpen}
            onOpenChange={handleFilterOpenChange}
            content={filterPopoverContent}
          >
            <Button icon={<FilterOutlined />}>
              <Space size={6}>
                <span>Lọc</span>
                <ThinChevron direction="down" size={11} />
              </Space>
            </Button>
          </Popover>

          {/* Nhãn khoảng thời gian đang lọc */}
          <Tag color="blue" style={{ marginInlineEnd: 0, lineHeight: '22px' }}>
            {resolvedDate.label}
          </Tag>

          {activeFilterTags.map((t) => (
            <Tag key={t.key} closable onClose={t.onClose} style={{ marginInlineEnd: 0, lineHeight: '22px' }}>
              {t.label}
            </Tag>
          ))}
        </Space>

        <Space wrap size={8}>
          <Input
            allowClear
            style={{ width: 250 }}
            prefix={<SearchOutlined style={{ color: '#8c8c8c' }} />}
            placeholder="Tìm số CT, diễn giải, đối tác, mã hàng..."
            value={searchInput}
            onChange={(e) => {
              const v = e.target.value;
              setSearchInput(v);
              if (!v) {
                setQ('');
                setPage(1);
              }
            }}
            onPressEnter={() => {
              setQ(searchInput.trim());
              setPage(1);
            }}
            onBlur={() => {
              if (searchInput.trim() !== q) {
                setQ(searchInput.trim());
                setPage(1);
              }
            }}
          />

          <Tooltip title="Làm mới">
            <Button
              icon={<ReloadOutlined />}
              onClick={() => {
                listQ.refetch();
                if (activeRow?.id && !detailCollapsed) detailQ.refetch();
              }}
            />
          </Tooltip>

          <Tooltip title="Xuất Excel danh sách">
            <Button icon={<FileExcelOutlined />} loading={exporting} onClick={() => handleExportExcel(false)} />
          </Tooltip>

          <Tooltip title="Cài đặt cột hiển thị">
            <Button icon={<SettingOutlined />} onClick={openColSettings} />
          </Tooltip>

          {extraToolbarButtons}

          {canCreate && (
            <SplitActionButton
              label={createLabel}
              icon={<PlusOutlined />}
              size="md"
              variant="outline"
              onPrimaryClick={() => onCreateDefault?.()}
              menuItems={createMenuItems}
            />
          )}
        </Space>
      </div>

      {/* Bảng trên (Master) */}
      <Table
        rowKey="id"
        size="small"
        bordered
        loading={listQ.isLoading}
        dataSource={rows}
        columns={visibleMasterColumns}
        pagination={false}
        scroll={{ x: 'max-content', y: detailCollapsed ? 460 : 300 }}
        rowSelection={{
          selectedRowKeys,
          onChange: (keys) => setSelectedRowKeys(keys),
        }}
        rowClassName={(record) => (activeRow?.id === record.id ? 'wh-doc-row-selected' : '')}
        onRow={(record) => ({
          onClick: () => setActiveRow(record),
          onDoubleClick: () => onOpenRow?.(record),
        })}
        onChange={(_, __, sorter) => {
          const s = Array.isArray(sorter) ? sorter[0] : sorter;
          const colDef = configurableCols.find((c) => c.key === s?.columnKey || c.dataIndex === s?.field);
          if (s?.order && colDef?.sortKey) {
            setSortBy(colDef.sortKey);
            setSortDir(s.order === 'ascend' ? 'asc' : 'desc');
          } else {
            setSortBy(undefined);
            setSortDir(undefined);
          }
          setPage(1);
        }}
        summary={renderMasterSummary}
      />

      {/* Thanh phân trang kiểu MISA (A4) */}
      <div className="wh-list-footer">
        <Typography.Text type="secondary" style={{ fontSize: 13 }}>
          Tổng số: <Typography.Text strong>{total.toLocaleString('vi-VN')}</Typography.Text> bản ghi
        </Typography.Text>
        <Space size={12} wrap>
          <Select placeholder="Chọn số bản ghi trên mỗi trang"
            size="small"
            value={pageSize}
            style={{ width: 195 }}
            onChange={(v) => {
              setPageSize(v);
              setPage(1);
              setSelectedRowKeys([]);
            }}
            options={[
              { value: 20, label: '20 bản ghi trên 1 trang' },
              { value: 50, label: '50 bản ghi trên 1 trang' },
              { value: 100, label: '100 bản ghi trên 1 trang' },
            ]}
          />
          <Pagination
            size="small"
            current={page}
            pageSize={pageSize}
            total={total}
            showSizeChanger={false}
            itemRender={(p, type, originalElement) => {
              if (type === 'prev') return <a>Trước</a>;
              if (type === 'next') return <a>Sau</a>;
              return originalElement;
            }}
            onChange={(nextPage) => {
              setPage(nextPage);
              setSelectedRowKeys([]);
            }}
          />
        </Space>
      </div>

      {/* Thanh kéo chia đôi + nút tròn nhỏ mũi tên mảnh ở giữa (Kiểu A – A3) */}
      {detailColumns && (
        <div
          className={`wh-splitter-bar${detailCollapsed ? ' wh-splitter-bar--collapsed' : ''}`}
          onMouseDown={(e) => {
            if (detailCollapsed) return;
            if (e.target.closest('button')) return;
            draggingRef.current = true;
            startYRef.current = e.clientY;
            startHRef.current = detailHeight;
          }}
        >
          <div className="wh-splitter-line" />
          <Tooltip title={detailCollapsed ? 'Mở rộng bảng chi tiết' : 'Thu gọn bảng chi tiết'}>
            <button
              type="button"
              className="wh-splitter-toggle"
              onClick={() => setDetailCollapsed((v) => !v)}
              aria-label={detailCollapsed ? 'Mở rộng bảng chi tiết' : 'Thu gọn bảng chi tiết'}
            >
              <ThinChevron direction={detailCollapsed ? 'up' : 'down'} size={12} />
            </button>
          </Tooltip>
        </div>
      )}

      {/* Bảng dưới ("Chi tiết") */}
      {detailColumns && !detailCollapsed && (
        <div className="wh-detail-pane" style={{ minHeight: detailHeight }}>
          <div className="wh-detail-header">
            <Space size={8}>
              <Typography.Text strong>Chi tiết</Typography.Text>
              {activeRow && (
                <Typography.Text type="secondary">
                  — {activeRow.docNo || (activeRow.serialNo ? `${activeRow.serialNo}/${activeRow.invoiceNo}` : `#${activeRow.id}`)}
                  {detailLines.length ? ` (${detailLines.length} dòng)` : ''}
                </Typography.Text>
              )}
            </Space>
            {activeRow && (
              <Typography.Link style={{ fontSize: 12 }} onClick={() => onOpenRow?.(activeRow)}>
                Mở chứng từ
              </Typography.Link>
            )}
          </div>
          <div style={{ flex: 1, overflow: 'auto' }}>
            {!activeRow ? (
              <div style={{ padding: 20, textAlign: 'center' }}>
                <Typography.Text type="secondary">Chọn một chứng từ ở bảng trên để xem chi tiết.</Typography.Text>
              </div>
            ) : detailQ.isLoading ? (
              <div style={{ padding: 24, textAlign: 'center' }}>
                <Spin size="small" />
              </div>
            ) : (
              <Table
                rowKey={(r, idx) => r.id ?? `${r.itemId ?? 'row'}-${idx}`}
                size="small"
                bordered
                dataSource={detailLines}
                columns={displayedDetailColumns}
                pagination={false}
                scroll={{ x: 'max-content', y: Math.max(110, detailHeight - 72) }}
                summary={renderDetailSummary}
              />
            )}
          </div>
        </div>
      )}

      {/* Hộp thoại Cài đặt cột hiển thị (A1 & A5: dùng chung công ty, chỉ ADMIN lưu) */}
      <Modal
        open={colModalOpen}
        onCancel={() => setColModalOpen(false)}
        title={`Cài đặt cột hiển thị – ${title}`}
        width={520}
        footer={
          isAdmin ? (
            <Space style={{ width: '100%', justifyContent: 'space-between' }}>
              <Button onClick={resetDefaultCols}>Khôi phục mặc định</Button>
              <Space>
                <Button onClick={() => setColModalOpen(false)}>Đóng</Button>
                <Button type="primary" loading={savingCols} onClick={saveColSettings}>
                  Lưu cấu hình dùng chung
                </Button>
              </Space>
            </Space>
          ) : (
            <Button onClick={() => setColModalOpen(false)}>Đóng</Button>
          )
        }
      >
        {isAdmin && <Button icon={<PlusOutlined />} style={{ marginBottom: 12 }}
          onClick={() => { setColModalOpen(false); setFieldSettingsOpen(true); }}>Thêm trường chứng từ</Button>}
        {!isAdmin && (
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 12 }}
            message="Cấu hình cột áp dụng chung cho toàn công ty. Chỉ Quản trị viên (ADMIN) mới được thay đổi."
          />
        )}
        {colCfgQ.data?.updatedByName && (
          <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 8 }}>
            Cập nhật gần nhất bởi {colCfgQ.data.updatedByName}
          </Typography.Paragraph>
        )}
        <div style={{ maxHeight: 340, overflowY: 'auto', border: '1px solid #f0f0f0', borderRadius: 6, padding: 8 }}>
          {draftColConfig.map((item, idx) => {
            const def = configurableCols.find((c) => c.key === item.key);
            if (!def) return null;
            return (
              <div
                key={item.key}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '5px 6px',
                  borderBottom: idx < draftColConfig.length - 1 ? '1px solid #f5f5f5' : 'none',
                }}
              >
                <Checkbox title="Chọn"
                  checked={item.visible}
                  disabled={!isAdmin}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setDraftColConfig((prev) =>
                      prev.map((c) => (c.key === item.key ? { ...c, visible: checked } : c)),
                    );
                  }}
                >
                  {typeof def.title === 'string' ? def.title : def.exportTitle || def.key}
                </Checkbox>
                {isAdmin && (
                  <Space size={4}>
                    <Button
                      size="small"
                      type="text"
                      icon={<ArrowUpOutlined />}
                      disabled={idx === 0}
                      onClick={() => moveCol(idx, -1)}
                    />
                    <Button
                      size="small"
                      type="text"
                      icon={<ArrowDownOutlined />}
                      disabled={idx === draftColConfig.length - 1}
                      onClick={() => moveCol(idx, 1)}
                    />
                  </Space>
                )}
              </div>
            );
          })}
        </div>
      </Modal>
      {isAdmin && <DocumentFieldSettings type={fieldType} open={fieldSettingsOpen} onClose={() => setFieldSettingsOpen(false)} />}
    </div>
  );
}
