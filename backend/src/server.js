import http from 'node:http';
import { createApp } from './app.js';
import { config } from './config.js';
import { pool } from './db.js';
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
  startDispatcher();
  purge();
});

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  setTimeout(() => process.exit(1), 10000).unref();
  clearInterval(daily);
  await stopDispatcher().catch(() => {});
  await io.close();
  await pool.end();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
