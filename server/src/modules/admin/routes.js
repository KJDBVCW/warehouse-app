import { Router } from 'express';
import { z } from 'zod';
import { requirePermission, asyncHandler } from '../../middlewares/permission.js';
import { requireAuth } from '../../middlewares/auth.js';
import { notFound } from '../../core/errors/index.js';
import { parsePaging, pageResult } from '../../core/paging.js';
import { ACTIONS, FUNCTIONS } from '../../core/permissions/catalog.js';
import * as backups from '../../core/backup.js';
import { createCompleteBackup, listCompleteBackups, rehearseCompleteBackup } from '../../core/completeBackup.js';
import { writeAudit } from '../../core/audit.js';
import { verifyStockLedgerHashChain } from '../../core/ledgerHashChain.js';
import {
  createLedgerCheckpoint,
  listLedgerCheckpoints,
  loadLedgerCheckpoint,
  verifyAgainstCheckpoint,
} from '../../core/ledgerCheckpoints.js';
import * as settings from '../../core/settings.js';
import * as schema from './schema.js';
import * as repo from './repository.js';
import * as service from './service.js';

const router = Router();
router.use(requireAuth);
const idParam = (req) => z.coerce.number().int().positive().parse(req.params.id);

// ---------- Danh mục quyền (cho ma trận quyền ở giao diện) ----------
router.get('/permission-catalog', requirePermission('SYS_ROLE', 'view'), (req, res) => {
  res.json({ data: { actions: ACTIONS, functions: FUNCTIONS } });
});

// ---------- Người dùng ----------
router.get('/users', requirePermission('SYS_USER', 'view'), (req, res) => {
  const paging = parsePaging(req.query);
  const filters = schema.listUsersQuery.parse(req.query);
  const { rows, total } = repo.listUsers(filters, paging);
  res.json(pageResult(rows, total, paging));
});

router.get('/users/:id', requirePermission('SYS_USER', 'view'), (req, res) => {
  const user = repo.getUser(idParam(req));
  if (!user) throw notFound('Không tìm thấy người dùng.');
  res.json({ data: user });
});

router.post('/users', requirePermission('SYS_USER', 'create'), (req, res) => {
  const user = service.createUser(schema.createUserSchema.parse(req.body), req.user, req.ip);
  res.status(201).json({ data: user });
});

router.put('/users/:id', requirePermission('SYS_USER', 'update'), (req, res) => {
  const user = service.updateUser(idParam(req), schema.updateUserSchema.parse(req.body), req.user, req.ip);
  res.json({ data: user });
});

router.post('/users/:id/reset-password', requirePermission('SYS_USER', 'update'), (req, res) => {
  service.resetPassword(idParam(req), schema.resetPasswordSchema.parse(req.body), req.user, req.ip);
  res.json({ data: { ok: true } });
});

// ---------- Vai trò và quyền ----------
router.get('/roles', requirePermission('SYS_ROLE', 'view'), (req, res) => {
  res.json({ data: repo.listRoles() });
});

router.get('/roles/:id', requirePermission('SYS_ROLE', 'view'), (req, res) => {
  res.json({ data: service.getRoleWithPermissions(idParam(req)) });
});

router.put('/roles/:id', requirePermission('SYS_ROLE', 'update'), (req, res) => {
  const role = service.updateRoleDetails(idParam(req), schema.roleDetailsSchema.parse(req.body), req.user, req.ip);
  res.json({ data: role });
});

router.put('/roles/:id/permissions', requirePermission('SYS_ROLE', 'update'), (req, res) => {
  const role = service.setRolePermissions(idParam(req), schema.rolePermissionsSchema.parse(req.body), req.user, req.ip);
  res.json({ data: role });
});

// ---------- Cấu hình duyệt ----------
router.get('/approval-configs', requirePermission('SYS_APPROVAL_CONFIG', 'view'), (req, res) => {
  res.json({ data: service.getApprovalConfigs() });
});

router.put('/approval-configs', requirePermission('SYS_APPROVAL_CONFIG', 'update'), (req, res) => {
  res.json({ data: service.setApprovalConfigs(schema.approvalConfigSchema.parse(req.body), req.user, req.ip) });
});

// ---------- Nhật ký ----------
router.get('/audit-logs', requirePermission('SYS_AUDIT', 'view'), (req, res) => {
  const paging = parsePaging(req.query);
  const { rows, total } = repo.listAuditLogs(schema.auditQuery.parse(req.query), paging);
  res.json(pageResult(rows, total, paging));
});

router.get('/audit-logs/actions', requirePermission('SYS_AUDIT', 'view'), (req, res) => {
  res.json({ data: repo.listAuditActions() });
});

router.get('/audit-logs/stock-ledger-integrity', requirePermission('SYS_AUDIT', 'view'), (req, res) => {
  const query = z
    .object({
      expectedHeadHash: z.string().trim().min(1).max(128).optional(),
      expectedRowCount: z.coerce.number().int().min(0).optional(),
    })
    .parse(req.query);
  const result = verifyStockLedgerHashChain(undefined, query);
  writeAudit({
    userId: req.user.id,
    action: 'LEDGER_INTEGRITY_VERIFY',
    entity: 'stock_ledger_events',
    entityId: null,
    before: null,
    after: {
      valid: result.valid,
      totalEvents: result.totalEvents,
      headSeq: result.headSeq,
      headHash: result.headHash,
      issueTypes: result.issues.map((i) => i.type),
    },
    ip: req.ip,
  });
  res.json({ data: result });
});

