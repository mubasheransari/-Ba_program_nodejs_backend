const router = require('express').Router();
const { readDb, writeDb, nextId, parseWeightToKg, formatWeightKg, normalizeBrand, normalizeProduct } = require('../db');
const { requireAuth, requireAccess } = require('../middleware/auth');

function enrichProduct(product, db) {
  const normalized = normalizeProduct(product);
  const brand = (db.brands || []).find((b) => String(b.id) === String(normalized.brandId));
  if (brand) {
    normalized.brandId = brand.id;
    normalized.brandName = brand.name;
    normalized.brandLogoUrl = brand.logoUrl || normalized.brandLogoUrl || '';
  }
  return normalized;
}

router.get('/brands', (_req, res) => {
  const db = readDb();
  return res.json({ isSuccess: true, message: 'OK', result: (db.brands || []).map(normalizeBrand) });
});

router.post('/brands', requireAuth, requireAccess('products'), (req, res) => {
  const { name, logoUrl } = req.body || {};
  if (!name) return res.status(400).json({ isSuccess: false, message: 'Brand name is required' });

  const db = readDb();
  db.brands = db.brands || [];
  const existing = db.brands.find((b) => String(b.name || '').trim().toLowerCase() === String(name).trim().toLowerCase());
  if (existing) return res.status(409).json({ isSuccess: false, message: 'Brand already exists' });

  const brand = normalizeBrand({
    id: nextId(db.brands),
    name: String(name).trim(),
    logoUrl: String(logoUrl || '').trim(),
    createdAt: new Date().toISOString(),
  });

  db.brands.push(brand);
  writeDb(db);
  return res.json({ isSuccess: true, message: 'Brand added', result: brand });
});

router.patch('/brands/:id', requireAuth, requireAccess('products'), (req, res) => {
  const db = readDb();
  const brand = (db.brands || []).find((b) => String(b.id) === String(req.params.id));
  if (!brand) return res.status(404).json({ isSuccess: false, message: 'Brand not found' });

  if (req.body?.name !== undefined) {
    const nextName = String(req.body.name).trim();
    if (!nextName) return res.status(400).json({ isSuccess: false, message: 'Brand name is required' });
    const exists = (db.brands || []).some((b) => String(b.id) !== String(brand.id) && String(b.name || '').trim().toLowerCase() === nextName.toLowerCase());
    if (exists) return res.status(409).json({ isSuccess: false, message: 'Brand already exists' });
    brand.name = nextName;
  }
  if (req.body?.logoUrl !== undefined) brand.logoUrl = String(req.body.logoUrl || '').trim();
  brand.updatedAt = new Date().toISOString();

  db.products = (db.products || []).map((product) => String(product.brandId) === String(brand.id)
    ? { ...product, brandId: brand.id, brandName: brand.name, brandLogoUrl: brand.logoUrl || '' }
    : product);
  db.sales = (db.sales || []).map((sale) => ({
    ...sale,
    items: (sale.items || []).map((item) => String(item.brandId) === String(brand.id)
      ? { ...item, brandId: brand.id, brandName: brand.name, brandLogoUrl: brand.logoUrl || '' }
      : item),
  }));
  db.salesCart = (db.salesCart || []).map((item) => String(item.brandId) === String(brand.id)
    ? { ...item, brandId: brand.id, brandName: brand.name, brandLogoUrl: brand.logoUrl || '' }
    : item);

  writeDb(db);
  return res.json({ isSuccess: true, message: 'Brand updated', result: normalizeBrand(brand) });
});

router.delete('/brands/:id', requireAuth, requireAccess('products'), (req, res) => {
  const db = readDb();
  const brand = (db.brands || []).find((b) => String(b.id) === String(req.params.id));
  if (!brand) return res.status(404).json({ isSuccess: false, message: 'Brand not found' });
  const inUse = (db.products || []).some((p) => String(p.brandId) === String(brand.id));
  if (inUse) return res.status(409).json({ isSuccess: false, message: 'Brand is already used by products' });
  db.brands = (db.brands || []).filter((b) => String(b.id) !== String(req.params.id));
  writeDb(db);
  return res.json({ isSuccess: true, message: 'Brand deleted', result: { id: brand.id } });
});

router.get('/', (_req, res) => {
  const db = readDb();
  return res.json({ isSuccess: true, message: 'OK', result: (db.products || []).map((product) => enrichProduct(product, db)) });
});

