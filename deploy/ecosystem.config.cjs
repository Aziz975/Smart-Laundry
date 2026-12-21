// PM2: from the project root, `pm2 start deploy/ecosystem.config.cjs && pm2 save`.
const path = require('node:path');

module.exports = {
  apps: [{
    name: 'laundry-api',
    cwd: path.join(__dirname, '../backend'),
    script: 'src/server.js',
    // One instance. Socket.IO rooms live in memory, so more than one needs the Redis adapter first.
    instances: 1,
    exec_mode: 'fork',
    env: { NODE_ENV: 'production' },
    kill_timeout: 12000, // longer than the 10 s the server allows itself to shut down
    max_memory_restart: '500M',
  }, {
    name: 'laundry-backup',
    cwd: path.join(__dirname, '../backend'),
    script: 'scripts/backup.js',
    env: { NODE_ENV: 'production' },
    cron_restart: '30 2 * * *', // server time
    autorestart: false,
  }],
};
