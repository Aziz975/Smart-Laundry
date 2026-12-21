# Smart Laundry Management and Rider Allocation System

Clients book laundry pickups, riders are offered jobs automatically and share their position live, and admins run the
operation. Built to the SRS/SDD v1.0 with React, Express, MySQL 8 and Socket.IO.

## Run it on your computer

You need Node.js 20 or newer and MySQL 8 installed. The project runs its own private MySQL on port 3307 and does not
touch a MySQL service you already have.

```
npm run setup     # once: installs packages, creates .env files, tables and demo data
npm run dev       # database, API on http://localhost:5000, web app on http://localhost:5173
```

Demo accounts, all with the password `Laundry@123`:

| Role | Email |
| --- | --- |
| Admin | admin@laundry.test |
| Riders | ravi@laundry.test, sana@laundry.test, imran@laundry.test |
| Clients | asha@laundry.test, dev@laundry.test |

### Try the whole flow

Each browser tab keeps its own role, so you can open all three side by side.

1. Rider: tick **Demo mode: simulate my GPS position**, then switch to available.
2. Client: place an order. The rider gets a timed offer within a few seconds.
3. Rider: accept, then enter the pickup code shown on the client's order page, and drop the order at the laundry.
4. Admin: open the order and mark cleaning as done. The delivery is offered to a rider.
5. Rider: start the delivery, then enter the delivery code. The client can now review the order.

## Commands

| Command | What it does |
| --- | --- |
| `npm test` | Backend and frontend tests. The database must be running (`npm run db:start`) |
| `npm run lint` | ESLint on both parts |
| `npm run db:start`, `npm run db:stop` | The project's own MySQL |
| `npm run migrate --prefix backend` | Applies new files in `backend/migrations` |
| `npm run backup --prefix backend` | Compressed dump in `backend/backups`, kept for 14 days |
| `npm run restore --prefix backend -- <file> <new_database>` | Restores a dump into a new, empty database. Give the full file path |

## Where things are

- `backend/src/routes`: endpoints under `/api/v1`. `validators.js` holds the input rules.
- `backend/src/services`: business rules. `allocation.js` and `scoring.js` choose riders, `tracking.js` handles GPS.
- `backend/src/sockets.js`: live events.
- `frontend/src/pages`: screens, grouped by role.
- `deploy`: Nginx and PM2 configuration.

Allocation weights, time limits, search distance, rider pay and location retention are all on the admin **Settings** page.

## Deploy to Vercel, Render and hosted MySQL

The web app runs on Vercel, the API on Render (`render.yaml`) and the data on any MySQL 8 host, such as Aiven.

1. **Database.** Create a MySQL 8 service. Note its host, port, user, password and CA certificate.
2. **API.** In Render choose New > Blueprint and pick this repository. Fill in the `DB_` values and set `CLIENT_ORIGIN` to the
   Vercel address, for example `https://smart-laundry.vercel.app` with no slash at the end. Tables are created on first start.
3. **Web app.** If Render gave the API an address other than `https://smart-laundry-api.onrender.com`, change it in both places in
   `frontend/vercel.json` and push. Then import the repository in Vercel with **Root Directory** set to `frontend`.
4. **First admin.** Run `npm run create-admin` from `backend` on your computer, with the `DB_` values of the hosted database set.

Vercel forwards `/api` to Render, so the sign-in cookie belongs to the web app's own address. Live updates connect to Render directly.
Free Render services sleep when idle: the first visit is slow, and rider allocation pauses until someone opens the app.

## Put it on your own server

1. Install Node.js, MySQL 8, Nginx, PM2 and Certbot. Copy the project to `/var/www/laundry`.
2. Create the database and its user. Use your own password:
   ```sql
   CREATE DATABASE smart_laundry CHARACTER SET utf8mb4;
   CREATE USER 'laundry_app'@'localhost' IDENTIFIED BY 'a-strong-password';
   GRANT ALL ON smart_laundry.* TO 'laundry_app'@'localhost';
   ```
3. Copy `backend/.env.example` to `backend/.env` and set:
   ```
   NODE_ENV=production
   DB_PORT=3306
   DB_PASSWORD=a-strong-password
   JWT_SECRET=...                              # openssl rand -hex 32
   CLIENT_ORIGIN=https://laundry.example.com
   TRUST_PROXY=1                               # needed behind Nginx, so rate limits see real addresses
   PAYMENT_PROVIDER=none                       # cash only, see below
   ```
4. Create `frontend/.env`:
   ```
   VITE_API_URL=https://laundry.example.com/api/v1
   VITE_SOCKET_URL=https://laundry.example.com
   VITE_ENABLE_GPS_SIMULATOR=false
   ```
5. Build, create the tables and add the first admin. Do not run the demo seed.
   ```
   npm ci --omit=dev --prefix backend
   npm ci --prefix frontend && npm run build --prefix frontend
   npm run migrate --prefix backend
   cd backend && ADMIN_PASSWORD='...' npm run create-admin -- "Your name" you@example.com "+91 90000 00000"
   ```
6. Install `deploy/nginx.conf` following the notes at its top, then from the project root run
   `pm2 start deploy/ecosystem.config.cjs && pm2 save && pm2 startup`. PM2 also takes a backup at 02:30 every night.
7. Copy the backups folder to another machine, and practise a restore now and then.
8. Point an uptime monitor at `https://laundry.example.com/api/v1/health`.

HTTPS is required: browsers refuse to share a rider's location without it.

## Before real customers use it

- **Online payments are simulated.** The SRS leaves the payment provider open, so card and UPI only work in development and
  the API refuses to start in production with them on. To go live, replace `chargeOnline` and add a real refund in
  `cancelPayment`, both in `backend/src/services/payments.js`.
- **Travel times are estimates** from straight-line distance. Set `MAPS_PROVIDER=osrm` or `google` for road times.
- **Map tiles** come from OpenStreetMap's free server, which is meant for light use. Use a paid tile provider for heavy
  traffic, and change the address in `frontend/src/components/Map.jsx` and the security policy in `deploy/nginx.conf`.
- **Run one API instance.** More than one needs the Socket.IO Redis adapter.
- `subscriptions` is an empty table. The SRS lists it but defines no requirement for it in v1.
