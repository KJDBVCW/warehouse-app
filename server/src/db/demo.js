import { APPROVAL_DOC_TYPES } from '../core/permissions/catalog.js';

const ACCOUNT_ROLES = {
  keeper: 'STOREKEEPER', accountant: 'WH_ACCOUNTANT', staff: 'WH_STAFF', staffGoods: 'WH_STAFF',
  director: 'BOD', purchaser: 'PURCHASER', seller: 'SALES', production: 'PRODUCTION', board: 'STOCKTAKE_BOARD',
};
const NAMES = {
  keeper: 'Thủ kho', accountant: 'Kế toán kho', staff: 'Nhân viên kho', staffGoods: 'Nhân viên kho hàng hóa',
  director: 'Ban giám đốc', purchaser: 'Nhân viên mua', seller: 'Nhân viên bán', production: 'Điều phối sản xuất', board: 'Hội đồng kiểm kê',
};
const INVENTORY = ['INV_RECEIPT', 'INV_ISSUE', 'INV_TRANSFER', 'INV_ASSEMBLY', 'OPENING_BALANCE'];
const WRITE = ['create', 'update'];
const ROLE_PERMISSIONS = {
  STOREKEEPER: [...INVENTORY, 'PRODUCTION_ORDER', 'PURCHASE_ORDER', 'SALES_ORDER'].map((code) => [code, ['view', 'approve']]),
  WH_ACCOUNTANT: [...INVENTORY, 'PRODUCTION_ORDER', 'PURCHASE_ORDER', 'SALES_ORDER'].map((code) => [code, ['view', 'approve']]),
  WH_STAFF: [...INVENTORY, 'STOCKTAKE'].map((code) => [code, ['view', ...WRITE]]),
  BOD: [['STOCKTAKE', ['view', 'approve']], ['DASHBOARD', ['view']], ['REPORT', ['view']]],
  STOCKTAKE_BOARD: [['STOCKTAKE', ['view', 'approve']]],
  PURCHASER: [['PURCHASE_ORDER', ['view', ...WRITE]], ['INV_RECEIPT', ['view']]],
  SALES: [['SALES_ORDER', ['view', ...WRITE]], ['INV_ISSUE', ['view']]],
  PRODUCTION: [['PRODUCTION_ORDER', ['view', ...WRITE, 'run']]],
};

const FAMILIES = [
  { code: 'PP', name: 'Hạt nhựa PP', type: 'raw', warehouse: 0, unit: 'KG', price: 26000 },
  { code: 'TP', name: 'Chai nhựa', type: 'finished', warehouse: 1, unit: 'CAI', price: 6500 },
  { code: 'BB', name: 'Bao bì đóng gói', type: 'goods', warehouse: 2, unit: 'CAI', price: 2100 },
  { code: 'PL', name: 'Phế liệu nhựa', type: 'scrap', warehouse: 3, unit: 'KG', price: 4300 },
  { code: 'PG', name: 'Phụ gia nhựa', type: 'raw', warehouse: 0, unit: 'KG', price: 34800 },
  { code: 'HM', name: 'Hạt màu', type: 'raw', warehouse: 0, unit: 'KG', price: 40500 },
  { code: 'CB', name: 'Bộ sản phẩm', type: 'finished', warehouse: 1, unit: 'CAI', price: 8400 },
];
const WAREHOUSES = [
  ['NVL', 'Kho nguyên vật liệu', 'raw'], ['TP', 'Kho thành phẩm', 'finished'],
  ['HH', 'Kho hàng hóa', 'goods'], ['PL', 'Kho phế liệu tái chế', 'recycling'],
];
const PACKAGING_PER_TRANSFER = 2;

const dateText = (date) => date.toISOString().slice(0, 10);
const localToday = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short' }).format(new Date());

