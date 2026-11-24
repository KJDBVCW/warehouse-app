import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cookieParser from 'cookie-parser';
import { config } from './config/index.js';
import { errorHandler, apiNotFound } from './middlewares/errorHandler.js';
import authRoutes from './modules/auth/routes.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());

  app.get('/api/health', (req, res) => res.json({ data: { ok: true } }));
  app.use('/api/auth', authRoutes);
  // Các module GĐ1+ sẽ được gắn tại đây.

  app.use('/api', apiNotFound);

  // Bản build production: phục vụ luôn giao diện từ client/dist
  if (fs.existsSync(config.clientDist)) {
    app.use(express.static(config.clientDist));
    app.get('*', (req, res) => res.sendFile(path.join(config.clientDist, 'index.html')));
  }

  app.use(errorHandler);
  return app;
}
