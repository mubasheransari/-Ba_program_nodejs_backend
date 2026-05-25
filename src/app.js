const express = require('express');
const cors = require('cors');

const authRoutes = require('./routes/auth.routes');
const adminRoutes = require('./routes/admin.routes');
const citiesRoutes = require('./routes/cities.routes');
const locationsRoutes = require('./routes/locations.routes');
const productsRoutes = require('./routes/products.routes');
const journeyPlansRoutes = require('./routes/journey_plans.routes');
const salesRoutes = require('./routes/sales.routes');
const attendanceRoutes = require('./routes/attendance.routes');
const supervisorVisitReportsRoutes = require('./routes/supervisor_visit_reports.routes');
const { readDb, normalizeLocation } = require('./db');

const app = express();

app.use(cors());
app.use(express.json({ limit: '25mb' }));//i want to open map when ba logged in and show map in current location and i wamt that specific ba mart location to be marked attendance there i9 have also radius option to give some leverage to marked attendance if a radius is define as 50 so ba allows to marked attendance from 50 meters from exact pin location and i want to marked attendance with api call and if the ba is forget to attendance out then it will automatically attendance out on the mart closing time or define time of that from admin panel. and when user is marked attendance successfully then it will go to the dashboard automcatically and ba is unable to go on map screen view until attendance is out

app.get('/', (_req, res) => {
  res.json({ ok: true, service: 'ba-program-backend' });
});

app.get('/api/public/cities', (_req, res) => {
  const db = readDb();
  res.json({ isSuccess: true, message: 'Cities fetched successfully', result: db.cities || [] });
});

app.get('/api/public/locations', (req, res) => {
  const db = readDb();
  let list = db.locations || [];
  const { cityId, city } = req.query;
  if (cityId) list = list.filter((x) => String(x.cityId) === String(cityId));
  if (city) list = list.filter((x) => String(x.cityName || '').toLowerCase() === String(city).toLowerCase());
  res.json({ isSuccess: true, message: 'Locations fetched successfully', result: list.map(normalizeLocation) });
});

app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/cities', citiesRoutes);
app.use('/api/locations', locationsRoutes);
app.use('/api/products', productsRoutes);
app.use('/api/journey-plans', journeyPlansRoutes);
app.use('/api/supervisor-visit-reports', supervisorVisitReportsRoutes);
app.use('/api/sales', salesRoutes);
app.use('/api/attendance', attendanceRoutes);

module.exports = app;
