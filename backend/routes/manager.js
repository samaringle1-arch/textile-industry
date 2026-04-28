const express  = require('express');
const multer   = require('multer');
const path     = require('path');
const db       = require('../config/mysql');
const { authenticate, requireRole } = require('../middleware/auth');
const router   = express.Router();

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
router.patch('/orders/:id/status', async (req, res) => {
  const { status } = req.body;
  await db.execute('UPDATE orders SET status=? WHERE order_id=?', [status, req.params.id]);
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
router.post('/export/brochure', async (req, res) => {
  const { category, product_ids, title } = req.body;

  // Get products with primary images (no cost_price, no stock quantity numbers)
  const [products] = await db.execute(`
    SELECT p.product_name, p.category, p.colour, p.unit_price, p.unit_type,
           pi.image_url,
           (i.quantity > i.reorder_level) as available
    FROM products p
    LEFT JOIN product_images pi ON p.product_id = pi.product_id AND pi.is_primary = TRUE
    LEFT JOIN inventory i ON p.product_id = i.product_id
    WHERE p.product_id IN (${product_ids.map(()=>'?').join(',')})
  `, product_ids);

  // Build HTML for PDF
  const html = `<!DOCTYPE html><html><head>
    <style>
      body { font-family: 'Helvetica', sans-serif; padding: 40px; color: #1a2340; }
      h1 { font-size: 28px; color: #3a5bd9; border-bottom: 3px solid #3a5bd9; padding-bottom: 10px; }
      .grid { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 20px; margin-top: 20px; }
      .card { border: 1px solid #dde3f0; border-radius: 10px; overflow: hidden; }
      .card img { width: 100%; height: 120px; object-fit: cover; background: #f0f4ff; }
      .card-body { padding: 12px; }
      .name { font-weight: bold; font-size: 14px; }
      .price { color: #3a5bd9; font-size: 13px; margin-top: 4px; }
      .avail { font-size: 11px; color: #22c55e; margin-top: 4px; }
      .footer { margin-top: 40px; font-size: 11px; color: #8a909c; text-align: center; }
    </style></head><body>
    <h1>${title || 'Product Catalogue'}</h1>
    <div class="grid">
      ${products.map(p => `
        <div class="card">
          ${p.image_url ? `<img src="${p.image_url}" alt="${p.product_name}">` : '<div style="height:120px;background:#f0f4ff;display:flex;align-items:center;justify-content:center;font-size:32px">🧵</div>'}
          <div class="card-body">
            <div class="name">${p.product_name}</div>
            <div class="price">₹${p.unit_price} / ${p.unit_type}</div>
            <div style="font-size:11px;color:#6b7a99">${p.colour || ''}</div>
            <div class="avail">${p.available ? '✓ Available' : '⚠ Limited'}</div>
          </div>
        </div>`).join('')}
    </div>
    <div class="footer">TextileOS · Generated ${new Date().toLocaleDateString('en-IN')}</div>
  </body></html>`;

  // Use Puppeteer to render as PDF
  const puppeteer = require('puppeteer');
  const browser   = await puppeteer.launch({ args: ['--no-sandbox'] });
  const page      = await browser.newPage();
  await page.setContent(html, { waitUntil: 'networkidle0' });
  const pdf = await page.pdf({ format: 'A4', printBackground: true });
  await browser.close();

  // Log the export
  await db.execute(
    'INSERT INTO export_logs (exported_by, role, export_type, category) VALUES (?,?,?,?)',
    [req.user.user_id, req.user.role, 'brochure', category || 'all']
  );

  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="brochure.pdf"' });
  res.send(pdf);
});

module.exports = router;