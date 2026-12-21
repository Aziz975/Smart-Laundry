import { db } from '../db.js';

/** Records who did what (SRS chapter 15). actorId is null for the system. */
export const audit = (actorId, action, entity, entityId = null, details = null, ip = null) => db.q(
  'INSERT INTO audit_logs (actor_id, action, entity, entity_id, details, ip) VALUES (?,?,?,?,?,?)',
  [actorId, action, entity, entityId, details && JSON.stringify(details), ip]);
