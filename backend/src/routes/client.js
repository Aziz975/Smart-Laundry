import { Router } from 'express';
import { db, tx } from '../db.js';
import { allow, h, validate } from '../middleware/index.js';
import { publicUser } from '../services/auth.js';
import { notFound } from '../utils/errors.js';
import * as v from '../validators.js';

const router = Router();
const byId = validate(v.idParam, 'params');

// Every role edits its own profile here (FR-003).
router.get('/profile', (req, res) => res.json(publicUser(req.user)));
router.put('/profile', validate(v.profile), h(async (req, res) => {
  await db.q('UPDATE users SET name = ?, phone = ? WHERE id = ?', [req.body.name, req.body.phone, req.user.id]);
  res.json(publicUser({ ...req.user, ...req.body }));
}));

export const listAddresses = (clientId) => db.q(
  `SELECT id, label, line1, area, city, postcode, lat, lng FROM addresses
    WHERE client_id = ? AND deleted_at IS NULL ORDER BY id`, [clientId]);

async function removeAddress(t, id, clientId) {
  const r = await t.q('UPDATE addresses SET deleted_at = NOW() WHERE id = ? AND client_id = ? AND deleted_at IS NULL', [id, clientId]);
  if (!r.affectedRows) throw notFound('Address not found');
}

router.use('/addresses', allow('client'));
router.get('/addresses', h(async (req, res) => res.json(await listAddresses(req.user.profileId))));
router.post('/addresses', validate(v.address), h(async (req, res) => {
  const { insertId } = await db.q('INSERT INTO addresses SET ?', [{ ...req.body, client_id: req.user.profileId }]);
  res.status(201).json({ id: insertId, ...req.body });
}));
// Existing orders keep the address they were placed with, so an edit saves a new row and retires the old one.
router.put('/addresses/:id', byId, validate(v.address), h(async (req, res) => {
  const { insertId } = await tx(async (t) => {
    await removeAddress(t, req.params.id, req.user.profileId);
    return t.q('INSERT INTO addresses SET ?', [{ ...req.body, client_id: req.user.profileId }]);
  });
  res.json({ id: insertId, ...req.body });
}));
router.delete('/addresses/:id', byId, h(async (req, res) => {
  await removeAddress(db, req.params.id, req.user.profileId);
  res.status(204).end();
}));

export default router;
