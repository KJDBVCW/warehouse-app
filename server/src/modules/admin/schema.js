import { z } from 'zod';
import { ROLES } from '../../db/seed.js';
import { isValidPermission } from '../../core/permissions/catalog.js';
import { usernameWithoutAccents } from '../../core/username.js';

const roleCodes = z
  .array(z.enum(ROLES.map((r) => r.code)))
  .max(ROLES.length)
  .default([])
  .transform((a) => [...new Set(a)]);

// Chính sách mật khẩu đang để trống (SRS mục 10): chỉ yêu cầu không rỗng.
const password = z.string().min(1, 'Nhập mật khẩu.').max(200);
const username = z.string().transform(usernameWithoutAccents).pipe(z.string()
  .min(1, 'Nhập tên đăng nhập.')
  .max(50, 'Tối đa 50 ký tự.')
  .regex(/^[A-Za-z0-9._-]+(?: [A-Za-z0-9._-]+)*$/,
    'Dùng chữ không dấu, số, khoảng trắng, dấu chấm, gạch ngang hoặc gạch dưới.'));

export const listUsersQuery = z.object({
  q: z.string().trim().optional(),
  status: z.enum(['active', 'locked']).optional(),
  roleCode: z.string().optional(),
});

export const createUserSchema = z.object({
  username,
  fullName: z.string().trim().min(1, 'Nhập họ tên.').max(200),
  password,
  roleCodes,
  status: z.enum(['active', 'locked']).default('active'),
});

export const updateUserSchema = z.object({
  username: username.optional(),
  fullName: z.string().trim().min(1, 'Nhập họ tên.').max(200),
  roleCodes,
  status: z.enum(['active', 'locked']),
});

export const resetPasswordSchema = z.object({ newPassword: password });

export const roleDetailsSchema = z.object({
  name: z.string().transform((value) => value.trim().replace(/\p{Zs}+/gu, ' ').normalize('NFC'))
    .pipe(z.string().min(1, 'Nhập tên vai trò.').max(120, 'Tên vai trò tối đa 120 ký tự.')
      .regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u, 'Tên vai trò chỉ dùng một dòng.')),
  description: z.string().trim().max(500, 'Mô tả tối đa 500 ký tự.').default(''),
});

export const rolePermissionsSchema = z.object({
  permissions: z
    .array(z.object({ functionCode: z.string(), action: z.string() }))
    .max(1000)
    .superRefine((list, ctx) => {
      list.forEach((p, i) => {
        if (!isValidPermission(p.functionCode, p.action)) {
          ctx.addIssue({ code: 'custom', path: [i], message: `Quyền không hợp lệ: ${p.functionCode}:${p.action}` });
        }
      });
    }),
});

export const approvalConfigSchema = z.object({
  items: z
    .array(
      z.object({
        docType: z.string(),
        level: z.union([z.literal(1), z.literal(2)]),
        roleId: z.number().int().positive().nullable(),
      }),
    )
    .max(100)
    .default([]),
  modes: z.array(z.object({
    docType: z.string(),
    mode: z.enum(['level1', 'level2', 'both']),
  })).max(100).default([]),
}).refine(({ items, modes }) => items.length > 0 || modes.length > 0, 'Chọn ít nhất một loại chứng từ để cập nhật.');

export const textEncodingCorrectionSchema = z.object({
  reason: z.string().trim().min(10).max(500),
  items: z.array(z.object({
    entity: z.enum(['users', 'purchase_orders', 'purchase_order_lines', 'inventory_documents', 'inventory_document_lines', 'purchase_shortage_cases', 'approval_histories', 'audit_logs', 'document_posting_snapshots']),
    entityId: z.number().int().positive(),
    fieldPath: z.string().min(1).max(100),
    correctedText: z.string().min(1).max(2000),
  })).min(1).max(100),
});

export const auditQuery = z.object({
  userId: z.coerce.number().int().positive().optional(),
  action: z.string().optional(),
  entity: z.string().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export const companySchema = z.object({
  name: z.string().trim().max(300).default(''),
  address: z.string().trim().max(500).default(''),
  taxCode: z.string().trim().max(50).default(''),
  siteLengthCm: z.number().int().positive().max(1000000).nullable().optional(),
  siteWidthCm: z.number().int().positive().max(1000000).nullable().optional(),
});
