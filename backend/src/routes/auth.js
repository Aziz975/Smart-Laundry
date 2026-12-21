import { Router } from 'express';
import { config } from '../config.js';
import { authenticate, authLimiter, h, validate } from '../middleware/index.js';
import * as auth from '../services/auth.js';
import { audit } from '../services/audit.js';
import { disconnectUser } from '../services/realtime.js';
import { forbidden } from '../utils/errors.js';
import * as v from '../validators.js';

const router = Router();
// One cookie per role, so a client, a rider and an admin can be signed in side by side in one browser.
const cookieName = (role) => `refresh_${role}`;
const cookieOptions = { httpOnly: true, sameSite: 'strict', secure: config.isProd, path: '/api/v1/auth' };

async function startSession(res, user) {
  const token = await auth.issueRefresh(user.id);
  res.cookie(cookieName(user.role), token, { ...cookieOptions, maxAge: config.refreshDays * 86400000 });
  return { accessToken: auth.accessToken(user), user: auth.publicUser(user) };
}

// Cookie-authenticated routes accept only our own web app (CSRF defence on top of SameSite).
const sameOrigin = (req, _res, next) => {
  const origin = req.get('origin');
  next(origin && !config.origins.includes(origin) ? forbidden() : undefined);
};

const limit = authLimiter();
router.post('/register', limit, validate(v.register), h(async (req, res) => {
  const user = await auth.createUser({ ...req.body, role: 'client' });
  await audit(user.id, 'auth.register', 'user', user.id, null, req.ip);
  res.status(201).json(await startSession(res, user));
}));

router.post('/login', limit, validate(v.login), h(async (req, res) => {
  let user;
  try {
    user = await auth.login(req.body.email, req.body.password);
  } catch (err) {
    await audit(null, 'auth.login_failed', 'user', null, { email: req.body.email }, req.ip);
    throw err;
  }
  await audit(user.id, 'auth.login', 'user', user.id, null, req.ip);
  res.json(await startSession(res, user));
}));

router.post('/refresh', sameOrigin, validate(v.role), h(async (req, res) => {
  const user = await auth.refresh(req.cookies[cookieName(req.body.role)]);
  res.json({ accessToken: auth.accessToken(user), user: auth.publicUser(user) });
}));

router.post('/logout', sameOrigin, validate(v.role), h(async (req, res) => {
  const name = cookieName(req.body.role);
  if (req.cookies[name]) await auth.revokeRefresh(req.cookies[name]);
  res.clearCookie(name, cookieOptions).status(204).end();
}));

router.post('/change-password', authenticate, limit, validate(v.changePassword), h(async (req, res) => {
  await auth.changePassword(req.user.id, req.body.currentPassword, req.body.newPassword);
  await audit(req.user.id, 'auth.password_changed', 'user', req.user.id, null, req.ip);
  disconnectUser(req.user.id);
  res.json(await startSession(res, req.user));
}));

export default router;
