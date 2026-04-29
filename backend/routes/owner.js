const express  = require('express');
const db       = require('../config/mysql');
const { authenticate, requireRole } = require('../middleware/auth');
const router   = express.Router();

router.use(authenticate, requireRole('owner'));

// ─────────────────────────────────────────────────────────────
// ANALYTICS ENDPOINT 1 — Monthly Revenue Trend (Line Chart)
// Shows revenue per month for the past 12 months
// ─────────────────────────────────────────────────────────────
router.get('/analytics/revenue-trend', async (req, res) => {
  const [rows] = await db.execute(`
    SELECT
      DATE_FORMAT(o.order_date, '%Y-%m')  AS month,
      SUM(o.total_amount)                  AS revenue,
      COUNT(DISTINCT o.order_id)           AS order_count,
      COUNT(DISTINCT o.customer_id)        AS unique_customers
    FROM orders o
    WHERE o.status != 'cancelled'
      AND o.order_date >= DATE_SUB(NOW(), INTERVAL 12 MONTH)
    GROUP BY DATE_FORMAT(o.order_date, '%Y-%m')
    ORDER BY month ASC
  `);
  res.json(rows);
});

// ─────────────────────────────────────────────────────────────
// ANALYTICS ENDPOINT 2 — Profit Margin by Category (Bar Chart)
// CTE calculates revenue and cost per category, then computes margin %
// ─────────────────────────────────────────────────────────────
router.get('/analytics/margin-by-category', async (req, res) => {
  const [rows] = await db.execute(`
    WITH category_financials AS (
      SELECT
        p.category,
        SUM(oi.quantity * oi.unit_price)  AS total_revenue,
        SUM(oi.quantity * p.cost_price)   AS total_cost,
        SUM(oi.quantity)                  AS units_sold
      FROM order_items oi
      JOIN products p  ON oi.product_id = p.product_id
      JOIN orders   o  ON oi.order_id   = o.order_id
      WHERE o.status != 'cancelled'
      GROUP BY p.category
    )
    SELECT
      category,
      ROUND(total_revenue, 2)                                    AS revenue,
      ROUND(total_cost, 2)                                       AS cost,
      ROUND(total_revenue - total_cost, 2)                       AS gross_profit,
      ROUND((1 - total_cost / total_revenue) * 100, 1)           AS margin_pct,
      ROUND(units_sold, 2)                                       AS units_sold
    FROM category_financials
    ORDER BY margin_pct DESC
  `);
  res.json(rows);
});

// ─────────────────────────────────────────────────────────────
// ANALYTICS ENDPOINT 3 — Top 10 Products by Revenue (Horizontal Bar)
// Uses window function RANK() to rank products by revenue
// ─────────────────────────────────────────────────────────────
router.get('/analytics/top-products', async (req, res) => {
  const [rows] = await db.execute(`
    SELECT
      p.product_name,
      p.category,
      ROUND(SUM(oi.quantity * oi.unit_price), 2)   AS revenue,
      ROUND(SUM(oi.quantity), 2)                    AS units_sold,
      RANK() OVER (ORDER BY SUM(oi.quantity * oi.unit_price) DESC) AS revenue_rank
    FROM order_items oi
    JOIN products p ON oi.product_id = p.product_id
    JOIN orders   o ON oi.order_id   = o.order_id
    WHERE o.status != 'cancelled'
    GROUP BY p.product_id, p.product_name, p.category
    ORDER BY revenue DESC
    LIMIT 10
  `);
  res.json(rows);
});

// ─────────────────────────────────────────────────────────────
// ANALYTICS ENDPOINT 4 — Customer Lifetime Value (Ranked Table)
// CTE + window function to rank customers by total spend
// ─────────────────────────────────────────────────────────────
router.get('/analytics/customer-ltv', async (req, res) => {
  const [rows] = await db.execute(`
    WITH customer_orders AS (
      SELECT
        c.customer_id,
        c.company_name,
        c.customer_type,
        COUNT(DISTINCT o.order_id)     AS order_count,
        SUM(o.total_amount)            AS lifetime_value,
        AVG(o.total_amount)            AS avg_order_value,
        MAX(o.order_date)              AS last_order_date,
        DATEDIFF(NOW(), MIN(o.order_date)) AS customer_age_days
      FROM customers c
      JOIN orders o ON c.customer_id = o.customer_id
      WHERE o.status != 'cancelled'
      GROUP BY c.customer_id, c.company_name, c.customer_type
    )
    SELECT
      company_name,
      customer_type,
      order_count,
      ROUND(lifetime_value, 2)                                          AS lifetime_value,
      ROUND(avg_order_value, 2)                                         AS avg_order_value,
      last_order_date,
      customer_age_days,
      RANK() OVER (ORDER BY lifetime_value DESC)                        AS ltv_rank,
      NTILE(4) OVER (ORDER BY lifetime_value DESC)                      AS quartile
    FROM customer_orders
    ORDER BY lifetime_value DESC
    LIMIT 20
  `);
  res.json(rows);
});

