import { z } from 'zod';

export const loginSchema = z.object({
  username: z.string().trim().min(1, 'Nhập tên đăng nhập.'),
  password: z.string().min(1, 'Nhập mật khẩu.'),
});

// Chính sách mật khẩu (độ dài, độ phức tạp) đang để trống theo SRS mục 10.
export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Nhập mật khẩu hiện tại.'),
    newPassword: z.string().min(1, 'Nhập mật khẩu mới.'),
  })
  .refine((v) => v.currentPassword !== v.newPassword, {
    path: ['newPassword'],
    message: 'Mật khẩu mới phải khác mật khẩu hiện tại.',
  });

export const updateProfileSchema = z.object({
  fullName: z.string().trim().min(1, 'Nhập họ và tên.').max(120).optional(),
  email: z
    .string()
    .trim()
    .email('Email không đúng định dạng.')
    .max(150)
    .optional()
    .or(z.literal(''))
    .transform((v) => (v === '' ? null : v)),
  phone: z
    .string()
    .trim()
    .max(30)
    .optional()
    .or(z.literal(''))
    .transform((v) => (v === '' ? null : v)),
  language: z.enum(['vi', 'en']).optional(),
});
