import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.js';
import { requirePermission, asyncHandler } from '../../middlewares/permission.js';
import { parsePaging, pageResult } from '../../core/paging.js';
import { allowedWarehouseIds, assertWarehouseAccess } from '../../core/warehouseScope.js';
import * as s from './schema.js';
import * as wh from './warehouses.js';
import * as items from './items.js';
import * as others from './others.js';
import * as labels from './labels.js';
import * as quality from './incomingQuality.js';
import * as imports from './imports.js';
import { getBinsForItem } from '../inventory/suggestions.js';

/**
 * Danh mục (GĐ2). Quy ước quyền:
 * - Danh sách tra cứu (kho, đơn vị, nhóm, vật tư, đối tác...) chỉ cần đăng nhập, vì mọi phiếu nghiệp vụ đều cần chọn.
 * - Thêm / sửa / ngừng theo dõi / nhập Excel kiểm tra quyền theo mã chức năng CAT_*.
 */
const router = Router();
router.use(requireAuth);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
const idOf = (req) => z.coerce.number().int().positive().parse(req.params.id);
const optBool = z.enum(['true', 'false']).optional().transform((v) => (v === undefined ? undefined : v === 'true'));
const optId = z.coerce.number().int().positive().optional();
const qualityStatus = z.enum(['pending', 'passed', 'failed']);
const ok = (res) => res.json({ data: { ok: true } });

/** Hai route ngừng theo dõi / dùng lại cho một loại danh mục. */
function statusRoutes(path, fn, setStatus) {
  router.post(`${path}/:id/deactivate`, requirePermission(fn, 'cancel'), (req, res) => {
    setStatus(idOf(req), 'inactive', req.user, req.ip);
    ok(res);
  });
  router.post(`${path}/:id/activate`, requirePermission(fn, 'update'), (req, res) => {
    setStatus(idOf(req), 'active', req.user, req.ip);
    ok(res);
  });
}

// ---------- Kho, khu, ô ----------
router.get('/warehouses', (req, res) => {
  const filters = s.listQuery.extend({ mine: optBool }).parse(req.query);
  res.json({ data: wh.listWarehouses(filters, filters.mine ? allowedWarehouseIds(req.user) : null) });
});
router.get('/warehouses/:id', (req, res) => res.json({ data: wh.getWarehouse(idOf(req)) }));
router.get('/warehouses/:id/tree', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  const warehouseId = idOf(req);
  assertWarehouseAccess(req.user, warehouseId);
  res.json({ data: wh.warehouseTree(warehouseId) });
});
router.post('/warehouses', requirePermission('CAT_WAREHOUSE', 'create'), (req, res) =>
  res.status(201).json({ data: wh.createWarehouse(s.warehouseSchema.parse(req.body), req.user, req.ip) }),
);
router.put('/warehouses/:id', requirePermission('CAT_WAREHOUSE', 'update'), (req, res) =>
  res.json({ data: wh.updateWarehouse(idOf(req), s.warehouseSchema.parse(req.body), req.user, req.ip) }),
);
statusRoutes('/warehouses', 'CAT_WAREHOUSE', wh.setWarehouseStatus);

router.get('/zones/:id', (req, res) => res.json({ data: wh.getZone(idOf(req)) }));
router.post('/zones', requirePermission('CAT_WAREHOUSE', 'create'), (req, res) =>
  res.status(201).json({ data: wh.createZone(s.zoneSchema.parse(req.body), req.user, req.ip) }),
);
router.put('/zones/:id', requirePermission('CAT_WAREHOUSE', 'update'), (req, res) =>
  res.json({ data: wh.updateZone(idOf(req), s.zoneSchema.parse(req.body), req.user, req.ip) }),
);
statusRoutes('/zones', 'CAT_WAREHOUSE', wh.setZoneStatus);

