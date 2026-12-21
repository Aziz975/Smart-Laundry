import mysql from 'mysql2/promise';
import { config } from './config.js';

export const pool = mysql.createPool({
  ...config.db,
  connectionLimit: 15,
  timezone: 'Z',
  decimalNumbers: true,
  charset: 'utf8mb4',
});
/** Hosted providers change these defaults (Aiven uses ANSI mode), so every connection sets its own. */
export const SESSION = "SET time_zone = '+00:00', sql_mode = 'STRICT_TRANS_TABLES,ONLY_FULL_GROUP_BY,NO_ZERO_DATE,NO_ZERO_IN_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION'";
pool.pool.on('connection', (c) => c.query(SESSION));

const wrap = (conn) => ({
  /** Runs a parameterised query. Returns rows, or the result header for writes. */
  async q(sql, params = []) {
    const [rows] = await conn.query(sql, params);
    return rows;
  },
  async one(sql, params = []) {
    const [rows] = await conn.query(sql, params);
    return rows[0] ?? null;
  },
});

export const db = wrap(pool);

/** Runs fn in a transaction. Retries if MySQL picks this one as a deadlock victim. */
export async function tx(fn, attempts = 3) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(wrap(conn));
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback().catch(() => {});
    if (err.code !== 'ER_LOCK_DEADLOCK' || attempts <= 1) throw err;
  } finally {
    conn.release();
  }
  return tx(fn, attempts - 1);
}