async function createCatalog(admin, months, itemCount, today) {
  const warehouses = [];
  for (const [code, name, type] of WAREHOUSES) {
    const warehouse = await admin('POST', '/warehouses', { code, name, type });
    const bins = [];
    for (const area of ['A', 'B', 'C']) {
      const zone = await admin('POST', '/zones', { warehouseId: warehouse.id, code: area, name: `Khu ${area}`, type: 'storage' });
      for (let number = 1; number <= 8; number += 1) {
        bins.push(await admin('POST', '/bins', { zoneId: zone.id, code: `${area}-${number}`, allowMixedItems: true }));
      }
    }
    warehouses.push({ ...warehouse, bins });
  }
  const units = {};
  for (const [code, name] of [['KG', 'Kilôgam'], ['CAI', 'Cái']]) {
    units[code] = await admin('POST', '/units', { code, name });
  }
  const groups = [];
  for (const family of FAMILIES) {
    groups.push(await admin('POST', '/item-groups', { code: family.code, name: family.name }));
  }
  const items = [];
  for (let i = 0; i < itemCount; i += 1) {
    const familyIndex = i % FAMILIES.length;
    const family = FAMILIES[familyIndex];
    const variant = Math.floor(i / FAMILIES.length) + 1;
    const serial = String(variant).padStart(3, '0');
    const warehouse = warehouses[family.warehouse];
    const baseUnitId = units[family.unit].id;
    const lotTracked = i === 4;
    const item = await admin('POST', '/items', {
      code: `${family.code}-${serial}`, name: `${family.name} ${serial}`, itemType: family.type,
      groupId: groups[familyIndex].id, defaultWarehouseId: warehouse.id, baseUnitId,
      lotTracked, minStock: i % 11 === 0 ? 50 : 5, plannedCost: family.price + (variant - 1) * 120,
    });
    items.push({ ...item, warehouseIndex: family.warehouse, binId: warehouse.bins[variant % warehouse.bins.length].id });
  }
  const supplier = await admin('POST', '/partners', { code: 'NCC-DEMO', name: 'Nhà cung cấp Nhựa Demo', isSupplier: true });
  const customer = await admin('POST', '/partners', { code: 'KH-DEMO', name: 'Khách hàng Bao bì Demo', isCustomer: true });
  const [polymer, bottle, packaging, , , , combo] = items;
  for (const product of [bottle, ...items.filter((item) => item.code.startsWith('TP-')).slice(1, 4)]) {
    await admin('POST', '/boms', { itemId: product.id, bomType: 'production', baseQty: 10,
      lines: [{ itemId: polymer.id, unitId: polymer.baseUnitId, qty: 2 }] });
  }
  for (const product of [combo, ...items.filter((item) => item.code.startsWith('CB-')).slice(1, 3)]) {
    await admin('POST', '/boms', { itemId: product.id, bomType: 'assembly', baseQty: 1,
      lines: [{ itemId: bottle.id, unitId: bottle.baseUnitId, qty: 2 }, { itemId: packaging.id, unitId: packaging.baseUnitId, qty: 1 }] });
  }
  return { warehouses, items, supplier, customer, months, today };
}

async function createDemoAccounts(admin, login, password, warehouses) {
  const roles = new Map((await admin('GET', '/roles')).map((role) => [role.code, role.id]));
  const extras = {
    STOREKEEPER: [['INV_TRANSFER', ['update']], ['WH_CHART', ['view']], ['DOC_SEARCH', ['view']]],
    WH_STAFF: [['WH_CHART', ['view']], ['DOC_SEARCH', ['view']]],
    WH_ACCOUNTANT: [['COSTING', ['view', 'run']], ['PERIOD_LOCK', ['view', 'run']], ['WH_CHART', ['view']],
      ['DASHBOARD', ['view']], ['INVOICE', ['view', ...WRITE]], ['REPORT', ['view', 'print', 'export']], ['DOC_SEARCH', ['view', 'export']]],
  };
  for (const [role, entries] of Object.entries(ROLE_PERMISSIONS)) {
    const grants = [...entries, ...(extras[role] ?? [])];
    const permissions = new Map();
    for (const [functionCode, actions] of grants) {
      for (const action of actions) permissions.set(`${functionCode}:${action}`, { functionCode, action });
    }
    await admin('PUT', `/roles/${roles.get(role)}/permissions`, { permissions: [...permissions.values()] });
  }
  await admin('PUT', '/approval-configs', {
    items: APPROVAL_DOC_TYPES.flatMap(({ code, defaults }) => defaults.map((role, i) => ({
      docType: code, level: i + 1, roleId: roles.get(role ?? (i === 0 ? 'STOREKEEPER' : 'WH_ACCOUNTANT')),
    }))),
  });

  const accounts = {};
  for (const [key, role] of Object.entries(ACCOUNT_ROLES)) {
    const username = `demo-${key.toLowerCase()}`;
    const user = await admin('POST', '/users', { username, fullName: `${NAMES[key]} Demo`, password, roleCodes: [role] });
    const scope = key === 'staffGoods' ? [warehouses[2].id] : warehouses.map((warehouse) => warehouse.id);
    await admin('PUT', `/users/${user.id}/warehouses`, { warehouseIds: scope });
    accounts[key] = await login(username, password);
  }
  return accounts;
}

function itemLine(item, qty, fields = {}) {
  return { itemId: item.id, unitId: item.baseUnitId, binId: item.binId, qty, ...fields };
}

function asLineDocument(item, qty, unitPrice) {
  return { itemId: item.id, unitId: item.baseUnitId, qty, unitPrice, taxRate: 10 };
}

export async function populateDemo({ admin, login, password, months = 12, itemCount = 500, progress = () => {} }) {
  const today = localToday();
  const [year, month] = today.split('-').map(Number);
  const catalog = await createCatalog(admin, months, itemCount, today);
  const users = await createDemoAccounts(admin, login, password, catalog.warehouses);
  await seedOperations(catalog, users, year, month, progress);
}

