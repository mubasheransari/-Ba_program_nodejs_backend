const router = require('express').Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const { readDb, writeDb, nextId } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { DEFAULT_SUB_ADMIN_PERMISSIONS } = require('../permissions');

function isBaRole(userOrRole) {
  const role = typeof userOrRole === 'string' ? userOrRole : userOrRole?.role;
  return role === 'ba' || role === 'employee';
}

function signToken(user) {
  return jwt.sign(
    { id: user.id, role: user.role, email: user.email, name: user.name },
    process.env.JWT_SECRET || 'secret',
    { expiresIn: process.env.JWT_EXPIRES || '7d' },
  );
}

function sanitizeUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    city: user.city || '',
    location: user.location || '',
    assignedLocationId: user.assignedLocationId ?? null,
    assignedLocationName: user.assignedLocationName || '',
    employeeCnic: user.employeeCnic || '',
    cnicNumber: user.cnicNumber || '',
    isApproved: user.isApproved === true,
    isActive: user.isActive !== false,
    permissions: user.role === 'sub_admin'
      ? (user.permissions || DEFAULT_SUB_ADMIN_PERMISSIONS)
      : undefined,
    createdAt: user.createdAt,
  };
}

function findCityByName(db, cityName) {
  return (db.cities || []).find(
    (c) => String(c.name).trim().toLowerCase() === String(cityName).trim().toLowerCase(),
  );
}

// Unified signup route
router.post('/signup', async (req, res) => {
  const {
    role,
    name,
    email,
    city,
    employeeCnic,
    cnicNumber,
    location,
    locationId,
    password,
    confirmPassword,
  } = req.body || {};

  if (!role) {
    return res.status(400).json({
      isSuccess: false,
      message: 'role is required and must be ba or supervisor',
    });
  }

  const normalizedRole = String(role).trim().toLowerCase();

  if (!['ba', 'supervisor'].includes(normalizedRole)) {
    return res.status(400).json({
      isSuccess: false,
      message: 'Invalid role. Allowed values are ba and supervisor',
    });
  }

  if (!name || !email || !password || !confirmPassword) {
    return res.status(400).json({
      isSuccess: false,
      message: 'role, name, email, password and confirmPassword are required',
    });
  }

  if (password !== confirmPassword) {
    return res.status(400).json({
      isSuccess: false,
      message: 'Passwords do not match',
    });
  }

  const db = readDb();
  const normalizedEmail = String(email).trim().toLowerCase();

  const exists = (db.users || []).find(
    (u) => String(u.email).trim().toLowerCase() === normalizedEmail,
  );

  if (exists) {
    return res.status(409).json({
      isSuccess: false,
      message: 'Email already exists',
    });
  }

  // BA signup
  if (normalizedRole === 'ba') {
    if (!city) {
      return res.status(400).json({
        isSuccess: false,
        message: 'city is required for BA signup',
      });
    }

    if (!employeeCnic || !locationId) {
      return res.status(400).json({
        isSuccess: false,
        message: 'For BA signup, employeeCnic and locationId are required',
      });
    }

    const cityObj = findCityByName(db, city);
    if (!cityObj) {
      return res.status(404).json({
        isSuccess: false,
        message: 'Selected city not found',
      });
    }

    const selectedLocation = (db.locations || []).find(
      (x) => String(x.id) === String(locationId),
    );

    if (!selectedLocation) {
      return res.status(404).json({
        isSuccess: false,
        message: 'Selected mart location not found',
      });
    }

    if (String(selectedLocation.cityId) !== String(cityObj.id)) {
      return res.status(400).json({
        isSuccess: false,
        message: 'Selected mart does not belong to the selected city',
      });
    }

    const martName = String(selectedLocation.martName || '').trim();
    const martArea = String(selectedLocation.area || '').trim();
    const locationLabel = [martName, martArea].filter(Boolean).join(' - ');
    const passwordHash = await bcrypt.hash(String(password), 10);

    const user = {
      id: nextId(db.users),
      name: String(name).trim(),
      email: normalizedEmail,
      role: 'ba',
      city: String(cityObj.name).trim(),
      employeeCnic: String(employeeCnic).trim(),
      location: locationLabel,
      assignedLocationId: Number(selectedLocation.id),
      assignedLocationName: martName,
      isApproved: false,
      isActive: true,
      passwordHash,
      passwordPlain: String(password),
      createdAt: new Date().toISOString(),
    };

    db.users.push(user);
    writeDb(db);

    return res.status(201).json({
      isSuccess: true,
      message: 'BA signup successful. Awaiting admin approval.',
      result: { user: sanitizeUser(user) },
    });
  }

  // Supervisor signup
  const passwordHash = await bcrypt.hash(String(password), 10);

  const supervisorUser = {
    id: nextId(db.users),
    name: String(name).trim(),
    email: normalizedEmail,
    role: 'supervisor',
    cnicNumber: cnicNumber ? String(cnicNumber).trim() : '',
    city: city ? String(city).trim() : '',
    location: location ? String(location).trim() : '',
    isApproved: true,
    isActive: true,
    passwordHash,
    passwordPlain: String(password),
    createdAt: new Date().toISOString(),
  };

  db.users.push(supervisorUser);
  writeDb(db);

  return res.status(201).json({
    isSuccess: true,
    message: 'Supervisor account created successfully',
    result: { user: sanitizeUser(supervisorUser) },
  });
});

