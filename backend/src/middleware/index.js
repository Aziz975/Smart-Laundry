import { rateLimit } from 'express-rate-limit';
import { config } from '../config.js';
import { userFromToken } from '../services/auth.js';
import { forbidden, HttpError, unauthorized } from '../utils/errors.js';
import { logger } from '../utils/logger.js';

/** Lets async handlers throw; Express 4 does not catch rejected promises itself. */
export const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export const authenticate = h(async (req, _res, next) => {
  const [scheme, token] = (req.get('authorization') ?? '').split(' ');
  if (scheme !== 'Bearer' || !token) throw unauthorized();
  req.user = await userFromToken(token);
  next();
});

export const allow = (...roles) => (req, _res, next) => next(roles.includes(req.user.role) ? undefined : forbidden());

/** Validates and replaces req.body, req.query or req.params. Unknown fields are dropped. */
export const validate = (schema, part = 'body') => (req, _res, next) => {
  const result = schema.safeParse(req[part] ?? {});
  if (!result.success) {
    const fields = Object.fromEntries(result.error.issues.map((i) => [i.path.join('.') || 'form', i.message]));
    return next(new HttpError(400, 'Some details need fixing', fields));
  }
  req[part] = result.data;
  return next();
};

const limiter = (windowMs, limit) => rateLimit({
  windowMs,
  limit,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: () => config.env === 'test' && !process.env.TEST_RATE_LIMIT,
  handler: (_req, _res, next) => next(new HttpError(429, 'Too many attempts. Please wait a few minutes and try again.')),
});
export const authLimiter = () => limiter(15 * 60000, 20);
export const apiLimiter = () => limiter(60000, 600);

// Errors that mean the database cannot be reached, rather than a fault in this request.
const DB_DOWN = new Set(['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'ECONNRESET', 'PROTOCOL_CONNECTION_LOST',
  'ER_ACCESS_DENIED_ERROR', 'ER_BAD_DB_ERROR', 'ER_CON_COUNT_ERROR', 'ER_SERVER_SHUTDOWN']);
export const isDbDown = (err) => DB_DOWN.has(err?.code) || err?.message === 'Pool is closed.';

export function errorHandler(err, req, res, _next) {
  const badBody = err.type?.startsWith('entity.') || err.type === 'encoding.unsupported';
  const dbDown = !(err instanceof HttpError) && isDbDown(err);
  let status = 500;
  if (err instanceof HttpError || badBody) status = err.status;
  else if (dbDown) status = 503;
  if (dbDown) (req.log ?? logger).error(`Database unreachable (${err.code ?? err.message}). Start it with: npm run db:start`);
  else if (status >= 500) (req.log ?? logger).error({ err }, 'Request failed');
  let message = 'Something went wrong on our side. Please try again.';
  if (err instanceof HttpError) message = err.message;
  else if (badBody) message = 'The request body could not be read';
  else if (dbDown) message = 'The service is temporarily unavailable. Please try again in a moment.';
  res.status(status).json({ error: { message, ...(err.fields && { fields: err.fields }) } });
}
