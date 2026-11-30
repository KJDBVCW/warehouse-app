import { useEffect, useState } from 'react';
import { columnNameKey, receiptEditorLayout, standardVoucherColumns } from './receiptLayout.js';

export default function useVoucherTemplate({ docType, documentId, open, definitions, editing, lineTable }) {
  const [standard, setStandard] = useState(false);
  const [template, setTemplate] = useState(null);
  const [activeTab, setActiveTab] = useState('detail');
  useEffect(() => {
    setStandard(false);
    setTemplate(null);
    setActiveTab('detail');
  }, [docType, documentId, open]);

  useEffect(() => {
    if (editing && template) lineTable?.includeTitles(template.columns);
    // Chỉ bổ sung các cột khi chuyển sang chế độ sửa hoặc đổi mẫu.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, template]);

  function showDetail() {
    setStandard(false);
    setActiveTab('detail');
  }

  useEffect(() => {
    if (!open) return undefined;
    const onShortcut = (event) => {
      if (!event.altKey || !event.shiftKey || event.code !== 'KeyD') return;
      event.preventDefault();
      showDetail();
    };
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, [open]);

  const columns = standardVoucherColumns(docType);
  const layout = template ? receiptEditorLayout(template, template.columns, definitions, columns) : null;
  const customSettings = layout ? new Map(layout.lines.filter((column) => column.source === 'custom')
    .map((column) => [columnNameKey(column.field), column])) : undefined;
  return {
    standard, layout, customSettings, activeTab, setActiveTab,
    menu: {
      docType, columns, standard, definitions,
      titles: lineTable?.table.columns.map((column) => column.title) ?? [],
      allowCustomColumns: !!lineTable,
      onStandard: () => { setStandard(true); setTemplate(null); setActiveTab('detail'); },
      onDetail: showDetail,
      onApply: (next) => { setTemplate(next); showDetail(); },
    },
  };
}
