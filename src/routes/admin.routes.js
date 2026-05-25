const router = require('express').Router();
const bcrypt = require('bcryptjs');

const { readDb, writeDb, nextId } = require('../db');
const { requireAuth, requireRole, requireAccess } = require('../middleware/auth');
const { NAV_KEYS, DEFAULT_SUB_ADMIN_PERMISSIONS, normalizePermissions } = require('../permissions');

function isBaRole(userOrRole) {
  const role = typeof userOrRole === 'string' ? userOrRole : userOrRole?.role;
  return role === 'ba' || role === 'employee';
}

function toPublicUser(u, db) {
  const assignedLocation = u.assignedLocationId ? (db?.locations || []).find((l) => String(l.id) === String(u.assignedLocationId)) : null;
  const assignedLocationName = assignedLocation?.martName || u.assignedLocationName || '';
  const assignedLocationArea = assignedLocation?.area || '';
  const assignedLocationCityName = assignedLocation?.cityName || '';
  return {
    id: u.id,
    role: u.role,
    name: u.name,
    email: u.email,
    city: u.city,
    location: u.location,
    employeeCnic: u.employeeCnic,
    cnicNumber: u.cnicNumber,
    isApproved: u.isApproved,
    isActive: u.isActive !== false,
    createdAt: u.createdAt,
    passwordPlain: u.passwordPlain || '',
    assignedLocationId: u.assignedLocationId ?? null,
    assignedLocationName,
    assignedLocationArea,
    assignedLocationCityName,
    assignedLocationLabel: [assignedLocationName, assignedLocationArea].filter(Boolean).join(' - '),
    permissions: u.role === 'sub_admin' ? normalizePermissions(u.permissions || DEFAULT_SUB_ADMIN_PERMISSIONS) : undefined,
  };
}

router.get('/users', requireAuth, requireAccess('users'), (req, res) => {
  const { status } = req.query;
  const db = readDb();
  let users = (db.users || [])
    .filter((u) => u.role !== 'admin')
    .map((u) => toPublicUser(u, db));

  if (status === 'pending') {
    users = users.filter((u) => isBaRole(u) && u.isApproved !== true);
  }

  return res.json({ isSuccess: true, message: 'OK', result: users });
});

router.patch('/users/:id/assignment', requireAuth, requireAccess('users'), (req, res) => {
  const db = readDb();
  const id = Number(req.params.id);
  const user = (db.users || []).find((u) => Number(u.id) === id);
  if (!user) return res.status(404).json({ isSuccess: false, message: 'User not found' });
  if (!isBaRole(user)) return res.status(400).json({ isSuccess: false, message: 'Only BA users can be assigned to mart locations' });

  const locationId = req.body?.locationId;
  if (!locationId) {
    user.assignedLocationId = null;
    user.assignedLocationName = '';
    writeDb(db);
    return res.json({ isSuccess: true, message: 'Mart assignment cleared', result: toPublicUser(user, db) });
  }

  const location = (db.locations || []).find((l) => String(l.id) === String(locationId));
  if (!location) return res.status(404).json({ isSuccess: false, message: 'Location not found' });

  user.assignedLocationId = location.id;
  user.assignedLocationName = location.martName;
  user.city = String(location.cityName || user.city || '').trim();
  user.location = `${location.martName}${location.area ? ` - ${location.area}` : ''}`;
  writeDb(db);
  return res.json({ isSuccess: true, message: 'Mart assignment updated', result: toPublicUser(user, db) });
});

router.get('/stats', requireAuth, requireAccess('dashboard'), (req, res) => {
  const db = readDb();
  const employees = db.users.filter((u) => isBaRole(u)).length;
  const supervisors = db.users.filter((u) => u.role === 'supervisor').length;
  const subAdmins = db.users.filter((u) => u.role === 'sub_admin').length;
  const pending = db.users.filter((u) => isBaRole(u) && u.isApproved !== true).length;
  const activeUsers = db.users.filter((u) => u.role !== 'admin' && u.isActive !== false).length;
  const sales = db.sales || [];
  const totalQuantityKg = sales.reduce((sum, sale) => sum + Number(sale.totalQuantityKg || 0), 0);
  const todaysDate = new Date().toISOString().slice(0, 10);
  const todaysAttendance = (db.attendanceRecords || []).filter((x) => String(x.date) === todaysDate).length;
  return res.json({
    isSuccess: true,
    message: 'OK',
    result: {
      pending,
      employees,
      supervisors,
      subAdmins,
      activeUsers,
      cities: db.cities.length,
      locations: db.locations.length,
      products: db.products.length,
      sales: sales.length,
      todaysAttendance,
      totalSalesKg: Math.round((totalQuantityKg + Number.EPSILON) * 100) / 100,
    },
  });
});

router.post('/users/:id/approve', requireAuth, requireAccess('users'), (req, res) => {
  const db = readDb();
  const id = Number(req.params.id);
  const user = (db.users || []).find((u) => Number(u.id) === id);
  if (!user) return res.status(404).json({ isSuccess: false, message: 'User not found' });
  if (!isBaRole(user)) {
    return res.status(400).json({ isSuccess: false, message: 'Only BA users require approval' });
  }

  user.isApproved = true;
  writeDb(db);
  return res.json({ isSuccess: true, message: 'User approved', result: { id: user.id } });
});

router.patch('/users/:id/status', requireAuth, requireAccess('users'), (req, res) => {
  const db = readDb();
  const id = Number(req.params.id);
  const user = (db.users || []).find((u) => Number(u.id) === id);
  if (!user) return res.status(404).json({ isSuccess: false, message: 'User not found' });
  if (user.role === 'admin') {
    return res.status(400).json({ isSuccess: false, message: 'Super admin status cannot be changed here' });
  }

  user.isActive = req.body?.isActive !== false;
  writeDb(db);
  return res.json({ isSuccess: true, message: 'Status updated', result: toPublicUser(user, db) });
});