// ─────────────────────────────────────────────────────────────
// ANALYTICS ENDPOINT 5 — Inventory Health (Donut / Status Chart)
// Categorises each product's stock level into health bands
// ─────────────────────────────────────────────────────────────
router.get('/analytics/inventory-health', async (req, res) => {
  const [rows] = await db.execute(`
    SELECT
      p.product_name,
      p.category,
      i.quantity,
      i.reorder_level,
      ROUND((i.quantity / NULLIF(i.reorder_level, 0)) * 100, 1) AS stock_ratio_pct,
      CASE
        WHEN i.quantity = 0                          THEN 'out_of_stock'
        WHEN i.quantity <= i.reorder_level           THEN 'critical'
        WHEN i.quantity <= i.reorder_level * 1.5     THEN 'low'
        WHEN i.quantity <= i.reorder_level * 3       THEN 'healthy'
        ELSE                                              'overstocked'
      END AS health_status
    FROM inventory i
    JOIN products p ON i.product_id = p.product_id
    ORDER BY stock_ratio_pct ASC
  `);

  // Also compute summary counts for the donut chart
  const summary = rows.reduce((acc, r) => {
    acc[r.health_status] = (acc[r.health_status] || 0) + 1;
    return acc;
  }, {});

  res.json({ items: rows, summary });
});

// ─────────────────────────────────────────────────────────────
// ANALYTICS ENDPOINT 6 — Order Funnel & Conversion (Funnel Chart)
// Shows how many orders reach each status stage
// ─────────────────────────────────────────────────────────────
router.get('/analytics/order-funnel', async (req, res) => {
  const [rows] = await db.execute(`
    SELECT
      status,
      COUNT(*) AS count,
      ROUND(SUM(total_amount), 2) AS value,
      ROUND(COUNT(*) * 100.0 / SUM(COUNT(*)) OVER (), 1) AS pct_of_total
    FROM orders
    WHERE order_date >= DATE_SUB(NOW(), INTERVAL 90 DAY)
    GROUP BY status
    ORDER BY FIELD(status,'pending','processing','packed','dispatched','delivered','cancelled')
  `);
  res.json(rows);
});
// GET /api/owner/dashboard — summary stats
router.get('/dashboard', async (req, res) => {
  const [revenue]   = await db.execute(`SELECT SUM(total_amount) as total FROM orders WHERE MONTH(order_date) = MONTH(NOW())`);
  const [orders]    = await db.execute(`SELECT COUNT(*) as count FROM orders WHERE status NOT IN ('delivered','cancelled')`);
  const [lowStock]  = await db.execute(`SELECT COUNT(*) as count FROM inventory i JOIN products p ON i.product_id = p.product_id WHERE i.quantity <= i.reorder_level`);
  const [payroll]   = await db.execute(`SELECT SUM(salary) as total FROM employees WHERE status='active'`);

  res.json({
    revenue:  revenue[0].total,
    activeOrders: orders[0].count,
    lowStock: lowStock[0].count,
    payroll:  payroll[0].total,
  });
});

