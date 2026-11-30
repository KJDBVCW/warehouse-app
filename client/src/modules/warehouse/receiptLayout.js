export const COLUMN_KINDS = { text: 'Văn bản', number: 'Số', date: 'Ngày', list: 'Danh sách', computed: 'Tự tính' };

export const standardColumns = [
  ['item', 'Vật tư hàng hóa', 260, 'list'],
  ['unit', 'ĐVT', 110, 'list'],
  ['qty', 'Số lượng', 110, 'number'],
  ['lot', 'Lô', 220, 'list'],
  ['bin', 'Ô vị trí', 225, 'list'],
  ['cost', 'Đơn giá', 140, 'number'],
  ['amount', 'Thành tiền', 110, 'computed'],
].map(([field, label, width, kind]) => ({
  source: 'standard', field, label, width, kind, visible: true, pinned: false, readOnly: field === 'amount',
}));

export const isTotalColumn = (column) => column.source === 'standard' && ['amount', 'taxAmount'].includes(column.field);

export function standardVoucherColumns(docType) {
  if (['HD', 'DMH', 'DBH'].includes(docType)) {
    return [
      ...standardColumns.slice(0, 3),
      ...(docType === 'HD' ? [] : [{ ...standardColumns[2], field: 'progress', label: docType === 'DMH' ? 'Đã nhận' : 'Đã xuất / đã giao', width: 200 }]),
      standardColumns[5],
      { ...standardColumns[2], field: 'vat', label: 'Thuế suất (%)' },
      { ...standardColumns[6], label: 'Tiền hàng' },
      { ...standardColumns[6], field: 'taxAmount', label: 'Tiền thuế' },
    ];
  }
  const specialized = docType === 'LSX' ? [
    ['itemCode', 'Mã NVL', 120, 'text'], ['itemName', 'Tên NVL', 200, 'text'],
    ['baseUnitCode', 'ĐVT chính', 85, 'text'], ['bomBaseQty', 'Định mức', 100, 'computed'],
    ['issuedQty', 'Đã xuất', 100, 'computed'], ['returnedQty', 'Đã trả', 95, 'computed'],
    ['netUsedQty', 'Thực dùng', 100, 'computed'], ['varianceQty', 'Chênh lệch', 110, 'computed'],
  ] : docType === 'KK' ? [
    ['binCode', 'Ô', 105, 'text'], ['item', 'Mặt hàng', 200, 'text'], ['lotNo', 'Lô', 105, 'text'],
    ['baseUnitCode', 'ĐVT', 80, 'text'], ['bookQty', 'Tồn sổ sách', 95, 'computed'],
    ['countedQty', 'Thực tế', 150, 'number'], ['diffQty', 'Chênh lệch SL', 100, 'computed'],
    ['diffValue', 'GT chênh lệch', 115, 'computed'], ['reason', 'Nguyên nhân', 160, 'text'], ['resolution', 'Hướng xử lý', 160, 'text'],
  ] : null;
  return specialized ? specialized.map(([field, label, width, kind]) => ({
    source: 'standard', field, label, width, kind, visible: true, pinned: false, readOnly: false,
  })) : standardColumns;
}

export const columnNameKey = (name) => name.trim().normalize('NFC').toLocaleLowerCase('vi');
export const customColumn = (name) => ({
  source: 'custom', field: name, label: name, width: 190, kind: 'text', visible: true, pinned: false, readOnly: false,
});

export function receiptEditorLayout(template, titles, definitions, columns = standardColumns) {
  const defaults = [...columns, ...titles.map(customColumn)];
  const fields = new Map(defaults.map((column) => [`${column.source}:${column.field}`, column]));
  const lines = [];
  for (const saved of template?.layout?.lines ?? []) {
    const key = `${saved.source}:${saved.field}`;
    const current = fields.get(key);
    if (!current) continue;
    lines.push({ ...current, ...saved, kind: current.source === 'standard' ? current.kind : saved.kind });
    fields.delete(key);
  }
  lines.push(...fields.values());
  const infoSettings = new Map(template?.layout?.info.map((entry) => [entry.fieldId, entry]) ?? []);
  const info = definitions.map((field) => ({
    fieldId: field.id, label: field.label, visible: true, readOnly: false, ...infoSettings.get(field.id),
  }));
  return { lines, info };
}

export function arrangeReceiptColumns(columns, settings) {
  const cells = new Map(columns.filter((column) => column.receiptField).map((column) => [
    column.receiptSource + ':' + (column.receiptSource === 'custom' ? columnNameKey(column.receiptField) : column.receiptField),
    column,
  ]));
  const arranged = [];
  for (const option of settings) {
    const key = option.source + ':' + (option.source === 'custom' ? columnNameKey(option.field) : option.field);
    const column = cells.get(key);
    if (!column) continue;
    cells.delete(key);
    const label = option.source === 'standard' && typeof column.title === 'string' && column.title.endsWith(' *')
      ? option.label + ' *' : option.label;
    arranged.push({ ...column, key: column.key ?? key, title: label, width: option.width, fixed: option.pinned ? 'left' : undefined });
  }
  arranged.push(...cells.values());
  const pinned = arranged.filter((column) => column.fixed);
  const totals = columns.filter((column) => isTotalColumn({ source: column.receiptSource, field: column.receiptField }))
    .map((column) => arranged.find((entry) => entry.receiptField === column.receiptField && entry.receiptSource === 'standard') ?? column);
  const hasIndex = columns[0]?.title === '#' && !columns[0]?.receiptField;
  return [...(hasIndex ? [{ ...columns[0], fixed: pinned.length ? 'left' : undefined }] : []), ...pinned,
    ...arranged.filter((column) => !column.fixed && !totals.includes(column)), ...totals,
    ...columns.slice(hasIndex ? 1 : 0).filter((column) => !column.receiptField)];
}

export function labelStandardColumns(columns) {
  return columns.map((column) => ({ ...column, receiptField: column.key ?? column.dataIndex, receiptSource: 'standard' }));
}

export function arrangeVoucherDetails(columns, layout) {
  return layout ? arrangeReceiptColumns(labelStandardColumns(columns), layout.lines) : columns;
}
