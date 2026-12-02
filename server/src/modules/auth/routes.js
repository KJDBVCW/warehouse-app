import { Router } from 'express';
import { config } from '../../config/index.js';
import { requireAuth } from '../../middlewares/auth.js';
import { loginSchema, changePasswordSchema, updateProfileSchema } from './schema.js';
import * as service from './service.js';
import { getUserPermissions, isAdmin } from '../../core/permissions/index.js';
import { getNumberSetting } from '../../core/settings.js';

const router = Router();

const cookieOptions = (withMaxAge = false) => ({
  httpOnly: true,
  sameSite: 'lax',
  secure: config.cookieSecure,
  path: '/',
  ...(withMaxAge ? { maxAge: getNumberSetting('session_ttl_hours', 8) * 3600 * 1000 } : {}),
});

const serializeUser = (user) => ({
  ...user,
  isAdmin: isAdmin(user),
  permissions: getUserPermissions(user),
});

router.post('/login', (req, res) => {
  const input = loginSchema.parse(req.body);
  const { token, user } = service.login(input, req.ip);
  res.cookie(config.cookieName, token, cookieOptions(true));
  res.json({ data: serializeUser(user) });
});

router.post('/logout', requireAuth, (req, res) => {
  service.logout(req.user, req.ip);
  res.clearCookie(config.cookieName, cookieOptions());
  res.json({ data: { ok: true } });
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ data: serializeUser(req.user) });
});

router.put('/profile', requireAuth, (req, res) => {
  const input = updateProfileSchema.parse(req.body ?? {});
  const updated = service.updateProfile(req.user, input, req.ip);
  res.json({ data: serializeUser(updated) });
});

router.get('/security', requireAuth, (req, res) => {
  res.json({ data: service.getSecurityInfo(req.user) });
});

router.post('/logout-all', requireAuth, (req, res) => {
  const { token, user } = service.logoutAllOtherSessions(req.user, req.ip);
  res.cookie(config.cookieName, token, cookieOptions(true));
  res.json({ data: serializeUser(user) });
});

router.post('/change-password', requireAuth, (req, res) => {
  const input = changePasswordSchema.parse(req.body);
  service.changePassword(req.user.id, input, req.ip);
  res.json({ data: { ok: true } });
});

export default router;