router.get('/:id', (req, res) => {
  const db = readDb();
  const product = (db.products || []).find((p) => String(p.id) === String(req.params.id));
  if (!product) return res.status(404).json({ isSuccess: false, message: 'Product not found' });
  return res.json({ isSuccess: true, message: 'OK', result: enrichProduct(product, db) });
});

router.post('/', requireAuth, requireAccess('products'), (req, res) => {
  const { name, description, brandId, quantity, weight, weightUnit } = req.body || {};
  if (!name || !description || !brandId || quantity === undefined || weight === undefined) {
    return res.status(400).json({ isSuccess: false, message: 'Name, description, brand, quantity and weight are required' });
  }

  const db = readDb();
  db.products = db.products || [];
  db.brands = db.brands || [];

  const brand = db.brands.find((b) => String(b.id) === String(brandId));
  if (!brand) return res.status(404).json({ isSuccess: false, message: 'Selected brand not found' });

  const weightKg = parseWeightToKg(weight, weightUnit);
  if (weightKg <= 0) return res.status(400).json({ isSuccess: false, message: 'Weight must be greater than 0' });

  const product = normalizeProduct({
    id: nextId(db.products),
    name: String(name).trim(),
    description: String(description).trim(),
    brandId: brand.id,
    brandName: brand.name,
    brandLogoUrl: brand.logoUrl || '',
    quantity: Number(quantity || 0),
    weightKg,
    weight: formatWeightKg(weightKg),
    weightUnit: 'kg',
    createdAt: new Date().toISOString(),
  });
  db.products.push(product);
  writeDb(db);
  return res.json({ isSuccess: true, message: 'Product added', result: enrichProduct(product, db) });
});

router.patch('/:id', requireAuth, requireAccess('products'), (req, res) => {
  const db = readDb();
  const product = (db.products || []).find((p) => String(p.id) === String(req.params.id));
  if (!product) return res.status(404).json({ isSuccess: false, message: 'Product not found' });

  if (req.body?.name !== undefined) product.name = String(req.body.name).trim();
  if (req.body?.description !== undefined) product.description = String(req.body.description).trim();
  if (req.body?.brandId !== undefined) {
    const brand = (db.brands || []).find((b) => String(b.id) === String(req.body.brandId));
    if (!brand) return res.status(404).json({ isSuccess: false, message: 'Selected brand not found' });
    product.brandId = brand.id;
    product.brandName = brand.name;
    product.brandLogoUrl = brand.logoUrl || '';
  }
  if (req.body?.quantity !== undefined) product.quantity = Number(req.body.quantity || 0);
  if (req.body?.weight !== undefined) {
    const weightKg = parseWeightToKg(req.body.weight, req.body.weightUnit);
    if (weightKg <= 0) return res.status(400).json({ isSuccess: false, message: 'Weight must be greater than 0' });
    product.weightKg = weightKg;
    product.weight = formatWeightKg(weightKg);
    product.weightUnit = 'kg';
  }
  product.updatedAt = new Date().toISOString();

  db.sales = (db.sales || []).map((sale) => ({
    ...sale,
    items: (sale.items || []).map((item) => String(item.productId) === String(req.params.id)
      ? {
        ...item,
        productId: product.id,
        name: product.name,
        brandId: product.brandId,
        brandName: product.brandName,
        brandLogoUrl: product.brandLogoUrl || '',
        weight: product.weight,
      }
      : item),
  }));
  db.salesCart = (db.salesCart || []).map((item) => String(item.productId) === String(req.params.id)
    ? {
      ...item,
      productId: product.id,
      name: product.name,
      brandId: product.brandId,
      brandName: product.brandName,
      brandLogoUrl: product.brandLogoUrl || '',
      weight: product.weight,
    }
    : item);

  writeDb(db);
  return res.json({ isSuccess: true, message: 'Product updated', result: enrichProduct(product, db) });
});

router.delete('/:id', requireAuth, requireAccess('products'), (req, res) => {
  const db = readDb();
  const exists = (db.products || []).some((p) => String(p.id) === String(req.params.id));
  if (!exists) return res.status(404).json({ isSuccess: false, message: 'Product not found' });
  db.products = (db.products || []).filter((p) => String(p.id) !== String(req.params.id));
  db.salesCart = (db.salesCart || []).filter((item) => String(item.productId) !== String(req.params.id));
  writeDb(db);
  return res.json({ isSuccess: true, message: 'Product deleted', result: { id: String(req.params.id) } });
});

module.exports = router;
