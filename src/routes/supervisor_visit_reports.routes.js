const router = require('express').Router();
const multer = require('multer');

const { readDb, writeDb, nextId } = require('../db');
const { requireAuth, requireAccess } = require('../middleware/auth');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    files: 10,
    fileSize: 5 * 1024 * 1024,
  },
});

function toPublicReport(report, db) {
  const supervisor = (db.users || []).find((u) => String(u.id) === String(report.supervisorId));
  return {
    id: report.id,
    supervisorId: report.supervisorId,
    supervisorName: supervisor?.name || report.supervisorName || '',
    supervisorEmail: supervisor?.email || report.supervisorEmail || '',
    martName: report.martName || '',
    notes: report.notes || '',
    pictures: Array.isArray(report.pictures) ? report.pictures : [],
    picturesCount: Array.isArray(report.pictures) ? report.pictures.length : 0,
    createdAt: report.createdAt,
  };
}

function isSupervisor(user) {
  return user?.role === 'supervisor';
}


// Supervisor submits visit report from mobile/app.
// Supports multipart/form-data:
// fields: martName, notes
// files: pictures
router.post('/', requireAuth, upload.array('pictures', 10), (req, res) => {
  if (!isSupervisor(req.currentUser)) {
    return res.status(403).json({
      isSuccess: false,
      message: 'Only supervisor can submit visit report',
    });
  }

  const { martName, notes } = req.body || {};

  if (!martName || !String(martName).trim()) {
    return res.status(400).json({
      isSuccess: false, 
      message: 'martName is required',
    });
  }

  const uploadedPictures = (req.files || []).map((file) => {
    return `data:${file.mimetype};base64,${file.buffer.toString('base64')}`;
  });

  const db = readDb();
  db.supervisorVisitReports = Array.isArray(db.supervisorVisitReports)
    ? db.supervisorVisitReports
    : [];

  const report = {
    id: nextId(db.supervisorVisitReports),
    supervisorId: Number(req.currentUser.id),
    supervisorName: req.currentUser.name || '',
    supervisorEmail: req.currentUser.email || '',
    martName: String(martName).trim(),
    notes: notes ? String(notes).trim() : '',
    pictures: uploadedPictures.slice(0, 10),
    createdAt: new Date().toISOString(),
  };

  db.supervisorVisitReports.push(report);
  writeDb(db);

  return res.status(201).json({
    isSuccess: true,
    message: 'Supervisor visit report submitted successfully',
    result: toPublicReport(report, db),
  });
});

// Admin panel list.
// GET /api/supervisor-visit-reports?supervisorId=1&martName=abc&limit=100
router.get('/', requireAuth, requireAccess('journeyPlans'), (req, res) => {
  const db = readDb();
  let reports = Array.isArray(db.supervisorVisitReports) ? db.supervisorVisitReports : [];

  if (req.query.supervisorId) {
    reports = reports.filter((x) => String(x.supervisorId) === String(req.query.supervisorId));
  }

  if (req.query.martName) {
    const q = String(req.query.martName).trim().toLowerCase();
    reports = reports.filter((x) => String(x.martName || '').toLowerCase().includes(q));
  }

  const limit = Math.min(Number(req.query.limit || 100), 500);
  const result = reports
    .slice()
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .slice(0, limit)
    .map((x) => toPublicReport(x, db));

  return res.json({ isSuccess: true, message: 'OK', result });
});

router.get('/:id', requireAuth, requireAccess('journeyPlans'), (req, res) => {
  const db = readDb();
  const report = (db.supervisorVisitReports || []).find((x) => String(x.id) === String(req.params.id));

  if (!report) {
    return res.status(404).json({
      isSuccess: false,
      message: 'Report not found',
    });
  }

  return res.json({
    isSuccess: true,
    message: 'OK',
    result: toPublicReport(report, db),
  });
});

module.exports = router;