// BA-only signup route
router.post('/ba/signup', async (req, res) => {
  const { name, email, city, employeeCnic, locationId, password, confirmPassword } = req.body || {};

  if (!name || !email || !city || !employeeCnic || !locationId || !password || !confirmPassword) {
    return res.status(400).json({
      isSuccess: false,
      message: 'name, email, city, employeeCnic, locationId, password and confirmPassword are required',
    });
  }

  if (password !== confirmPassword) {
    return res.status(400).json({
      isSuccess: false,
      message: 'Passwords do not match',
    });
  }

  const db = readDb();
  const normalizedEmail = String(email).trim().toLowerCase();

  const exists = (db.users || []).find(
    (u) => String(u.email).trim().toLowerCase() === normalizedEmail,
  );

  if (exists) {
    return res.status(409).json({
      isSuccess: false,
      message: 'Email already exists',
    });
  }

  const cityObj = findCityByName(db, city);
  if (!cityObj) {
    return res.status(404).json({
      isSuccess: false,
      message: 'Selected city not found',
    });
  }

  const selectedLocation = (db.locations || []).find(
    (x) => String(x.id) === String(locationId),
  );

  if (!selectedLocation) {
    return res.status(404).json({
      isSuccess: false,
      message: 'Selected mart location not found',
    });
  }

  if (String(selectedLocation.cityId) !== String(cityObj.id)) {
    return res.status(400).json({
      isSuccess: false,
      message: 'Selected mart does not belong to the selected city',
    });
  }

  const martName = String(selectedLocation.martName || '').trim();
  const martArea = String(selectedLocation.area || '').trim();
  const locationLabel = [martName, martArea].filter(Boolean).join(' - ');
  const passwordHash = await bcrypt.hash(String(password), 10);

  const user = {
    id: nextId(db.users),
    name: String(name).trim(),
    email: normalizedEmail,
    role: 'ba',
    city: String(cityObj.name).trim(),
    employeeCnic: String(employeeCnic).trim(),
    location: locationLabel,
    assignedLocationId: Number(selectedLocation.id),
    assignedLocationName: martName,
    isApproved: false,
    isActive: true,
    passwordHash,
    passwordPlain: String(password),
    createdAt: new Date().toISOString(),
  };

  db.users.push(user);
  writeDb(db);

  return res.status(201).json({
    isSuccess: true,
    message: 'Signup successful. Awaiting admin approval.',
    result: { user: sanitizeUser(user) },
  });
});

// Supervisor-only signup route
router.post('/supervisor/signup', async (req, res) => {
  const { name, email, cnicNumber, city, location, password, confirmPassword } = req.body || {};

  if (!name || !email || !password || !confirmPassword) {
    return res.status(400).json({
      isSuccess: false,
      message: 'name, email, password and confirmPassword are required',
    });
  }

  if (password !== confirmPassword) {
    return res.status(400).json({
      isSuccess: false,
      message: 'Passwords do not match',
    });
  }

  const db = readDb();
  const normalizedEmail = String(email).trim().toLowerCase();

  const exists = (db.users || []).find(
    (u) => String(u.email).trim().toLowerCase() === normalizedEmail,
  );

  if (exists) {
    return res.status(409).json({
      isSuccess: false,
      message: 'Email already exists',
    });
  }

  const passwordHash = await bcrypt.hash(String(password), 10);

  const user = {
    id: nextId(db.users),
    name: String(name).trim(),
    email: normalizedEmail,
    role: 'supervisor',
    cnicNumber: cnicNumber ? String(cnicNumber).trim() : '',
    city: city ? String(city).trim() : '',
    location: location ? String(location).trim() : '',
    isApproved: true,
    isActive: true,
    passwordHash,
    passwordPlain: String(password),
    createdAt: new Date().toISOString(),
  };

  db.users.push(user);
  writeDb(db);

  return res.status(201).json({
    isSuccess: true,
    message: 'Supervisor account created successfully',
    result: { user: sanitizeUser(user) },
  });
});

async function doLogin(req, res, { role, adminPanel, issueToken } = {}) {
  const { email, password } = req.body || {};

  if (!email || !password) {
    return res.status(400).json({
      isSuccess: false,
      message: 'Email and password are required',
    });
  }

  const db = readDb();
  const user = (db.users || []).find(
    (u) => String(u.email).trim().toLowerCase() === String(email).trim().toLowerCase(),
  );

  if (!user) {
    return res.status(401).json({
      isSuccess: false,
      message: 'Invalid email or password',
    });
  }

  if (role && user.role !== role) {
    return res.status(403).json({
      isSuccess: false,
      message: 'Access denied',
    });
  }

  if (adminPanel && !['admin', 'sub_admin'].includes(user.role)) {
    return res.status(403).json({
      isSuccess: false,
      message: 'Access denied',
    });
  }

  if (user.isActive === false) {
    return res.status(403).json({
      isSuccess: false,
      message: 'Your account has been disabled',
    });
  }

  const ok = await bcrypt.compare(String(password), user.passwordHash);
  if (!ok) {
    return res.status(401).json({
      isSuccess: false,
      message: 'Invalid email or password',
    });
  }

  if (isBaRole(user) && !user.isApproved) {
    return res.status(403).json({
      isSuccess: false,
      message: 'Admin approval is needed. Ask your manager to approve your account.',
    });
  }

  const result = { user: sanitizeUser(user) };
  if (issueToken) {
    result.token = signToken(user);
  }

  return res.json({
    isSuccess: true,
    message: 'Login successful',
    result,
  });
}

router.post('/login', async (req, res) => doLogin(req, res, { issueToken: true }));
router.post('/admin/login', async (req, res) => doLogin(req, res, { adminPanel: true, issueToken: true }));

router.get('/me', requireAuth, async (req, res) => {
  return res.json({
    isSuccess: true,
    message: 'Current user fetched successfully',
    result: { user: sanitizeUser(req.currentUser) },
  });
});

module.exports = router;