// POST /api/owner/export/analysis — FIXED with pdfkit
router.post('/export/analysis', async (req, res) => {
  const { date_from, date_to } = req.body;

  const dateWhere = date_from && date_to
    ? `AND o.order_date BETWEEN '${date_from}' AND '${date_to} 23:59:59'`
    : "AND o.order_date >= DATE_SUB(NOW(), INTERVAL 30 DAY)";

  const [rows] = await db.execute(`
    SELECT p.product_name, p.category,
           ROUND(SUM(oi.quantity * oi.unit_price), 2) AS revenue,
           ROUND(SUM(oi.quantity * p.cost_price),  2) AS cost,
           ROUND((1 - p.cost_price / p.unit_price) * 100, 1) AS margin_pct,
           SUM(oi.quantity) AS units_sold
    FROM order_items oi
    JOIN products p ON oi.product_id = p.product_id
    JOIN orders   o ON oi.order_id   = o.order_id
    WHERE o.status != 'cancelled' ${dateWhere}
    GROUP BY p.product_id
    ORDER BY revenue DESC
  `);

  const totalRevenue = rows.reduce((s, r) => s + Number(r.revenue), 0);
  const totalCost    = rows.reduce((s, r) => s + Number(r.cost),    0);
  const totalProfit  = totalRevenue - totalCost;
  const overallMargin = totalRevenue > 0 ? ((totalProfit / totalRevenue) * 100).toFixed(1) : 0;

  const PDFDocument = require('pdfkit');
  const doc = new PDFDocument({ margin: 40, size: 'A4' });

  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': `attachment; filename="TextileOS-Analysis-${Date.now()}.pdf"`,
  });
  doc.pipe(res);

  // Title
  doc.fontSize(20).fillColor('#1a2340').font('Helvetica-Bold')
     .text('Financial Analysis Report', { align: 'left' });
  doc.moveDown(0.3);
  doc.moveTo(40, doc.y).lineTo(555, doc.y).strokeColor('#3a5bd9').lineWidth(2).stroke();
  doc.moveDown(0.5);
  doc.fontSize(10).fillColor('#6b7a99').font('Helvetica')
     .text(`Period: ${date_from || 'last 30 days'} → ${date_to || 'today'}`);
  doc.moveDown(1.2);

  // Summary boxes (4 stats in a row)
  const stats = [
    { label: 'Total Revenue',   value: `\u20B9${totalRevenue.toLocaleString('en-IN')}` },
    { label: 'Total Cost',      value: `\u20B9${totalCost.toLocaleString('en-IN')}` },
    { label: 'Gross Profit',    value: `\u20B9${totalProfit.toLocaleString('en-IN')}` },
    { label: 'Overall Margin',  value: `${overallMargin}%` },
  ];
  const boxW = 118, boxH = 50, boxGap = 10, startX = 40;
  stats.forEach((s, i) => {
    const x = startX + i * (boxW + boxGap);
    doc.rect(x, doc.y, boxW, boxH).fillColor('#f0f4ff').fill();
    doc.fontSize(9).fillColor('#6b7a99').font('Helvetica')
       .text(s.label, x + 8, doc.y - boxH + 8, { width: boxW - 16 });
    doc.fontSize(13).fillColor('#1a2340').font('Helvetica-Bold')
       .text(s.value, x + 8, doc.y - boxH + 24, { width: boxW - 16 });
  });
  doc.moveDown(4.5);

  // Table header
  const cols = { product: 40, category: 200, revenue: 270, cost: 350, margin: 430, units: 490 };
  doc.rect(40, doc.y, 515, 22).fillColor('#1a2340').fill();
  doc.fontSize(9).fillColor('#ffffff').font('Helvetica-Bold');
  doc.text('Product',   cols.product + 4,  doc.y - 16, { width: 155 });
  doc.text('Category',  cols.category + 4, doc.y - 16, { width: 65 });
  doc.text('Revenue',   cols.revenue,       doc.y - 16, { width: 75, align: 'right' });
  doc.text('Cost',      cols.cost,          doc.y - 16, { width: 75, align: 'right' });
  doc.text('Margin',    cols.margin,        doc.y - 16, { width: 55, align: 'right' });
  doc.text('Units',     cols.units,         doc.y - 16, { width: 55, align: 'right' });
  doc.moveDown(0.2);

  // Table rows
  rows.forEach((r, i) => {
    if (doc.y > 730) {
      doc.addPage();
      doc.moveDown(0);
    }
    const rowY = doc.y;
    if (i % 2 === 0) doc.rect(40, rowY, 515, 18).fillColor('#f8faff').fill();
    doc.fontSize(9).fillColor('#1a2340').font('Helvetica');
    doc.text(r.product_name,                   cols.product + 4,  rowY + 4, { width: 155 });
    doc.text(r.category,                        cols.category + 4, rowY + 4, { width: 65 });
    doc.text(`\u20B9${Number(r.revenue).toLocaleString('en-IN')}`, cols.revenue, rowY + 4, { width: 75, align: 'right' });
    doc.text(`\u20B9${Number(r.cost).toLocaleString('en-IN')}`,    cols.cost,    rowY + 4, { width: 75, align: 'right' });
    doc.text(`${r.margin_pct}%`,                cols.margin,       rowY + 4, { width: 55, align: 'right' });
    doc.text(`${r.units_sold}`,                 cols.units,        rowY + 4, { width: 55, align: 'right' });
    doc.moveDown(1.1);
  });

  // Footer
  doc.moveDown(1);
  doc.moveTo(40, doc.y).lineTo(555, doc.y).strokeColor('#e5e7eb').lineWidth(1).stroke();
  doc.moveDown(0.5);
  doc.fontSize(8).fillColor('#8a909c')
     .text(`TextileOS · Confidential · Owner Report · Generated ${new Date().toLocaleDateString('en-IN')}`, { align: 'center' });

  doc.end();

  await db.execute(
    'INSERT INTO export_logs (exported_by, role, export_type, date_from, date_to) VALUES (?,?,?,?,?)',
    [req.user.user_id, req.user.role, 'analysis', date_from || null, date_to || null]
  );
});