async function seedOperations({ warehouses, items, supplier, customer, months, today }, users, year, month, progress) {
  const [rawWarehouse, finishedWarehouse, goodsWarehouse, scrapWarehouse] = warehouses;
  const [polymer, bottle, packaging, scrap, , , combo] = items;
  const { staff, keeper, accountant, purchaser, seller, production, board, director } = users;
  const inventoryPath = '/inventory-documents';
  const first = new Date(Date.UTC(year, month - 1 - months, 1));

  async function approve(path, creator, doc, level1 = keeper, level2 = accountant) {
    const documentPath = `${path}/${doc.id}`;
    const submitted = await creator('POST', `${documentPath}/submit`, { version: doc.version });
    const approved = await level1('POST', `${documentPath}/approve`, { version: submitted.version });
    return level2('POST', `${documentPath}/approve`, { version: approved.version });
  }

  async function createApproved(path, creator, data, level1, level2) {
    const doc = await creator('POST', path, data);
    return approve(path, creator, doc, level1, level2);
  }

  async function post(date, data) {
    return createApproved(inventoryPath, staff, { docDate: date, postingDate: date, ...data });
  }

  const expiry = dateText(new Date(Date.parse(today) + 20 * 86_400_000));
  for (const [i, warehouse] of warehouses.entries()) {
    await post(dateText(first), { docType: 'DK', reason: 'opening', warehouseId: warehouse.id, note: 'Tồn đầu kỳ dữ liệu mẫu',
      lines: items.filter((item) => item.warehouseIndex === i).map((item) => {
        const qty = item.id === packaging.id ? Math.max(35, PACKAGING_PER_TRANSFER * months + 5) : 35;
        return itemLine(item, qty, {
          unitCost: item.plannedCost,
          ...(item.lotTracked ? { newLot: { lotNo: 'PG-DEMO-DAUKY', mfgDate: dateText(first), expDate: expiry } } : {}),
        });
      }) });
  }

  for (let offset = 0; offset < months; offset += 1) {
    const start = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + offset, 1));
    const period = dateText(start).slice(0, 7);
    const day = (n) => `${period}-${String(n).padStart(2, '0')}`;
    const onDate = (n) => ({ docDate: day(n), postingDate: day(n) });
    const receivedQty = 60 + 5 * (offset % 4);
    const purchasePrice = polymer.plannedCost + 500 * (offset % 3);
    const purchase = await createApproved('/purchase-orders', purchaser, {
      ...onDate(2), supplierId: supplier.id, note: 'Mua hạt nhựa cho phân xưởng', lines: [asLineDocument(polymer, receivedQty, purchasePrice)],
    });
    const receiptIds = [];
    let firstReceipt;
    for (const [date, qty] of [[3, 20], [5, receivedQty - 20]]) {
      const receipt = await post(day(date), { docType: 'NK', reason: 'purchase', warehouseId: rawWarehouse.id,
        partnerId: supplier.id, sourceType: 'DMH', sourceId: purchase.id,
        lines: [itemLine(polymer, qty, { unitCost: purchasePrice, sourceLineId: purchase.lines[0].id })] });
      receiptIds.push(receipt.id);
      firstReceipt ??= receipt;
    }
    const supplierReturn = await post(day(5), { docType: 'XK', reason: 'supplier_return', warehouseId: rawWarehouse.id,
      partnerId: supplier.id, sourceType: 'NK', sourceId: firstReceipt.id,
      lines: [itemLine(polymer, 2, { unitCost: purchasePrice, sourceLineId: firstReceipt.lines[0].id })] });
    const order = await createApproved('/production-orders', production, {
      ...onDate(6), itemId: bottle.id, plannedQty: 100, materialWarehouseId: rawWarehouse.id, finishedWarehouseId: finishedWarehouse.id,
      note: 'Sản xuất chai nhựa',
    });
    const productionSource = { sourceType: 'LSX', sourceId: order.id };
    await post(day(7), { docType: 'XK', reason: 'production_material', warehouseId: rawWarehouse.id, ...productionSource,
      lines: [itemLine(polymer, 20)] });
    await post(day(8), { docType: 'NK', reason: 'production_finished', warehouseId: finishedWarehouse.id, ...productionSource,
      lines: [itemLine(bottle, 100, { unitCost: bottle.plannedCost })] });
    await post(day(8), { docType: 'NK', reason: 'production_scrap', warehouseId: scrapWarehouse.id, ...productionSource,
      lines: [itemLine(scrap, 1, { unitCost: scrap.plannedCost })] });
    const latest = await production('GET', `/production-orders/${order.id}`);
    await production('POST', `/production-orders/${order.id}/close`, { version: latest.version, comment: 'Đã hoàn thành lệnh mẫu.' });

    const transfer = await post(day(9), { docType: 'CK', reason: 'transfer', warehouseId: goodsWarehouse.id,
      destWarehouseId: finishedWarehouse.id, note: 'Chuyển bao bì sang kho thành phẩm', lines: [itemLine(packaging, PACKAGING_PER_TRANSFER)] });
    const destinationBin = finishedWarehouse.bins[0].id;
    const received = await keeper('POST', `${inventoryPath}/${transfer.id}/receive`, { version: transfer.version, receivedDate: day(10),
      lines: [{ lineId: transfer.lines[0].id, destBinId: destinationBin, receivedQty: PACKAGING_PER_TRANSFER + (offset === 0 ? 1 : 0) }] });
    if (offset === 0) {
      await keeper('POST', `/transfer-discrepancies/${received.discrepancies[0].id}/resolve`, {
        resolutionType: 'return_surplus_physical', note: 'Trả lại bao bì nhận thừa, chưa đưa vào tồn kho đến.',
      });
    }
    await post(day(11), { docType: 'LR', reason: 'assembly', warehouseId: finishedWarehouse.id, note: 'Ghép bộ sản phẩm', lines: [
      itemLine(bottle, 4, { lineRole: 'component' }), itemLine(packaging, 2, { lineRole: 'component', binId: destinationBin }),
      itemLine(combo, 2, { lineRole: 'finished' }),
    ] });

    const shippedQty = 40 + 3 * (offset % 5);
    const salesPrice = 12500;
    const sale = await createApproved('/sales-orders', seller, { ...onDate(12), customerId: customer.id,
      note: 'Bán chai nhựa', lines: [asLineDocument(bottle, shippedQty, salesPrice)] });
    const shipment = await post(day(13), { docType: 'XK', reason: 'sales', warehouseId: finishedWarehouse.id,
      partnerId: customer.id, sourceType: 'DBH', sourceId: sale.id,
      lines: [itemLine(bottle, shippedQty, { sourceLineId: sale.lines[0].id })] });
    const returned = await post(day(14), { docType: 'NK', reason: 'sales_return', warehouseId: finishedWarehouse.id,
      partnerId: customer.id, sourceType: 'XK', sourceId: shipment.id,
      lines: [itemLine(bottle, 2, { unitCost: shipment.lines[0].unitCost, sourceLineId: shipment.lines[0].id })] });

    for (const [direction, partner, lines, documentIds] of [
      ['purchase', supplier, [asLineDocument(polymer, receivedQty - 2, purchasePrice)], [...receiptIds, supplierReturn.id]],
      ['sales', customer, [asLineDocument(bottle, shippedQty - 2, salesPrice)], [shipment.id, returned.id]],
    ]) {
      const invoice = await accountant('POST', '/invoices', { direction, serialNo: 'DEMO', invoiceNo: period.replace('-', ''),
        invoiceDate: day(15), postingDate: day(15), partnerId: partner.id, lines });
      await accountant('PUT', `/invoices/${invoice.id}/documents`, { version: invoice.version, documentIds });
    }

    const stocktake = await staff('POST', '/stocktakes', { ...onDate(20), warehouseId: scrapWarehouse.id,
      scopeType: 'bin', scopeId: scrap.binId, note: 'Kiểm kê phế liệu cuối tháng' });
    const stocktakePath = `/stocktakes/${stocktake.id}`;
    const snapshot = await staff('POST', `${stocktakePath}/snapshot`, { version: stocktake.version });
    const count = await staff('PUT', `${stocktakePath}/counts`, { version: snapshot.version, lines: snapshot.lines.map((line) => ({
      binId: line.binId, itemId: line.itemId, lotId: line.lotId, countedQty: line.bookQty + (line.itemId === scrap.id ? 1 : 0),
      reason: 'Đối chiếu kiểm đếm mẫu', resolution: 'Ghi nhận số đếm thực tế',
    })) });
    await approve('/stocktakes', staff, count, board, director);

    const y = start.getUTCFullYear();
    const m = start.getUTCMonth() + 1;
    await accountant('POST', '/costing-runs', { year: y, month: m, scope: 'all' });
    const periods = await accountant('GET', `/periods?year=${y}`);
    await accountant('POST', `/periods/${periods.find((entry) => entry.month === m).id}/lock`, {});
    progress(period);
  }

  const pending = await staff('POST', inventoryPath, { docType: 'NK', reason: 'other', docDate: today, postingDate: today,
    warehouseId: rawWarehouse.id, note: 'Phiếu chờ duyệt của kỳ đang mở', lines: [itemLine(polymer, 5, { unitCost: polymer.plannedCost })] });
  await staff('POST', `${inventoryPath}/${pending.id}/submit`, { version: pending.version });
}