router.delete('/users/:id', requireAuth, requireAccess('users'), (req, res) => {
  const db = readDb();
  const id = Number(req.params.id);
  const user = (db.users || []).find((u) => Number(u.id) === id);
  if (!user) return res.status(404).json({ isSuccess: false, message: 'User not found' });
  if (user.role === 'admin') {
    return res.status(400).json({ isSuccess: false, message: 'Super admin cannot be deleted' });
  }

  db.users = db.users.filter((u) => Number(u.id) !== id);
  db.attendanceRecords = (db.attendanceRecords || []).filter((x) => Number(x.userId) !== id);
  writeDb(db);
  return res.json({ isSuccess: true, message: 'User deleted', result: { id } });
});

router.post('/supervisors', requireAuth, requireAccess('supervisors'), async (req, res) => {
  const { name, email, cnicNumber, city, password, confirmPassword } = req.body || {};
  if (!name || !email || !cnicNumber || !city || !password || !confirmPassword) {
    return res.status(400).json({ isSuccess: false, message: 'All fields are required' });
  }
  if (password !== confirmPassword) {
    return res.status(400).json({ isSuccess: false, message: 'Passwords do not match' });
  }

  const db = readDb();
  const em = String(email).toLowerCase();
  const exists = (db.users || []).some((u) => u.email === em);
  if (exists) return res.status(409).json({ isSuccess: false, message: 'Email already exists' });

  const passwordHash = await bcrypt.hash(password, 10);
  const user = {
    id: nextId(db.users),
    role: 'supervisor',
    name,
    email: em,
    cnicNumber,
    city,
    passwordHash,
    passwordPlain: String(password),
    isApproved: true,
    isActive: true,
    createdAt: new Date().toISOString(),
  };
  db.users.push(user);
  writeDb(db);

  return res.json({ isSuccess: true, message: 'Supervisor created', result: toPublicUser(user, db) });
});

router.patch('/supervisors/:id', requireAuth, requireAccess('supervisors'), (req, res) => {
  const db = readDb();
  const user = (db.users || []).find((u) => Number(u.id) === Number(req.params.id) && u.role === 'supervisor');
  if (!user) return res.status(404).json({ isSuccess: false, message: 'Supervisor not found' });

  user.isActive = req.body?.isActive !== false;
  writeDb(db);
  return res.json({ isSuccess: true, message: 'Supervisor updated', result: toPublicUser(user, db) });
});

router.delete('/supervisors/:id', requireAuth, requireAccess('supervisors'), (req, res) => {
  const db = readDb();
  const user = (db.users || []).find((u) => Number(u.id) === Number(req.params.id) && u.role === 'supervisor');
  if (!user) return res.status(404).json({ isSuccess: false, message: 'Supervisor not found' });

  db.users = db.users.filter((u) => Number(u.id) !== Number(req.params.id));
  db.journeyPlans = (db.journeyPlans || []).filter((p) => Number(p.supervisorId) !== Number(req.params.id));
  db.attendanceRecords = (db.attendanceRecords || []).filter((x) => Number(x.userId) !== Number(req.params.id));
  writeDb(db);
  return res.json({ isSuccess: true, message: 'Supervisor deleted', result: { id: Number(req.params.id) } });
});

router.get('/sub-admins', requireAuth, requireRole('admin'), (req, res) => {
  const db = readDb();
  const rows = (db.users || []).filter((u) => u.role === 'sub_admin').map((u) => toPublicUser(u, db));
  return res.json({ isSuccess: true, message: 'OK', result: { navKeys: NAV_KEYS, rows } });
});

router.post('/sub-admins', requireAuth, requireRole('admin'), async (req, res) => {
  const { name, email, city, password, confirmPassword, permissions } = req.body || {};
  if (!name || !email || !password || !confirmPassword) {
    return res.status(400).json({ isSuccess: false, message: 'Name, email and passwords are required' });
  }
  if (password !== confirmPassword) {
    return res.status(400).json({ isSuccess: false, message: 'Passwords do not match' });
  }

  const db = readDb();
  const em = String(email).trim().toLowerCase();
  if ((db.users || []).some((u) => u.email === em)) {
    return res.status(409).json({ isSuccess: false, message: 'Email already exists' });
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const user = {
    id: nextId(db.users),
    role: 'sub_admin',
    name: String(name).trim(),
    email: em,
    city: city ? String(city).trim() : '',
    passwordHash,
    passwordPlain: String(password),
    permissions: normalizePermissions(permissions || DEFAULT_SUB_ADMIN_PERMISSIONS),
    isApproved: true,
    isActive: true,
    createdAt: new Date().toISOString(),
  };
  db.users.push(user);
  writeDb(db);

  return res.json({ isSuccess: true, message: 'Sub admin created', result: toPublicUser(user, db) });
});

router.patch('/sub-admins/:id/permissions', requireAuth, requireRole('admin'), (req, res) => {
  const db = readDb();
  const user = (db.users || []).find((u) => Number(u.id) === Number(req.params.id) && u.role === 'sub_admin');
  if (!user) return res.status(404).json({ isSuccess: false, message: 'Sub admin not found' });

  user.permissions = normalizePermissions(req.body?.permissions || {});
  writeDb(db);
  return res.json({ isSuccess: true, message: 'Permissions updated', result: toPublicUser(user, db) });
});

module.exports = router;
