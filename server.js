try {
  require('dotenv').config();
} catch (e) {}

const app = require('./src/app');
const { ensureSeedAdmin } = require('./src/db');

const PORT = process.env.PORT || 5000;
const HOST = '0.0.0.0';

(async () => {
  await ensureSeedAdmin();
  app.listen(PORT, HOST, () => {
    console.log(`Local:   http://localhost:${PORT}`);
    console.log(`Network: http://192.168.2.88:${PORT}`);
  });
})();