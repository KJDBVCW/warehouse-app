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

export const columnNameKey = (name) => name.trim().normalize('NFC').toLocaleLowerCase('vi');
export const customColumn = (name) => ({
  source: 'custom', field: name, label: name, width: 190, kind: 'text', visible: true, pinned: false, readOnly: false,
});

export function receiptEditorLayout(template, titles, definitions) {
  const defaults = [...standardColumns, ...titles.map(customColumn)];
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
    const label = option.source === 'standard' && column.title.endsWith(' *') ? option.label + ' *' : option.label;
    arranged.push({ ...column, key: column.key ?? key, title: label, width: option.width, fixed: option.pinned ? 'left' : undefined });
  }
  arranged.push(...cells.values());
  const pinned = arranged.filter((column) => column.fixed);
  return [{ ...columns[0], fixed: pinned.length ? 'left' : undefined }, ...pinned,
    ...arranged.filter((column) => !column.fixed && column.receiptField !== 'amount'),
    arranged.find((column) => column.receiptField === 'amount'),
    ...columns.slice(1).filter((column) => !column.receiptField)];
}
