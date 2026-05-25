const NAV_KEYS = ['dashboard', 'users', 'supervisors', 'cities', 'locations', 'products', 'sales', 'journeyPlans', 'attendance', 'settings'];

const DEFAULT_SUB_ADMIN_PERMISSIONS = {
  dashboard: true,
  users: false,
  supervisors: false,
  cities: false,
  locations: false,
  products: false,
  sales: false,
  journeyPlans: false,
  attendance: false,
  settings: false,
};

function normalizePermissions(input = {}) {
  const out = { ...DEFAULT_SUB_ADMIN_PERMISSIONS };
  for (const key of NAV_KEYS) {
    if (Object.prototype.hasOwnProperty.call(input, key)) {
      out[key] = Boolean(input[key]);
    }
  }
  return out;
}

function hasAccess(user, key) {
  if (!user) return false;

  if (user.role === 'admin') return true;

  // allow BA and old employee role for selected modules
  if (user.role === 'ba' || user.role === 'employee') {
    return ['sales', 'attendance'].includes(key);
  }

  // supervisor access if you want limited modules
  if (user.role === 'supervisor') {
    return ['attendance', 'journeyPlans'].includes(key);
  }

  if (user.role === 'sub_admin') {
    return Boolean(normalizePermissions(user.permissions)[key]);
  }

  return false;
}

module.exports = {
  NAV_KEYS,
  DEFAULT_SUB_ADMIN_PERMISSIONS,
  normalizePermissions,
  hasAccess,
};