// GET /api/owner/financials — P&L per product (cost_price exposed — owner only)
router.get('/financials', async (req, res) => {
  const [rows] = await db.execute(`
    SELECT p.product_name, p.category, p.unit_price, p.cost_price,
           SUM(oi.quantity) as units_sold,
           SUM(oi.quantity * oi.unit_price) as revenue,
           SUM(oi.quantity * p.cost_price) as cost,
           ROUND((1 - p.cost_price/p.unit_price)*100, 1) as margin_pct
    FROM order_items oi
    JOIN products p ON oi.product_id = p.product_id
    JOIN orders o ON oi.order_id = o.order_id
    WHERE o.status != 'cancelled'
    GROUP BY p.product_id
  `);
  res.json(rows);
});

// GET /api/owner/payroll — full salary data (owner only)
router.get('/payroll', async (req, res) => {
  const [rows] = await db.execute('SELECT * FROM employees WHERE status = "active" ORDER BY salary DESC');
  res.json(rows);
});

// GET /api/owner/product-requests — pending requests from managers
router.get('/product-requests', async (req, res) => {
  const [rows] = await db.execute(`
    SELECT pr.*, u.name as manager_name
    FROM product_requests pr
    JOIN users u ON pr.requested_by = u.user_id
    WHERE pr.status = 'pending'
    ORDER BY pr.created_at DESC
  `);
  res.json(rows);
});

// PATCH /api/owner/product-requests/:id — approve or reject
router.patch('/product-requests/:id', async (req, res) => {
  const { status, review_note } = req.body;
  if (!['approved','rejected'].includes(status)) return res.status(400).json({ error: 'Invalid status' });

  await db.execute(
    'UPDATE product_requests SET status=?, reviewed_by=?, review_note=?, reviewed_at=NOW() WHERE request_id=?',
    [status, req.user.user_id, review_note, req.params.id]
  );
  // Inside the existing PATCH /api/owner/product-requests/:id route, AFTER db.execute:
await logAction(req, status === 'approved' ? 'PRODUCT_REQUEST_APPROVED' : 'PRODUCT_REQUEST_REJECTED',
  'product_requests', parseInt(req.params.id), { review_note });
  res.json({ success: true });
});

// GET /api/owner/users — all users
router.get('/users', async (req, res) => {
  const [rows] = await db.execute(
    'SELECT user_id, name, email, role, status, last_login, created_at FROM users ORDER BY created_at DESC'
  );
  res.json(rows);
});

// PATCH /api/owner/users/:id/status — suspend / delete / reactivate
router.patch('/users/:id/status', async (req, res) => {
  const { status } = req.body;
  if (!['active','suspended','deleted'].includes(status)) return res.status(400).json({ error: 'Invalid status' });
  await db.execute('UPDATE users SET status=? WHERE user_id=?', [status, req.params.id]);
  res.json({ success: true });
});

const { logAction } = require('../middleware/logger');

// GET /api/owner/logs — paginated activity log viewer
// Query params: page (default 1), limit (default 50), role, action, from, to
router.get('/logs', async (req, res) => {
  const page    = Math.max(1, parseInt(req.query.page)  || 1);
  const limit   = Math.min(200, parseInt(req.query.limit) || 50);
  const offset  = (page - 1) * limit;

  // Build dynamic WHERE clause from optional filters
  const conditions = [];
  const params     = [];

  if (req.query.role)   { conditions.push('role = ?');             params.push(req.query.role); }
  if (req.query.action) { conditions.push('action LIKE ?');        params.push(`%${req.query.action}%`); }
  if (req.query.from)   { conditions.push('created_at >= ?');      params.push(req.query.from); }
  if (req.query.to)     { conditions.push('created_at <= ?');      params.push(req.query.to + ' 23:59:59'); }
  if (req.query.user_id){ conditions.push('user_id = ?');          params.push(req.query.user_id); }

  const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';

  const [rows]  = await db.execute(
    `SELECT log_id, user_name, role, action, entity, entity_id, detail, ip_address, created_at
     FROM activity_logs ${where}
     ORDER BY created_at DESC
     LIMIT ${limit} OFFSET ${offset}`,
    params
  );

  const [[{ total }]] = await db.execute(
    `SELECT COUNT(*) as total FROM activity_logs ${where}`, params
  );

  res.json({ logs: rows, total, page, limit });
});

// GET /api/owner/logs/summary — action counts for the past 30 days
router.get('/logs/summary', async (req, res) => {
  const [rows] = await db.execute(`
    SELECT action, role, COUNT(*) as count
    FROM activity_logs
    WHERE created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
    GROUP BY action, role
    ORDER BY count DESC
    LIMIT 30
  `);
  res.json(rows);
});
module.exports = router;