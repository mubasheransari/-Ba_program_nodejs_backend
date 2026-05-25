const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { DEFAULT_SUB_ADMIN_PERMISSIONS, normalizePermissions } = require('./permissions');

const DB_PATH = path.join(__dirname, '..', 'data', 'db.json');

function round3(value) {
  return Math.round((Number(value || 0) + Number.EPSILON) * 1000) / 1000;
}

function parseWeightToKg(weight, unit) {
  if (weight === undefined || weight === null || weight === '') return 0;
  const raw = String(weight).trim().toLowerCase();
  const numeric = Number.parseFloat(raw.replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(numeric) || numeric <= 0) return 0;

  const normalizedUnit = String(unit || '').trim().toLowerCase();
  if (normalizedUnit === 'gram' || normalizedUnit === 'grams' || normalizedUnit === 'g' || raw.includes('gram') || /gr/.test(raw) || raw.endsWith('g')) {
    return round3(numeric / 1000);
  }
  return round3(numeric);
}

function formatWeightKg(value) {
  const n = round3(value);
  return `${n} KG`;
}

function normalizeBrand(brand) {
  return {
    ...brand,
    id: Number(brand.id || 0),
    name: String(brand.name || '').trim(),
    logoUrl: String(brand.logoUrl || '').trim(),
  };
}

function normalizeProduct(product) {
  const weightKg = product.weightKg && Number(product.weightKg) > 0 ? round3(product.weightKg) : parseWeightToKg(product.weight, product.weightUnit);
  return {
    ...product,
    id: Number(product.id || 0),
    brandId: product.brandId !== undefined && product.brandId !== null && product.brandId !== '' ? Number(product.brandId) : null,
    brandName: String(product.brandName || '').trim(),
    brandLogoUrl: String(product.brandLogoUrl || '').trim(),
    quantity: Number(product.quantity || 0),
    weightKg,
    weight: formatWeightKg(weightKg),
    weightUnit: 'kg',
  };
}

function ensureDbFile() {
  const dir = path.dirname(DB_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(DB_PATH)) {
    fs.writeFileSync(
      DB_PATH,
      JSON.stringify({
        users: [], cities: [], locations: [], brands: [], products: [], journeyPlans: [], supervisorVisitReports: [], sales: [], salesCart: [], attendanceRecords: [], appSettings: {},
      }, null, 2),
      'utf8'
    );
  }
}

function normalizeLocation(location) {
  return {
    ...location,
    radiusMeters: Number(location.radiusMeters ?? location.diameter ?? 50) || 50,
    openingTime: location.openingTime ? String(location.openingTime) : '',
    closingTime: location.closingTime ? String(location.closingTime) : '',
  };
}

function ensureCollections(db) {
  db.users = Array.isArray(db.users) ? db.users : [];
  db.cities = Array.isArray(db.cities) ? db.cities : [];
  db.locations = Array.isArray(db.locations) ? db.locations : [];
  db.brands = Array.isArray(db.brands) ? db.brands : [];
  db.products = Array.isArray(db.products) ? db.products : [];
  db.journeyPlans = Array.isArray(db.journeyPlans) ? db.journeyPlans : [];
  db.supervisorVisitReports = Array.isArray(db.supervisorVisitReports) ? db.supervisorVisitReports : [];
  db.sales = Array.isArray(db.sales) ? db.sales : [];
  db.salesCart = Array.isArray(db.salesCart) ? db.salesCart : [];
  db.attendanceRecords = Array.isArray(db.attendanceRecords) ? db.attendanceRecords : [];
  db.appSettings = db.appSettings && typeof db.appSettings === 'object' ? db.appSettings : {};
  db.appSettings.attendance = db.appSettings.attendance && typeof db.appSettings.attendance === 'object' ? db.appSettings.attendance : {};

  db.users = db.users.map((user) => ({
    isActive: user.isActive !== false,
    assignedLocationId: user.assignedLocationId ?? null,
    assignedLocationName: user.assignedLocationName ?? '',
    ...(user.role === 'sub_admin'
      ? { permissions: normalizePermissions(user.permissions || DEFAULT_SUB_ADMIN_PERMISSIONS) }
      : {}),
    ...user,
  }));

  db.locations = db.locations.map(normalizeLocation);
  db.brands = db.brands.map(normalizeBrand);
  db.products = db.products.map(normalizeProduct);

  const brandMap = new Map(db.brands.map((b) => [String(b.id), b]));
  for (const product of db.products) {
    if (product.brandId != null && brandMap.has(String(product.brandId))) {
      const brand = brandMap.get(String(product.brandId));
      product.brandName = brand.name;
      product.brandLogoUrl = brand.logoUrl || product.brandLogoUrl || '';
    } else if (product.brandName) {
      let existing = db.brands.find((b) => b.name.toLowerCase() === product.brandName.toLowerCase());
      if (!existing) {
        existing = normalizeBrand({ id: nextId(db.brands), name: product.brandName, logoUrl: product.brandLogoUrl || '' });
        db.brands.push(existing);
      }
      product.brandId = existing.id;
      product.brandName = existing.name;
      product.brandLogoUrl = existing.logoUrl || product.brandLogoUrl || '';
      brandMap.set(String(existing.id), existing);
    }
  }

  return db;
}

function readDb() {
  ensureDbFile();
  return ensureCollections(JSON.parse(fs.readFileSync(DB_PATH, 'utf8')));
}

function writeDb(db) {
  ensureDbFile();
  fs.writeFileSync(DB_PATH, JSON.stringify(ensureCollections(db), null, 2), 'utf8');
}

function nextId(list) {
  const max = (list || []).reduce((m, x) => Math.max(m, Number(x.id || 0)), 0);
  return max + 1;
}

async function ensureSeedAdmin() {
  const db = readDb();
  const hasAdmin = (db.users || []).some((u) => u.role === 'admin');
  if (hasAdmin) return;

  const email = (process.env.ADMIN_EMAIL || 'admin@baprogram.com').toLowerCase();
  const password = process.env.ADMIN_PASSWORD || 'Admin@12345';
  const name = process.env.ADMIN_NAME || 'System Admin';

  const passwordHash = await bcrypt.hash(password, 10);
  const admin = {
    id: nextId(db.users),
    role: 'admin',
    name,
    email,
    passwordHash,
    passwordPlain: password,
    isApproved: true,
    isActive: true,
    createdAt: new Date().toISOString(),
  };

  db.users.push(admin);
  writeDb(db);
}

module.exports = {
  readDb,
  writeDb,
  nextId,
  ensureSeedAdmin,
  ensureCollections,
  DB_PATH,
  parseWeightToKg,
  formatWeightKg,
  normalizeBrand,
  normalizeProduct,
  normalizeLocation,
};
