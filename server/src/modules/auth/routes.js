import { Router } from 'express';
import { config } from '../../config/index.js';
import { requireAuth } from '../../middlewares/auth.js';
import { loginSchema, changePasswordSchema } from './schema.js';
import * as service from './service.js';

const router = Router();

const cookieOptions = () => ({
  httpOnly: true,
  sameSite: 'lax',
  secure: config.cookieSecure,
  path: '/',
});

router.post('/login', (req, res) => {
  const input = loginSchema.parse(req.body);
  const { token, user } = service.login(input, req.ip);
  res.cookie(config.cookieName, token, cookieOptions());
  res.json({ data: user });
});

router.post('/logout', requireAuth, (req, res) => {
  service.logout(req.user, req.ip);
  res.clearCookie(config.cookieName, cookieOptions());
  res.json({ data: { ok: true } });
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ data: req.user });
});

router.post('/change-password', requireAuth, (req, res) => {
  const input = changePasswordSchema.parse(req.body);
  service.changePassword(req.user.id, input, req.ip);
  res.json({ data: { ok: true } });
});

export default router;
