const router = require('express').Router();
const { readDb, writeDb, nextId } = require('../db');
const { requireAuth, requireAccess } = require('../middleware/auth');

function isBaRole(userOrRole) {
  const role = typeof userOrRole === 'string' ? userOrRole : userOrRole?.role;
  return role === 'ba' || role === 'employee';
}

function toYmd(v = new Date()) {
  return new Date(v).toISOString().slice(0, 10);
}

function nowIso() {
  return new Date().toISOString();
}

function parseTimeToMinutes(value) {
  if (!value) return null;
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(value).trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function getCurrentMinutes() {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (Number(deg) * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

function findLocation(db, id) {
  return (db.locations || []).find((l) => String(l.id) === String(id)) || null;
}

function getLocationCloseMinutes(location) {
  return parseTimeToMinutes(location?.closingTime) ?? (23 * 60 + 59);
}

function formatMinutesTo12Hour(totalMinutes) {
  if (totalMinutes === null || totalMinutes === undefined || Number.isNaN(Number(totalMinutes))) return '';
  const mins = Number(totalMinutes);
  const hh24 = Math.floor(mins / 60) % 24;
  const mm = mins % 60;
  const suffix = hh24 >= 12 ? 'PM' : 'AM';
  const hh12 = hh24 % 12 || 12;
  return `${hh12}:${String(mm).padStart(2, '0')} ${suffix}`;
}

function isBeforeClosingTime(location) {
  const cutoff = getLocationCloseMinutes(location);
  return getCurrentMinutes() < cutoff;
}

function applyAutoCheckout(db) {
  const now = new Date();
  const currentDate = toYmd(now);
  const currentMinutes = getCurrentMinutes();
  let changed = false;

  for (const rec of db.attendanceRecords || []) {
    if (rec.checkOutAt) continue;
    const location = findLocation(db, rec.locationId);
    const recordDate = String(rec.date || currentDate);
    if (recordDate > currentDate) continue;
    const cutoff = getLocationCloseMinutes(location);
    const shouldClose = recordDate < currentDate || currentMinutes >= cutoff;
    if (!shouldClose) continue;

    const hh = String(Math.floor(cutoff / 60)).padStart(2, '0');
    const mm = String(cutoff % 60).padStart(2, '0');
    rec.checkOutAt = `${recordDate}T${hh}:${mm}:00.000Z`;
    rec.checkOutSource = 'auto';
    rec.updatedAt = nowIso();
    changed = true;
  }

  if (changed) writeDb(db);
}

function getTodayPlanLocations(db, supervisorId, date) {
  const plan = (db.journeyPlans || []).find((p) => String(p.supervisorId) === String(supervisorId) && String(date) >= String(p.startDate) && String(date) <= String(p.endDate));
  if (!plan) return [];
  const ids = Array.isArray(plan.days?.[date]) ? plan.days[date].map(String) : [];
  return ids.map((id) => findLocation(db, id)).filter(Boolean);
}

function serialize(rec, db) {
  const user = (db.users || []).find((u) => String(u.id) === String(rec.userId));
  const location = findLocation(db, rec.locationId);
  return {
    ...rec,
    userName: user?.name || '',
    userEmail: user?.email || '',
    userRole: user?.role || '',
    locationName: location?.martName || rec.locationName || '',
    locationArea: location?.area || '',
    locationCity: location?.cityName || '',
  };
}

function openRecordFor(db, userId, locationId, date, visitType) {
  return (db.attendanceRecords || []).find((x) => String(x.userId) === String(userId) && String(x.locationId) === String(locationId) && String(x.date) === String(date) && String(x.visitType || 'single') === String(visitType || 'single') && !x.checkOutAt) || null;
}

router.get('/settings', requireAuth, (req, res) => {
  const db = readDb();
  return res.json({
    isSuccess: true,
    message: 'OK',
    result: {
      autoCheckoutFallback: '23:59',
      message: 'When location closing time is not defined, checkout is auto-marked at 11:59 PM.',
    },
  });
});

router.get('/', requireAuth, requireAccess('attendance'), (req, res) => {
  const db = readDb();
  applyAutoCheckout(db);
  let rows = db.attendanceRecords || [];
  const { date, role, userId } = req.query;
  if (date) rows = rows.filter((x) => String(x.date) === String(date));
  if (userId) rows = rows.filter((x) => String(x.userId) === String(userId));
  if (role) {
    rows = rows.filter((x) => {
      const user = (db.users || []).find((u) => String(u.id) === String(x.userId));
      return String(user?.role) === String(role);
    });
  }
  rows = rows.map((x) => serialize(x, db)).sort((a, b) => String(b.checkInAt || '').localeCompare(String(a.checkInAt || '')));
  return res.json({ isSuccess: true, message: 'OK', result: rows });
});

router.get('/my', requireAuth, (req, res) => {
  const db = readDb();
  applyAutoCheckout(db);
  const date = String(req.query.date || toYmd());
  const rows = (db.attendanceRecords || []).filter((x) => String(x.userId) === String(req.currentUser.id) && String(x.date) === date).map((x) => serialize(x, db));
  const assignedLocation = isBaRole(req.currentUser) ? findLocation(db, req.currentUser.assignedLocationId) : null;
  const journeyLocations = req.currentUser.role === 'supervisor' ? getTodayPlanLocations(db, req.currentUser.id, date) : [];
  return res.json({
    isSuccess: true,
    message: 'OK',
    result: {
      date,
      assignedLocation,
      journeyLocations,
      rows,
      note: isBaRole(req.currentUser)
        ? 'BA can mark attendance only against assigned mart location.'
        : 'Supervisor attendance is mandatory against each journey plan location.',
    },
  });
});

router.post('/mark-in', requireAuth, (req, res) => {
  const { lat, lng, locationId } = req.body || {};
  if (lat === undefined || lng === undefined) {
    return res.status(400).json({ isSuccess: false, message: 'lat and lng are required' });
  }
  const db = readDb();
  applyAutoCheckout(db);
  db.attendanceRecords = db.attendanceRecords || [];
  const user = req.currentUser;
  const date = toYmd();

  if (isBaRole(user)) {
    if (!user.assignedLocationId) {
      return res.status(400).json({ isSuccess: false, message: 'BA is not assigned to any mart location yet' });
    }
    const location = findLocation(db, user.assignedLocationId);
    if (!location) return res.status(404).json({ isSuccess: false, message: 'Assigned mart location not found' });
    const distance = haversineMeters(Number(lat), Number(lng), Number(location.lat), Number(location.lng));
    if (distance > Number(location.radiusMeters || 50)) {
      return res.status(400).json({ isSuccess: false, message: `You are outside the allowed mart attendance radius. Distance ${distance}m, allowed ${location.radiusMeters}m.` });
    }
    const existing = openRecordFor(db, user.id, location.id, date, 'single');
    if (existing) return res.json({ isSuccess: true, message: 'Attendance already marked in', result: serialize(existing, db) });

    const rec = {
      id: nextId(db.attendanceRecords),
      userId: user.id,
      locationId: location.id,
      locationName: location.martName,
      role: 'ba',
      date,
      attendanceType: 'ba_mart',
      visitType: 'single',
      checkInAt: nowIso(),
      checkInLat: Number(lat),
      checkInLng: Number(lng),
      checkInDistanceMeters: distance,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    db.attendanceRecords.push(rec);
    writeDb(db);
    return res.json({ isSuccess: true, message: 'Attendance in marked', result: serialize(rec, db) });
  }

  if (user.role === 'supervisor') {
    if (!locationId) return res.status(400).json({ isSuccess: false, message: 'locationId is required for supervisor attendance' });
    const planned = getTodayPlanLocations(db, user.id, date);
    const location = planned.find((x) => String(x.id) === String(locationId));
    if (!location) {
      return res.status(400).json({ isSuccess: false, message: 'This location is not assigned in today\'s journey plan' });
    }
    const distance = haversineMeters(Number(lat), Number(lng), Number(location.lat), Number(location.lng));
    if (distance > Number(location.radiusMeters || 50)) {
      return res.status(400).json({ isSuccess: false, message: `You are outside the allowed journey plan radius. Distance ${distance}m, allowed ${location.radiusMeters}m.` });
    }
    const existing = openRecordFor(db, user.id, location.id, date, 'journey_visit');
    if (existing) return res.json({ isSuccess: true, message: 'Visit already marked in', result: serialize(existing, db) });

    const rec = {
      id: nextId(db.attendanceRecords),
      userId: user.id,
      locationId: location.id,
      locationName: location.martName,
      role: 'supervisor',
      date,
      attendanceType: 'journey_plan',
      visitType: 'journey_visit',
      checkInAt: nowIso(),
      checkInLat: Number(lat),
      checkInLng: Number(lng),
      checkInDistanceMeters: distance,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    db.attendanceRecords.push(rec);
    writeDb(db);
    return res.json({ isSuccess: true, message: 'Supervisor visit in marked', result: serialize(rec, db) });
  }

  return res.status(403).json({ isSuccess: false, message: 'Attendance marking is only available for BA and supervisor roles' });
});

router.post('/mark-out', requireAuth, (req, res) => {
  const { lat, lng, locationId, proceedEarlyCheckout } = req.body || {};
  const db = readDb();
  applyAutoCheckout(db);
  const user = req.currentUser;
  const date = toYmd();

  if (isBaRole(user)) {
    const location = findLocation(db, user.assignedLocationId);
    if (!location) return res.status(404).json({ isSuccess: false, message: 'Assigned mart location not found' });
    const rec = openRecordFor(db, user.id, location.id, date, 'single');
    if (!rec) return res.status(404).json({ isSuccess: false, message: 'No active BA attendance found for today' });

    const closeMinutes = getLocationCloseMinutes(location);
    if (!proceedEarlyCheckout && isBeforeClosingTime(location)) {
      return res.status(409).json({
        isSuccess: false,
        message: `End time is ${formatMinutesTo12Hour(closeMinutes)}. Please confirm to proceed with attendance out before closing time.`,
        result: {
          requiresConfirmation: true,
          proceedKey: 'proceedEarlyCheckout',
          closingTime: location.closingTime || '23:59',
          closingTimeLabel: formatMinutesTo12Hour(closeMinutes),
          locationId: location.id,
          attendanceId: rec.id,
        },
      });
    }

    rec.checkOutAt = nowIso();
    rec.checkOutLat = lat !== undefined ? Number(lat) : null;
    rec.checkOutLng = lng !== undefined ? Number(lng) : null;
    rec.checkOutSource = proceedEarlyCheckout ? 'manual_early_confirmed' : 'manual';
    rec.updatedAt = nowIso();
    writeDb(db);
    return res.json({ isSuccess: true, message: 'Attendance out marked', result: serialize(rec, db) });
  }

  if (user.role === 'supervisor') {
    if (!locationId) return res.status(400).json({ isSuccess: false, message: 'locationId is required for supervisor checkout' });
    const location = findLocation(db, locationId);
    if (!location) return res.status(404).json({ isSuccess: false, message: 'Location not found' });
    const rec = openRecordFor(db, user.id, locationId, date, 'journey_visit');
    if (!rec) return res.status(404).json({ isSuccess: false, message: 'No active supervisor visit found for this location today' });

    const closeMinutes = getLocationCloseMinutes(location);
    if (!proceedEarlyCheckout && isBeforeClosingTime(location)) {
      return res.status(409).json({
        isSuccess: false,
        message: `End time is ${formatMinutesTo12Hour(closeMinutes)}. Please confirm to proceed with attendance out before closing time.`,
        result: {
          requiresConfirmation: true,
          proceedKey: 'proceedEarlyCheckout',
          closingTime: location.closingTime || '23:59',
          closingTimeLabel: formatMinutesTo12Hour(closeMinutes),
          locationId: location.id,
          attendanceId: rec.id,
        },
      });
    }

    rec.checkOutAt = nowIso();
    rec.checkOutLat = lat !== undefined ? Number(lat) : null;
    rec.checkOutLng = lng !== undefined ? Number(lng) : null;
    rec.checkOutSource = proceedEarlyCheckout ? 'manual_early_confirmed' : 'manual';
    rec.updatedAt = nowIso();
    writeDb(db);
    return res.json({ isSuccess: true, message: 'Supervisor visit out marked', result: serialize(rec, db) });
  }

  return res.status(403).json({ isSuccess: false, message: 'Attendance marking is only available for BA and supervisor roles' });
});

module.exports = router;