router.get('/audit-logs/ledger-checkpoints', requirePermission('SYS_AUDIT', 'view'), (req, res) => {
  res.json({ data: listLedgerCheckpoints() });
});

router.post('/audit-logs/ledger-checkpoints', requirePermission('SYS_AUDIT', 'view'), (req, res) => {
  const input = z
    .object({
      checkpointType: z.enum(['shift_end', 'day_end', 'period_lock', 'manual']).default('shift_end'),
      label: z.string().trim().max(200).optional(),
      periodYm: z.string().trim().regex(/^\d{4}-\d{2}$/).optional(),
      reason: z.string().trim().min(1, 'Nhập lý do xuất checkpoint.').max(300),
    })
    .parse(req.body);
  const created = createLedgerCheckpoint(input, req.user, req.ip);
  res.status(201).json({ data: created.checkpoint });
});

router.post('/audit-logs/ledger-checkpoints/verify', requirePermission('SYS_AUDIT', 'view'), (req, res) => {
  const input = z
    .object({
      checkpointId: z.string().trim().min(1).max(120).optional(),
      checkpoint: z.record(z.any()).optional(),
    })
    .refine((v) => v.checkpointId || v.checkpoint, { message: 'Chọn checkpoint hoặc gửi nội dung tệp checkpoint.' })
    .parse(req.body);
  const cp = input.checkpoint ?? loadLedgerCheckpoint(input.checkpointId);
  const result = verifyAgainstCheckpoint(cp, req.user, req.ip);
  res.json({ data: result });
});

router.post('/text-encoding-corrections', requirePermission('SYS_AUDIT', 'view'), (req, res) => {
  const input = schema.textEncodingCorrectionSchema.parse(req.body);
  res.json({ data: service.correctTextEncoding(input, req.user, req.ip) });
});

// ---------- Thông tin doanh nghiệp ----------
router.get('/company-info', requirePermission('SYS_COMPANY', 'view'), (req, res) => {
  res.json({ data: repo.getCompany() });
});

router.put('/company-info', requirePermission('SYS_COMPANY', 'update'), (req, res) => {
  res.json({ data: service.updateCompany(schema.companySchema.parse(req.body), req.user, req.ip) });
});

// ---------- Sao lưu / phục hồi ----------
router.get('/complete-backups', requirePermission('SYS_BACKUP', 'view'), (req, res) => {
  res.json({ data: listCompleteBackups() });
});

router.post('/complete-backups', requirePermission('SYS_BACKUP', 'run'), (req, res) => {
  res.status(201).json({ data: createCompleteBackup(req.user, req.ip) });
});

router.post('/complete-backups/:name/rehearse', requirePermission('SYS_BACKUP', 'run'), (req, res) => {
  res.json({ data: rehearseCompleteBackup(req.params.name, req.user, req.ip) });
});

router.get('/backups', requirePermission('SYS_BACKUP', 'view'), (req, res) => {
  res.json({ data: backups.listBackups() });
});

router.post(
  '/backups',
  requirePermission('SYS_BACKUP', 'run'),
  asyncHandler(async (req, res) => {
    const file = await backups.createBackup('thu-cong');
    writeAudit({ userId: req.user.id, action: 'BACKUP_CREATE', entity: 'backups', after: file, ip: req.ip });
    res.status(201).json({ data: file });
  }),
);

router.post(
  '/backups/:name/restore',
  requirePermission('SYS_BACKUP', 'run'),
  asyncHandler(async (req, res) => {
    const result = await backups.restoreBackup(req.params.name);
    // Nhật ký ghi vào database vừa phục hồi; người thao tác có thể chưa tồn tại trong bản cũ.
    const actorExists = repo.getUser(req.user.id)?.username === req.user.username;
    writeAudit({
      userId: actorExists ? req.user.id : null,
      action: 'BACKUP_RESTORE',
      entity: 'backups',
      after: { ...result, by: req.user.username },
      ip: req.ip,
    });
    res.json({ data: result });
  }),
);

// ---------- Cấu hình quy tắc nghiệp vụ & bảo mật (GĐ34) ----------
const updateSettingsSchema = z.object({
  po_underdelivery_tolerance_pct: z.coerce.number().min(0).max(100).optional(),
  lot_expiry_warning_days: z.coerce.number().int().min(0).max(3650).optional(),
  production_over_issue_tolerance_pct: z.coerce.number().min(0).max(100).optional(),
  password_min_length: z.coerce.number().int().min(6).max(64).optional(),
  login_max_attempts: z.coerce.number().int().min(1).max(20).optional(),
  login_lockout_minutes: z.coerce.number().int().min(1).max(1440).optional(),
  session_ttl_hours: z.coerce.number().int().min(1).max(168).optional(),
});

router.get('/settings', requirePermission('SYS_COMPANY', 'view'), (req, res) => {
  res.json({ data: settings.getAllSettings() });
});

router.put('/settings', requirePermission('SYS_COMPANY', 'update'), (req, res) => {
  const parsed = updateSettingsSchema.parse(req.body);
  res.json({ data: settings.updateSettings(parsed, req.user, req.ip) });
});

export default router;
