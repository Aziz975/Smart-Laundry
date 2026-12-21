import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import { config } from './config.js';
import { db } from './db.js';
import { allow, apiLimiter, authenticate, errorHandler, h, validate } from './middleware/index.js';
import { admin, listServices, reports } from './routes/admin.js';
import auth from './routes/auth.js';
import client from './routes/client.js';
import orders from './routes/orders.js';
import { assignments, rider } from './routes/rider.js';
import { listNotifications, markAllRead, markRead } from './services/notifications.js';
import { payOrder } from './services/payments.js';
import { getSettings } from './services/settings.js';
import { notFound } from './utils/errors.js';
import { logger } from './utils/logger.js';
import * as v from './validators.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', config.trustProxy);
  app.disable('etag');
  app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/api/v1/health' } }));
  app.use(helmet());
  app.use(cors({ origin: config.origins, credentials: true }));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  const api = express.Router();
  api.get('/health', async (_req, res) => {
    try {
      await db.one('SELECT 1');
      res.json({ status: 'ok' });
    } catch {
      res.status(503).json({ status: 'database unavailable' });
    }
  });
  api.use(apiLimiter());
  api.use('/auth', auth);

  api.use(authenticate); // everything below needs a valid token
  api.get('/config', h(async (_req, res) => {
    const s = await getSettings();
    res.json({
      shopName: s.shopName, shopLat: s.shopLat, shopLng: s.shopLng, currency: s.currency,
      expressSurchargePct: s.expressSurchargePct, onlinePayments: config.paymentProvider, timezone: config.timezone,
    });
  }));
  api.get('/services', h(async (_req, res) => res.json(await listServices(false))));
  api.use('/client', client);
  api.use('/orders', orders);
  api.use('/rider', allow('rider'), rider);
  api.use('/assignments', allow('rider'), assignments);
  api.post('/payments', allow('client'), validate(v.payment), h(async (req, res) => {
    res.status(201).json(await payOrder(req.body.orderId, req.body.method, req.user));
  }));
  api.get('/notifications', h(async (req, res) => res.json(await listNotifications(req.user.id))));
  api.patch('/notifications/read-all', h(async (req, res) => {
    await markAllRead(req.user.id);
    res.status(204).end();
  }));
  api.patch('/notifications/:id/read', validate(v.idParam, 'params'), h(async (req, res) => {
    if (!(await markRead(req.user.id, req.params.id))) throw notFound('Notification not found');
    res.status(204).end();
  }));
  api.use('/admin', allow('admin'), admin);
  api.use('/reports', allow('admin'), reports);

  app.use('/api/v1', api);
  app.use((_req, _res, next) => next(notFound()));
  app.use(errorHandler);
  return app;
}