router.get('/racks', (req, res) => {
  const f = z.object({ warehouseId: optId, zoneId: optId, status: z.enum(['active', 'inactive']).optional() }).parse(req.query);
  res.json({ data: wh.listRacks(f) });
});
router.get('/racks/:id', (req, res) => res.json({ data: wh.getRack(idOf(req)) }));
router.post('/racks', requirePermission('CAT_WAREHOUSE', 'create'), (req, res) => {
  const input = s.rackSchema.parse(req.body);
  const zRow = wh.getZone(input.zoneId);
  assertWarehouseAccess(req.user, zRow.warehouseId);
  res.status(201).json({ data: wh.createRack(input, req.user, req.ip) });
});
router.put('/racks/:id', requirePermission('CAT_WAREHOUSE', 'update'), (req, res) => {
  const rid = idOf(req);
  const cur = wh.getRack(rid);
  assertWarehouseAccess(req.user, cur.warehouseId);
  res.json({ data: wh.updateRack(rid, s.rackUpdateSchema.parse(req.body), req.user, req.ip) });
});
router.post('/racks/:id/deactivate', requirePermission('CAT_WAREHOUSE', 'cancel'), (req, res) => {
  const rid = idOf(req);
  assertWarehouseAccess(req.user, wh.getRack(rid).warehouseId);
  wh.setRackStatus(rid, 'inactive', req.user, req.ip);
  ok(res);
});
router.post('/racks/:id/activate', requirePermission('CAT_WAREHOUSE', 'update'), (req, res) => {
  const rid = idOf(req);
  assertWarehouseAccess(req.user, wh.getRack(rid).warehouseId);
  wh.setRackStatus(rid, 'active', req.user, req.ip);
  ok(res);
});

router.get('/bins', (req, res) => {
  const f = z.object({ warehouseId: optId, zoneId: optId, rackId: optId, q: z.string().optional(), status: z.enum(['active', 'locked', 'inactive']).optional() }).parse(req.query);
  res.json({ data: wh.listBins(f) });
});
router.get('/bins/for-item', (req, res) => {
  const q = z
    .object({
      warehouseId: z.coerce.number().int().positive('Chọn kho.'),
      itemId: z.coerce.number().int().positive('Chọn mặt hàng.'),
      mode: z.enum(['inbound', 'outbound', 'stocktake']).optional().default('inbound'),
    })
    .parse(req.query);
  res.json({ data: getBinsForItem(q, req.user) });
});
router.get('/bins/:id', (req, res) => res.json({ data: wh.getBin(idOf(req)) }));
router.post('/bins', requirePermission('CAT_WAREHOUSE', 'create'), (req, res) =>
  res.status(201).json({ data: wh.createBin(s.binSchema.parse(req.body), req.user, req.ip) }),
);
router.put('/bins/:id', requirePermission('CAT_WAREHOUSE', 'update'), (req, res) =>
  res.json({ data: wh.updateBin(idOf(req), s.binSchema.parse(req.body), req.user, req.ip) }),
);
router.post('/bins/:id/status', requirePermission('CAT_WAREHOUSE', 'update'), (req, res) => {
  wh.setBinStatus(idOf(req), s.binStatusSchema.parse(req.body).status, req.user, req.ip);
  ok(res);
});
router.post('/bins/:id/deactivate', requirePermission('CAT_WAREHOUSE', 'cancel'), (req, res) => {
  wh.setBinStatus(idOf(req), 'inactive', req.user, req.ip);
  ok(res);
});
router.post('/bins/:id/activate', requirePermission('CAT_WAREHOUSE', 'update'), (req, res) => {
  wh.setBinStatus(idOf(req), 'active', req.user, req.ip);
  ok(res);
});

// ---------- Quyền theo kho của người dùng ----------
router.get('/users/:id/warehouses', requirePermission('SYS_USER', 'view'), (req, res) => res.json({ data: wh.getUserWarehouseIds(idOf(req)) }));
router.put('/users/:id/warehouses', requirePermission('SYS_USER', 'update'), (req, res) =>
  res.json({ data: wh.setUserWarehouses(idOf(req), s.userWarehousesSchema.parse(req.body).warehouseIds, req.user, req.ip) }),
);

// ---------- Nhóm, đơn vị, vật tư ----------
router.get('/item-groups', (req, res) => res.json({ data: items.listGroups() }));
router.post('/item-groups', requirePermission('CAT_ITEM', 'create'), (req, res) =>
  res.status(201).json({ data: items.createGroup(s.itemGroupSchema.parse(req.body), req.user, req.ip) }),
);
router.put('/item-groups/:id', requirePermission('CAT_ITEM', 'update'), (req, res) =>
  res.json({ data: items.updateGroup(idOf(req), s.itemGroupSchema.parse(req.body), req.user, req.ip) }),
);
statusRoutes('/item-groups', 'CAT_ITEM', items.setGroupStatus);

