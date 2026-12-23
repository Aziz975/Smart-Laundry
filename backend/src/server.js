import http from 'node:http';
import { createApp } from './app.js';
import { config } from './config.js';
import { db, pool } from './db.js';
import { startDispatcher, stopDispatcher } from './services/allocation.js';
import { purgeOldData } from './services/tracking.js';
import { attachSockets } from './sockets.js';
import { logger } from './utils/logger.js';

const server = http.createServer(createApp());
const io = attachSockets(server);

const purge = () => purgeOldData().catch((err) => logger.error({ err }, 'Clean-up failed'));
const daily = setInterval(purge, 24 * 3600 * 1000);

server.on('error', (err) => {
  logger.fatal(err.code === 'EADDRINUSE' ? `Port ${config.port} is already in use` : err);
  process.exit(1);
});
server.listen(config.port, () => {
  logger.info(`API listening on http://localhost:${config.port}`);
  waitForDatabase();
});

/** Starts background work once the database answers. Until then requests get a 503, not a crash. */
async function waitForDatabase() {
  for (let warned = false; !stopping; warned = true) {
    try {
      await db.one('SELECT 1');
      if (warned) logger.info('Database reachable again');
      startDispatcher();
      purge();
      return;
    } catch (err) {
      if (!warned) logger.error(`Cannot reach the database (${err.code ?? err.message}). Start it with "npm run db:start" from the project folder, or check backend/.env. Retrying every 5 seconds.`);
      await new Promise((r) => { setTimeout(r, 5000); });
    }
  }
}

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  setTimeout(() => process.exit(1), 10000).unref();
  clearInterval(daily);
  // Stop taking requests and let the ones in progress finish before the database pool closes.
  const drained = new Promise((resolve) => { server.close(resolve); });
  server.closeIdleConnections();
  await stopDispatcher().catch(() => {});
  io.close();
  await drained;
  await pool.end();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
