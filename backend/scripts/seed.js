// Creates the first admin and demo data. Refuses to run on a database that already has users.
import { config } from '../src/config.js';
import { db, pool } from '../src/db.js';
import { createUser } from '../src/services/auth.js';

const PASSWORD = 'Laundry@123';

async function seed() {
  if (config.isProd) throw new Error('Demo data must not be loaded in production. Use: npm run create-admin');
  if (await db.one('SELECT id FROM users LIMIT 1')) return console.log('Demo data is already there.');

  const services = [
    ['Wash and fold', 'Washed, dried and folded', 'kg', 1, 60],
    ['Wash and iron', 'Washed, dried and pressed', 'kg', 1, 90],
    ['Iron only', 'Pressed and hung', 'piece', 0.3, 15],
    ['Dry clean: shirt or top', 'Solvent cleaned and pressed', 'piece', 0.3, 80],
    ['Dry clean: suit', 'Jacket and trousers', 'piece', 1.5, 350],
    ['Blanket or duvet', 'Deep wash, any size', 'piece', 3, 250],
  ];
  for (const [name, description, unit, weight, price] of services) {
    const { insertId } = await db.q('INSERT INTO services (name, description, unit, unit_weight_kg) VALUES (?,?,?,?)', [name, description, unit, weight]);
    await db.q('INSERT INTO service_prices (service_id, price, effective_from) VALUES (?,?,NOW(3))', [insertId, price]);
  }
  const zones = [['Noida Central', 28.5706, 77.3261, 6], ['Noida Expressway', 28.5355, 77.391, 7]];
  for (const z of zones) await db.q('INSERT INTO service_zones (name, center_lat, center_lng, radius_km) VALUES (?)', [z]);
  await db.q("INSERT INTO promo_codes (code, type, value, min_order, max_uses) VALUES ('WELCOME10','percent',10,200,500)");

  await createUser({ name: 'Admin', email: 'admin@laundry.test', phone: '+91 98000 00001', password: PASSWORD, role: 'admin' });
  const riders = [['Ravi Kumar', 'ravi', 28.5745, 77.334], ['Sana Khan', 'sana', 28.562, 77.345], ['Imran Ali', 'imran', 28.545, 77.38]];
  for (const [i, [name, login, lat, lng]] of riders.entries()) {
    const r = await createUser({ name, email: `${login}@laundry.test`, phone: `+91 98000 0010${i}`, password: PASSWORD, role: 'rider' });
    await db.q('UPDATE rider_profiles SET vehicle_no = ?, last_lat = ?, last_lng = ? WHERE id = ?', [`UP16 AB 10${i}0`, lat, lng, r.profileId]);
    await db.q('INSERT INTO rider_zones (rider_id, zone_id) SELECT ?, id FROM service_zones', [r.profileId]);
  }
  const clients = [
    ['Asha Verma', 'asha', 'B-42, Gali 3', 'Sector 27', 28.5746, 77.3255, 3],
    ['Dev Mehta', 'dev', 'Tower 5, Flat 902', 'Sector 62', 28.5601, 77.3562, 1],
  ];
  for (const [i, [name, login, line1, area, lat, lng, priority]] of clients.entries()) {
    const c = await createUser({ name, email: `${login}@laundry.test`, phone: `+91 98000 0020${i}`, password: PASSWORD, role: 'client' });
    await db.q('UPDATE client_profiles SET priority_id = ? WHERE id = ?', [priority, c.profileId]);
    await db.q("INSERT INTO addresses (client_id, label, line1, area, city, postcode, lat, lng) VALUES (?, 'Home', ?, ?, 'Noida', '201301', ?, ?)",
      [c.profileId, line1, area, lat, lng]);
  }
  console.log(`Demo accounts (password ${PASSWORD}):
  admin   admin@laundry.test
  riders  ravi@laundry.test, sana@laundry.test, imran@laundry.test
  clients asha@laundry.test, dev@laundry.test`);
}

try {
  await seed();
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
