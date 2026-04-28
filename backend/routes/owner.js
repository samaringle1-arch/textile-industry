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

// POST /api/owner/export/analysis — financial analysis PDF (FIXED)
router.post('/export/analysis', async (req, res) => {
  const { date_from, date_to } = req.body;

  const dateWhere = date_from && date_to
    ? `AND o.order_date BETWEEN '${date_from}' AND '${date_to} 23:59:59'`
    : "AND o.order_date >= DATE_SUB(NOW(), INTERVAL 30 DAY)";

  const [rows] = await db.execute(`
    SELECT p.product_name, p.category,
           ROUND(SUM(oi.quantity * oi.unit_price), 2)  AS revenue,
           ROUND(SUM(oi.quantity * p.cost_price),  2)  AS cost,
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

  const tableRows = rows.map((r, i) => `
    <tr style="background:${i % 2 === 0 ? '#fff' : '#f8faff'}">
      <td>${r.product_name}</td>
      <td>${r.category}</td>
      <td style="text-align:right">₹${Number(r.revenue).toLocaleString('en-IN')}</td>
      <td style="text-align:right">₹${Number(r.cost).toLocaleString('en-IN')}</td>
      <td style="text-align:right">${r.margin_pct}%</td>
      <td style="text-align:right">${r.units_sold}</td>
    </tr>`).join('');

  const html = `<!DOCTYPE html>
<html><head><meta charset="UTF-8">
<style>
  body { font-family: Arial, sans-serif; padding: 40px; color: #1a2340; }
  h1 { font-size: 24px; color: #1a2340; border-bottom: 3px solid #3a5bd9; padding-bottom: 10px; }
  .summary { display: flex; gap: 24px; margin: 20px 0; }
  .stat { background: #f0f4ff; border-radius: 8px; padding: 16px 24px; }
  .stat-label { font-size: 11px; color: #6b7a99; margin-bottom: 4px; }
  .stat-value { font-size: 20px; font-weight: bold; color: #1a2340; }
  table { width: 100%; border-collapse: collapse; margin-top: 20px; font-size: 12px; }
  th { background: #1a2340; color: #fff; padding: 10px 8px; text-align: left; }
  td { padding: 8px; border-bottom: 1px solid #e5e7eb; }
  .footer { margin-top: 30px; font-size: 10px; color: #8a909c; text-align: center; }
</style></head><body>
  <h1>Financial Analysis Report</h1>
  <p style="color:#6b7a99;font-size:12px">Period: ${date_from || '(last 30 days)'} → ${date_to || 'today'}</p>
  <div class="summary">
    <div class="stat"><div class="stat-label">Total Revenue</div><div class="stat-value">₹${totalRevenue.toLocaleString('en-IN')}</div></div>
    <div class="stat"><div class="stat-label">Total Cost</div><div class="stat-value">₹${totalCost.toLocaleString('en-IN')}</div></div>
    <div class="stat"><div class="stat-label">Gross Profit</div><div class="stat-value" style="color:#22c55e">₹${totalProfit.toLocaleString('en-IN')}</div></div>
    <div class="stat"><div class="stat-label">Overall Margin</div><div class="stat-value">${totalRevenue > 0 ? ((totalProfit/totalRevenue)*100).toFixed(1) : 0}%</div></div>
  </div>
  <table>
    <thead><tr>
      <th>Product</th><th>Category</th><th style="text-align:right">Revenue</th>
      <th style="text-align:right">Cost</th><th style="text-align:right">Margin</th><th style="text-align:right">Units</th>
    </tr></thead>
    <tbody>${tableRows}</tbody>
  </table>
  <div class="footer">TextileOS · Confidential · Owner Report · Generated ${new Date().toLocaleDateString('en-IN')}</div>
</body></html>`;

  try {
    const htmlPdf = require('html-pdf-node');
    const pdfBuffer = await htmlPdf.generatePdf(
      { content: html },
      { format: 'A4', printBackground: true, margin: { top: '10mm', bottom: '10mm', left: '10mm', right: '10mm' } }
    );

    await db.execute(
      'INSERT INTO export_logs (exported_by, role, export_type, date_from, date_to) VALUES (?,?,?,?,?)',
      [req.user.user_id, req.user.role, 'analysis', date_from || null, date_to || null]
    );

    res.set({
      'Content-Type':        'application/pdf',
      'Content-Disposition': `attachment; filename="TextileOS-Analysis-${Date.now()}.pdf"`,
    });
    res.send(pdfBuffer);
  } catch (err) {
    console.error('[PDF Export] Error:', err.message);
    res.status(500).json({ error: 'PDF generation failed.' });
  }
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