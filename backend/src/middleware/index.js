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

export function errorHandler(err, req, res, _next) {
  const badBody = err.type?.startsWith('entity.') || err.type === 'encoding.unsupported';
  const status = err instanceof HttpError || badBody ? err.status : 500;
  if (status >= 500) (req.log ?? logger).error({ err }, 'Request failed');
  let message = 'Something went wrong on our side. Please try again.';
  if (err instanceof HttpError) message = err.message;
  else if (badBody) message = 'The request body could not be read';
  res.status(status).json({ error: { message, ...(err.fields && { fields: err.fields }) } });
}