router.get('/units', (req, res) => res.json({ data: items.listUnits(s.listQuery.parse(req.query)) }));
router.post('/units', requirePermission('CAT_UNIT', 'create'), (req, res) =>
  res.status(201).json({ data: items.createUnit(s.unitSchema.parse(req.body), req.user, req.ip) }),
);
router.put('/units/:id', requirePermission('CAT_UNIT', 'update'), (req, res) =>
  res.json({ data: items.updateUnit(idOf(req), s.unitSchema.parse(req.body), req.user, req.ip) }),
);
statusRoutes('/units', 'CAT_UNIT', items.setUnitStatus);

router.get('/items', (req, res) => {
  const paging = parsePaging(req.query);
  const f = s.listQuery
    .extend({ groupId: optId, itemType: z.enum(Object.keys(s.ITEM_TYPES)).optional(), lotTracked: optBool })
    .parse(req.query);
  const { rows, total } = items.listItems(f, paging);
  res.json(pageResult(rows, total, paging));
});
router.get('/items/:id', (req, res) => res.json({ data: items.getItem(idOf(req)) }));
router.post('/items', requirePermission('CAT_ITEM', 'create'), (req, res) =>
  res.status(201).json({ data: items.createItem(s.itemSchema.parse(req.body), req.user, req.ip) }),
);
router.put('/items/:id', requirePermission('CAT_ITEM', 'update'), (req, res) =>
  res.json({ data: items.updateItem(idOf(req), s.itemSchema.parse(req.body), req.user, req.ip) }),
);
router.put('/items/:id/units', requirePermission('CAT_ITEM', 'update'), (req, res) =>
  res.json({ data: items.setItemUnits(idOf(req), s.itemUnitsSchema.parse(req.body).units, req.user, req.ip) }),
);
router.put('/items/:id/bins', requirePermission('CAT_ITEM', 'update'), (req, res) =>
  res.json({ data: items.setItemBins(idOf(req), s.itemBinsSchema.parse(req.body).bins, req.user, req.ip) }),
);
router.get('/items/:id/image', (req, res) => res.sendFile(items.itemImagePath(idOf(req))));
router.post('/items/:id/image', requirePermission('CAT_ITEM', 'update'), upload.single('file'), (req, res) => {
  items.saveItemImage(idOf(req), req.file, req.user, req.ip);
  ok(res);
});
router.delete('/items/:id/image', requirePermission('CAT_ITEM', 'update'), (req, res) => {
  items.deleteItemImage(idOf(req), req.user, req.ip);
  ok(res);
});
statusRoutes('/items', 'CAT_ITEM', items.setItemStatus);

// ---------- Định mức ----------
router.get('/boms', requirePermission('CAT_BOM', 'view'), (req, res) => {
  const f = z
    .object({ itemId: optId, bomType: z.enum(['production', 'assembly']).optional(), q: z.string().optional(), active: optBool })
    .parse(req.query);
  res.json({ data: others.listBoms(f) });
});
router.get('/boms/:id', requirePermission('CAT_BOM', 'view'), (req, res) => res.json({ data: others.getBom(idOf(req)) }));
router.post('/boms', requirePermission('CAT_BOM', 'create'), (req, res) =>
  res.status(201).json({ data: others.createBom(s.bomSchema.parse(req.body), req.user, req.ip) }),
);
router.put('/boms/:id', requirePermission('CAT_BOM', 'update'), (req, res) =>
  res.json({ data: others.updateBom(idOf(req), s.bomSchema.parse(req.body), req.user, req.ip) }),
);

// ---------- Đối tác ----------
router.get('/partners', (req, res) => {
  const paging = parsePaging(req.query);
  const f = s.listQuery.extend({ role: z.enum(['customer', 'supplier']).optional() }).parse(req.query);
  const { rows, total } = others.listPartners(f, paging);
  res.json(pageResult(rows, total, paging));
});
router.get('/partners/:id', (req, res) => res.json({ data: others.getPartner(idOf(req)) }));
router.post('/partners', requirePermission('CAT_PARTNER', 'create'), (req, res) =>
  res.status(201).json({ data: others.createPartner(s.partnerSchema.parse(req.body), req.user, req.ip) }),
);
router.put('/partners/:id', requirePermission('CAT_PARTNER', 'update'), (req, res) =>
  res.json({ data: others.updatePartner(idOf(req), s.partnerSchema.parse(req.body), req.user, req.ip) }),
);
statusRoutes('/partners', 'CAT_PARTNER', others.setPartnerStatus);

