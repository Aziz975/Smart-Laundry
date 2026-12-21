import { Server } from 'socket.io';
import { config } from './config.js';
import { respond, setAvailability } from './services/allocation.js';
import { userFromToken } from './services/auth.js';
import { authorise } from './services/orders.js';
import { attachIo } from './services/realtime.js';
import { recordLocation } from './services/tracking.js';
import { HttpError } from './utils/errors.js';
import { logger } from './utils/logger.js';
import { answer, availability, location, orderRef } from './validators.js';

const MIN_LOCATION_GAP_MS = 1000;

export function attachSockets(httpServer) {
  const io = new Server(httpServer, { cors: { origin: config.origins, credentials: true }, maxHttpBufferSize: 1e5 });
  attachIo(io);

  io.use(async (socket, next) => {
    try {
      socket.data.user = await userFromToken(String(socket.handshake.auth?.token ?? ''));
      next();
    } catch (err) {
      if (!(err instanceof HttpError)) logger.error({ err }, 'Socket sign-in failed');
      next(new Error('unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    const { user } = socket.data;
    socket.join(`user:${user.id}`);
    if (user.role === 'rider') socket.join(`rider:${user.profileId}`);
    if (user.role === 'admin') socket.join('admin');
    // The connection lives only as long as its token; the web app reconnects with a fresh one.
    const expiry = setTimeout(() => socket.disconnect(true), Math.min(user.tokenExp * 1000 - Date.now(), 2 ** 31 - 1));
    socket.on('disconnect', () => clearTimeout(expiry));

    /** Handles one event for the listed roles. Other roles are refused. */
    const on = (event, roles, schema, handler) => socket.on(event, async (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      if (!roles.includes(user.role)) return reply({ ok: false, error: 'You do not have access to this' });
      const parsed = schema.safeParse(payload);
      if (!parsed.success) return reply({ ok: false, error: 'Invalid data' });
      try {
        return reply({ ok: true, data: await handler(parsed.data) });
      } catch (err) {
        if (!(err instanceof HttpError)) logger.error({ err, event }, 'Socket event failed');
        return reply({ ok: false, error: err instanceof HttpError ? err.message : 'Something went wrong' });
      }
    });

    on('order:subscribe', ['client', 'admin'], orderRef, async ({ orderId }) => {
      await authorise(orderId, user);
      await socket.join(`order:${orderId}`);
    });
    on('order:unsubscribe', ['client', 'admin'], orderRef, ({ orderId }) => socket.leave(`order:${orderId}`));
    on('rider:availability', ['rider'], availability, ({ available }) => setAvailability(user.profileId, available));
    on('assignment:respond', ['rider'], answer, ({ assignmentId, accept }) => respond(assignmentId, user, accept));
    let lastLocation = 0;
    on('rider:location', ['rider'], location, async (point) => {
      if (Date.now() - lastLocation < MIN_LOCATION_GAP_MS) return false;
      lastLocation = Date.now();
      return recordLocation(user, point);
    });
  });
  return io;
}
