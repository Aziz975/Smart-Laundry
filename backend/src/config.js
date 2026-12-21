import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), '../.env'), quiet: true });

const env = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(5000),
  DB_HOST: z.string().default('127.0.0.1'),
  DB_PORT: z.coerce.number().default(3306),
  DB_NAME: z.string().default('smart_laundry'),
  DB_USER: z.string(),
  DB_PASSWORD: z.string(),
  DB_SSL: z.enum(['true', 'false']).default('false'),
  DB_SSL_CA: z.string().default(''), // PEM text, for providers that sign with their own authority
  JWT_SECRET: z.string().min(32, 'must be at least 32 characters')
    .refine((v) => !v.startsWith('change-me'), 'must be changed from the example value'),
  JWT_EXPIRES_IN: z.string().default('15m'),
  REFRESH_TOKEN_EXPIRES_DAYS: z.coerce.number().default(7),
  CLIENT_ORIGIN: z.string().default('http://localhost:5173'),
  BUSINESS_TIMEZONE: z.string().default('Asia/Kolkata'),
  TRUST_PROXY: z.coerce.number().default(0),
  MAPS_PROVIDER: z.enum(['haversine', 'osrm', 'google']).default('haversine'),
  OSRM_URL: z.string().default(''),
  MAPS_API_KEY: z.string().default(''),
  PAYMENT_PROVIDER: z.enum(['simulated', 'none']).default('none'),
}).safeParse(process.env);

if (!env.success) {
  const lines = env.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
  console.error(`Invalid configuration in backend/.env\n${lines.join('\n')}`);
  process.exit(1);
}
const e = env.data;
if (e.NODE_ENV === 'production' && e.PAYMENT_PROVIDER === 'simulated') {
  console.error('PAYMENT_PROVIDER=simulated marks orders paid without charging. It is not allowed in production.');
  process.exit(1);
}

const loopback = ['127.0.0.1', 'localhost', '::1'].includes(e.DB_HOST);
export const config = {
  env: e.NODE_ENV,
  isProd: e.NODE_ENV === 'production',
  port: e.PORT,
  db: {
    host: e.DB_HOST, port: e.DB_PORT, database: e.DB_NAME, user: e.DB_USER, password: e.DB_PASSWORD,
    // MySQL 8 needs either TLS or a key exchange that is only safe on the same machine.
    ...(e.DB_SSL === 'true' ? { ssl: e.DB_SSL_CA ? { ca: e.DB_SSL_CA.replace(/\\n/g, '\n') } : {} } : { allowPublicKeyRetrieval: loopback }),
  },
  jwtSecret: e.JWT_SECRET,
  jwtExpiresIn: e.JWT_EXPIRES_IN,
  refreshDays: e.REFRESH_TOKEN_EXPIRES_DAYS,
  origins: e.CLIENT_ORIGIN.split(',').map((s) => s.trim()),
  timezone: e.BUSINESS_TIMEZONE,
  trustProxy: e.TRUST_PROXY,
  maps: { provider: e.MAPS_PROVIDER, osrmUrl: e.OSRM_URL, apiKey: e.MAPS_API_KEY },
  paymentProvider: e.PAYMENT_PROVIDER,
};