// ---------- Lô ----------
router.get('/lots', requirePermission('CAT_LOT', 'view'), (req, res) => {
  const paging = parsePaging(req.query);
  const f = z
    .object({
      q: z.string().optional(),
      itemId: optId,
      status: z.enum(Object.keys(s.LOT_STATUSES)).optional(),
      expiringWithinDays: z.coerce.number().int().min(0).max(3650).optional(),
    })
    .parse(req.query);
  const { rows, total } = others.listLots(f, paging);
  res.json(pageResult(rows, total, paging));
});
router.get('/lots/:id', requirePermission('CAT_LOT', 'view'), (req, res) => res.json({ data: others.getLot(idOf(req)) }));
router.get('/lots/:id/trace', requirePermission('CAT_LOT', 'view'), (req, res) => res.json({ data: others.traceLot(idOf(req)) }));
router.get('/incoming-quality', requirePermission('LOT_QUALITY', 'view'), (req, res) => {
  const filters = z.object({ status: qualityStatus.optional(), q: z.string().trim().max(120).optional() }).parse(req.query);
  const paging = parsePaging(req.query);
  const { rows, total } = quality.listIncomingChecks(filters, paging, req.user);
  res.json(pageResult(rows, total, paging));
});
router.get('/incoming-quality/supplier-performance', requirePermission('LOT_QUALITY', 'view'), (req, res) => {
  const filters = z.object({
    warehouseId: optId,
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  }).refine((v) => !v.from || !v.to || v.from <= v.to, {
    path: ['to'], message: 'Ngày kết thúc phải bằng hoặc sau ngày bắt đầu.',
  }).parse(req.query);
  res.json({ data: quality.listSupplierQualityPerformance(filters, req.user) });
});
router.post('/incoming-quality/:id/result', requirePermission('LOT_QUALITY', 'approve'), (req, res) => {
  const input = z.object({
    status: z.enum(['passed', 'failed']), criteria: z.string().trim().min(1).max(500),
    resultNote: z.string().trim().min(1).max(1000), evidenceRef: z.string().trim().max(300).optional(),
  }).parse(req.body);
  res.json({ data: quality.recordIncomingCheck(idOf(req), input, req.user, req.ip) });
});
router.post('/lots/:id/status', requirePermission('CAT_LOT', 'update'), (req, res) =>
  res.json({ data: others.setLotStatus(idOf(req), s.lotStatusSchema.parse(req.body).status, req.user, req.ip) }),
);

// ---------- Nhãn vị trí kệ & ô (chữ to dễ đọc, không dùng mã vạch/hình quét) ----------
router.post(
  '/labels/locations',
  requirePermission('CAT_WAREHOUSE', 'print'),
  asyncHandler(async (req, res) => {
    const { type, ids } = z
      .object({ type: z.enum(['bin', 'rack']), ids: z.array(z.number().int().positive()).min(1).max(2000) })
      .parse(req.body);
    const pdf = await labels.buildLocationLabelsPdf(type, ids, req.user);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="nhan-vi-tri-${type}.pdf"`);
    res.send(pdf);
  }),
);

// ---------- Nhập Excel ----------
const IMPORT_PERM = {
  items: 'CAT_ITEM',
  bins: 'CAT_WAREHOUSE',
  'opening-balance': 'OPENING_BALANCE',
  'stocktake-counts': 'STOCKTAKE',
};
const importPerm = (req, res, next) => {
  const fn = IMPORT_PERM[req.params.template];
  if (!fn) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Mẫu nhập không tồn tại.', details: [] } });
  return requirePermission(fn, 'import')(req, res, next);
};

router.get(
  '/imports/:template/sample',
  importPerm,
  asyncHandler(async (req, res) => {
    const buf = await imports.buildSample(req.params.template);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="mau-nhap-${req.params.template}.xlsx"`);
    res.send(buf);
  }),
);
router.post(
  '/imports/:template/validate',
  importPerm,
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const options = { stocktakeId: req.query.stocktakeId ?? req.body?.stocktakeId };
    const { template, totalRows, errors } = await imports.validateImport(req.params.template, req.file?.buffer, req.user, options);
    res.json({ data: { template, totalRows, errorCount: errors.length, errors: errors.slice(0, 500) } });
  }),
);
router.post(
  '/imports/:template/commit',
  importPerm,
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const options = { stocktakeId: req.query.stocktakeId ?? req.body?.stocktakeId };
    res.json({ data: await imports.commitImport(req.params.template, req.file?.buffer, req.user, req.ip, req.file, options) });
  }),
);

export default router;
