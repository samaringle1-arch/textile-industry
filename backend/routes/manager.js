const express  = require('express');
const multer   = require('multer');
const path     = require('path');
const db       = require('../config/mysql');
const { authenticate, requireRole } = require('../middleware/auth');
const router   = express.Router();
const { logAction } = require('../middleware/logger');

router.use(authenticate, requireRole('owner','manager'));

// Multer config — save to uploads/products/
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, path.join(__dirname,'../uploads/products/')),
  filename:    (req, file, cb) => cb(null, Date.now() + '-' + file.originalname.replace(/\s/g,'_'))
});
const upload = multer({ storage, limits: { fileSize: 5*1024*1024 } }); // 5MB max

// GET /api/manager/orders
router.get('/orders', async (req, res) => {
  const [rows] = await db.execute(`
    SELECT o.*, c.company_name as customer_name
    FROM orders o JOIN customers c ON o.customer_id = c.customer_id
    ORDER BY o.order_date DESC LIMIT 100
  `);
  res.json(rows);
});

// PATCH /api/manager/orders/:id/status
// PATCH /api/manager/orders/:id/status  ← EXISTING ROUTE — add logAction call
router.patch('/orders/:id/status', async (req, res) => {
  const { status } = req.body;

  // Fetch old status first (for log detail)
  const [[old]] = await db.execute('SELECT status FROM orders WHERE order_id = ?', [req.params.id]);

  await db.execute('UPDATE orders SET status=? WHERE order_id=?', [status, req.params.id]);

  // ✨ NEW — write log
  await logAction(req, 'ORDER_STATUS_CHANGED', 'orders', parseInt(req.params.id), {
    from: old?.status, to: status
  });

  res.json({ success: true });
});

// GET /api/manager/inventory — NO cost_price exposed
router.get('/inventory', async (req, res) => {
  const [rows] = await db.execute(`
    SELECT p.product_id, p.product_name, p.category, p.colour, p.unit_price, p.unit_type,
           i.quantity, i.reorder_level,
           (i.quantity <= i.reorder_level) as is_low_stock
    FROM inventory i JOIN products p ON i.product_id = p.product_id
    ORDER BY is_low_stock DESC, p.category
  `);
  res.json(rows);
  // NOTE: cost_price is intentionally excluded from this query
});

// GET /api/manager/suppliers
router.get('/suppliers', async (req, res) => {
  const [rows] = await db.execute('SELECT * FROM suppliers WHERE status="active"');
  res.json(rows);
});

// POST /api/manager/product-requests — submit request to owner
router.post('/product-requests', async (req, res) => {
  const { product_name, category, price_min, price_max, unit_type, demand_reason } = req.body;
  const [result] = await db.execute(
    'INSERT INTO product_requests (requested_by, product_name, category, price_min, price_max, unit_type, demand_reason) VALUES (?,?,?,?,?,?,?)',
    [req.user.user_id, product_name, category, price_min, price_max, unit_type, demand_reason]
  );

  // Create notification for owner
  await db.execute(
    'INSERT INTO notifications (for_user_id, type, message) SELECT user_id, "product_request", ? FROM users WHERE role="owner"',
    [`New product request: ${product_name} from ${req.user.name}`]
  );

  res.json({ request_id: result.insertId });
});

// POST /api/manager/products/:id/image — upload product image
router.post('/products/:id/image', upload.single('image'), async (req, res) => {
  const imageUrl = `/uploads/products/${req.file.filename}`;
  const { alt_text, is_primary } = req.body;

  if (is_primary === 'true') {
    await db.execute('UPDATE product_images SET is_primary=FALSE WHERE product_id=?', [req.params.id]);
  }

  await db.execute(
    'INSERT INTO product_images (product_id, image_url, alt_text, is_primary, uploaded_by) VALUES (?,?,?,?,?)',
    [req.params.id, imageUrl, alt_text, is_primary === 'true', req.user.user_id]
  );

  res.json({ image_url: imageUrl });
});

