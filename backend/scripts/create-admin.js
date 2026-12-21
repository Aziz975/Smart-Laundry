// Usage: ADMIN_PASSWORD=... npm run create-admin -- "Name" email phone
import { pool } from '../src/db.js';
import { createUser } from '../src/services/auth.js';
import { register } from '../src/validators.js';

const [name, email, phone] = process.argv.slice(2);
try {
  const input = register.safeParse({ name, email, phone, password: process.env.ADMIN_PASSWORD });
  if (!input.success) throw new Error(input.error.issues.map((i) => `${i.path[0]}: ${i.message}`).join('\n'));
  await createUser({ ...input.data, role: 'admin' });
  console.log(`Admin ${input.data.email} created.`);
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