// POST /api/manager/export/brochure — generate brochure PDF
// POST /api/manager/export/brochure — FIXED PDF EXPORT
router.post('/export/brochure', async (req, res) => {
  const { category, product_ids, title } = req.body;

  // Validate product_ids
  if (!product_ids || !Array.isArray(product_ids) || product_ids.length === 0) {
    return res.status(400).json({ error: 'No products selected for brochure.' });
  }

  // Build placeholder string safely
  const placeholders = product_ids.map(() => '?').join(',');

  const [products] = await db.execute(`
    SELECT p.product_name, p.category, p.colour, p.unit_price, p.unit_type,
           pi.image_url,
           (i.quantity > i.reorder_level) AS available
    FROM products p
    LEFT JOIN product_images pi ON p.product_id = pi.product_id AND pi.is_primary = TRUE
    LEFT JOIN inventory i       ON p.product_id = i.product_id
    WHERE p.product_id IN (${placeholders})
      AND p.is_active = TRUE
  `, product_ids);

  if (!products.length) {
    return res.status(404).json({ error: 'No active products found for selected IDs.' });
  }

  // Build self-contained HTML (all styles inline — no external requests)
  const productCards = products.map(p => `
    <div class="card">
      ${p.image_url
        ? `<img src="http://localhost:${process.env.PORT || 3000}${p.image_url}" alt="${p.product_name}" onerror="this.style.display='none'">`
        : '<div class="no-img">🧵</div>'
      }
      <div class="card-body">
        <div class="name">${p.product_name}</div>
        <div class="price">₹${Number(p.unit_price).toLocaleString('en-IN')} / ${p.unit_type}</div>
        ${p.colour ? `<div class="colour">${p.colour}</div>` : ''}
        <div class="avail ${p.available ? 'yes' : 'no'}">${p.available ? '✓ Available' : '⚠ Limited Stock'}</div>
      </div>
    </div>`).join('');

  const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: Arial, sans-serif; padding: 40px; color: #1a2340; background: #fff; }
  h1 { font-size: 26px; color: #3a5bd9; border-bottom: 3px solid #3a5bd9; padding-bottom: 10px; margin-bottom: 24px; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; }
  .card { border: 1px solid #dde3f0; border-radius: 10px; overflow: hidden; }
  .card img { width: 100%; height: 120px; object-fit: cover; }
  .no-img { width: 100%; height: 120px; background: #f0f4ff; display: flex; align-items: center; justify-content: center; font-size: 36px; }
  .card-body { padding: 12px; }
  .name { font-weight: bold; font-size: 13px; margin-bottom: 4px; }
  .price { color: #3a5bd9; font-size: 12px; }
  .colour { font-size: 11px; color: #6b7a99; margin-top: 2px; }
  .avail { font-size: 11px; margin-top: 6px; font-weight: 600; }
  .avail.yes { color: #22c55e; }
  .avail.no  { color: #f97316; }
  .footer { margin-top: 40px; text-align: center; font-size: 11px; color: #8a909c; border-top: 1px solid #e5e7eb; padding-top: 16px; }
  .meta { font-size: 11px; color: #8a909c; margin-bottom: 20px; }
</style>
</head>
<body>
  <h1>${title || 'Product Catalogue'}${category ? ` — ${category.charAt(0).toUpperCase() + category.slice(1)}` : ''}</h1>
  <div class="meta">Generated on ${new Date().toLocaleDateString('en-IN', { day:'2-digit', month:'long', year:'numeric' })} · ${products.length} product(s)</div>
  <div class="grid">${productCards}</div>
  <div class="footer">TextileOS · Quality Guaranteed · Confidential — For client use only</div>
</body>
</html>`;

  // POST /api/manager/export/brochure — FIXED with pdfkit (no Chrome needed)
router.post('/export/brochure', async (req, res) => {
  const { category, product_ids, title } = req.body;

  if (!product_ids || !Array.isArray(product_ids) || product_ids.length === 0) {
    return res.status(400).json({ error: 'No products selected for brochure.' });
  }

  const placeholders = product_ids.map(() => '?').join(',');
  const [products] = await db.execute(`
    SELECT p.product_name, p.category, p.colour, p.unit_price, p.unit_type,
           (i.quantity > i.reorder_level) AS available
    FROM products p
    LEFT JOIN inventory i ON p.product_id = i.product_id
    WHERE p.product_id IN (${placeholders}) AND p.is_active = TRUE
  `, product_ids);

  if (!products.length) {
    return res.status(404).json({ error: 'No active products found.' });
  }

  const PDFDocument = require('pdfkit');
  const doc = new PDFDocument({ margin: 40, size: 'A4' });

  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': `attachment; filename="TextileOS-Brochure-${Date.now()}.pdf"`,
  });
  doc.pipe(res);

  // Header
  doc.fontSize(22).fillColor('#3a5bd9')
     .text(title || 'Product Catalogue', { align: 'left' });
  doc.moveDown(0.3);
  doc.moveTo(40, doc.y).lineTo(555, doc.y).strokeColor('#3a5bd9').lineWidth(2).stroke();
  doc.moveDown(0.5);
  doc.fontSize(10).fillColor('#6b7a99')
     .text(`Generated: ${new Date().toLocaleDateString('en-IN', { day:'2-digit', month:'long', year:'numeric' })} · ${products.length} products`, { align: 'left' });
  doc.moveDown(1);

  // Product rows
  products.forEach((p, i) => {
    if (doc.y > 720) doc.addPage(); // new page if near bottom

    const yStart = doc.y;
    const isEven = i % 2 === 0;

    // Alternating row background
    doc.rect(40, yStart - 4, 515, 42).fillColor(isEven ? '#f8faff' : '#ffffff').fill();

    // Product name
    doc.fontSize(12).fillColor('#1a2340').font('Helvetica-Bold')
       .text(p.product_name, 48, yStart, { width: 220 });

    // Category + colour
    doc.fontSize(10).fillColor('#6b7a99').font('Helvetica')
       .text(`${p.category}${p.colour ? ' · ' + p.colour : ''}`, 48, yStart + 16, { width: 220 });

    // Price
    doc.fontSize(12).fillColor('#3a5bd9').font('Helvetica-Bold')
       .text(`\u20B9${Number(p.unit_price).toLocaleString('en-IN')} / ${p.unit_type}`, 300, yStart, { width: 150 });

    // Availability
    const availColor = p.available ? '#22c55e' : '#f97316';
    const availText  = p.available ? 'Available' : 'Limited Stock';
    doc.fontSize(10).fillColor(availColor).font('Helvetica')
       .text(availText, 460, yStart + 6, { width: 100 });

    doc.moveDown(2.2);
  });

  // Footer
  doc.moveDown(1);
  doc.moveTo(40, doc.y).lineTo(555, doc.y).strokeColor('#e5e7eb').lineWidth(1).stroke();
  doc.moveDown(0.5);
  doc.fontSize(9).fillColor('#8a909c')
     .text('TextileOS · Quality Guaranteed · Confidential — For client use only', { align: 'center' });

  doc.end();

  // Log it
  await db.execute(
    'INSERT INTO export_logs (exported_by, role, export_type, category) VALUES (?,?,?,?)',
    [req.user.user_id, req.user.role, 'brochure', category || 'all']
  );

  const { logAction } = require('../middleware/logger');
  await logAction(req, 'BROCHURE_EXPORTED', 'products', null, {
    product_count: products.length, category: category || 'all'
  });
});
});

module.exports = router;