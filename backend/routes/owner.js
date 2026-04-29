const express  = require('express');
const db       = require('../config/mysql');
const { authenticate, requireRole } = require('../middleware/auth');
const { logAction } = require('../middleware/logger');
const { askRAG } = require('../services/rag');
const htmlPdfNode = require('html-pdf-node');
const router   = express.Router();

router.use(authenticate, requireRole('owner'));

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

// POST /api/owner/employees — add new employee
router.post('/employees', async (req, res) => {
  const { name, department, role, salary } = req.body;
  if (!name || !role || !salary) return res.status(400).json({ error: 'Name, role, and salary are required' });
  try {
    const [result] = await db.execute(
      'INSERT INTO employees (name, department, role, salary, status) VALUES (?, ?, ?, ?, "active")',
      [name, department || 'General', role, salary]
    );
    await logAction(req, 'EMPLOYEE_ADDED', 'employees', result.insertId, { name, salary });
    res.status(201).json({ success: true, employee_id: result.insertId });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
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

// A3: GET /api/owner/logs
router.get('/logs', async (req, res) => {
  const { role, action, user_id, from, to } = req.query;
  let sql = 'SELECT * FROM activity_logs WHERE 1=1';
  let params = [];

  if (role)    { sql += ' AND user_role = ?'; params.push(role); }
  if (action)  { sql += ' AND action = ?';    params.push(action); }
  if (user_id) { sql += ' AND user_id = ?';   params.push(user_id); }
  if (from)    { sql += ' AND created_at >= ?'; params.push(from); }
  if (to)      { sql += ' AND created_at <= ?'; params.push(to); }

  sql += ' ORDER BY created_at DESC LIMIT 200';
  const [rows] = await db.execute(sql, params);
  res.json(rows);
});

// A3: GET /api/owner/logs/summary
router.get('/logs/summary', async (req, res) => {
  const [rows] = await db.execute(`
    SELECT action, COUNT(*) as count 
    FROM activity_logs 
    WHERE created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
    GROUP BY action
  `);
  res.json(rows);
});

// B1: GET /api/owner/analytics
router.get('/analytics', async (req, res) => {
  try {
    const queries = {
      revenue_trend: `
        SELECT DATE_FORMAT(o.created_at,'%Y-%m') AS month, SUM(oi.quantity * oi.unit_price) AS revenue
        FROM orders o JOIN order_items oi ON o.order_id=oi.order_id
        WHERE o.status != 'cancelled' AND o.created_at >= DATE_SUB(NOW(), INTERVAL 12 MONTH)
        GROUP BY month ORDER BY month`,
      top_products: `
        SELECT p.product_name, SUM(oi.quantity) AS total_qty, SUM(oi.quantity*oi.unit_price) AS revenue
        FROM order_items oi JOIN products p ON oi.product_id=p.product_id
        GROUP BY p.product_id, p.product_name ORDER BY total_qty DESC LIMIT 10`,
      order_status_dist: `
        SELECT status, COUNT(*) AS count FROM orders GROUP BY status`,
      customer_segments: `
        WITH customer_rev AS (
          SELECT o.customer_id, SUM(oi.quantity*oi.unit_price) AS total_rev,
          COUNT(DISTINCT o.order_id) AS order_count
          FROM orders o JOIN order_items oi ON o.order_id=oi.order_id
          WHERE o.status != 'cancelled' GROUP BY o.customer_id
        )
        SELECT u.name, cr.total_rev, cr.order_count,
          NTILE(4) OVER (ORDER BY cr.total_rev) AS segment
        FROM customer_rev cr JOIN users u ON cr.customer_id=u.user_id
        ORDER BY cr.total_rev DESC LIMIT 20`,
      inventory_alerts: `
        SELECT p.product_name, p.category, i.quantity, i.reorder_level,
          (i.reorder_level - i.quantity) AS shortage
        FROM inventory i JOIN products p ON i.product_id=p.product_id
        WHERE i.quantity <= i.reorder_level ORDER BY shortage DESC LIMIT 30`,
      category_performance: `
        SELECT p.category, COUNT(DISTINCT o.order_id) AS orders,
          SUM(oi.quantity*oi.unit_price) AS revenue,
          AVG(oi.quantity*oi.unit_price) AS avg_item_value
        FROM order_items oi JOIN products p ON oi.product_id=p.product_id
        JOIN orders o ON oi.order_id=o.order_id
        WHERE o.status != 'cancelled'
        GROUP BY p.category ORDER BY revenue DESC LIMIT 30`
    };

    const results = {};
    const keys = Object.keys(queries);
    const promises = keys.map(k => db.execute(queries[k]));
    const resolved = await Promise.all(promises);
    
    keys.forEach((k, i) => {
      results[k] = resolved[i][0];
    });

    res.json(results);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// C2: POST /api/owner/rag
router.post('/rag', async (req, res) => {
  const { question, history } = req.body;
  try {
    const { answer } = await askRAG(question, history);
    await logAction(req, 'RAG_QUERY', 'ai', null, { question });
    res.json({ answer });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// D3: GET /api/owner/export/analysis
router.get('/export/analysis', async (req, res) => {
  try {
    // Run analytics queries to get data for PDF
    const [revenueTrend] = await db.execute(`SELECT DATE_FORMAT(created_at,'%Y-%m') as month, SUM(total_amount) as revenue FROM orders WHERE status!='cancelled' GROUP BY month LIMIT 12`);
    const [topProducts]  = await db.execute(`SELECT p.product_name, SUM(oi.quantity) as qty FROM order_items oi JOIN products p ON oi.product_id=p.product_id GROUP BY p.product_id ORDER BY qty DESC LIMIT 5`);
    
    const html = `
      <html>
      <head><style>
        body { font-family: sans-serif; color: #333; }
        h1 { color: #c9a84c; border-bottom: 2px solid #c9a84c; }
        table { width: 100%; border-collapse: collapse; margin-top: 20px; }
        th, td { border: 1px solid #ddd; padding: 12px; text-align: left; }
        th { background: #f9f9f9; }
      </style></head>
      <body>
        <h1>TextileOS Business Analysis Report</h1>
        <p>Generated on: ${new Date().toLocaleString()}</p>
        
        <h2>Monthly Revenue</h2>
        <table><tr><th>Month</th><th>Revenue (₹)</th></tr>
        ${revenueTrend.map(r => `<tr><td>${r.month}</td><td>${r.revenue.toLocaleString()}</td></tr>`).join('')}
        </table>

        <h2>Top 5 Products</h2>
        <table><tr><th>Product Name</th><th>Qty Sold</th></tr>
        ${topProducts.map(p => `<tr><td>${p.product_name}</td><td>${p.qty}</td></tr>`).join('')}
        </table>
      </body>
      </html>
    `;

    const file = { content: html };
    const options = { format: 'A4' };
    const pdfBuffer = await htmlPdfNode.generatePdf(file, options);

    await logAction(req, 'ANALYSIS_EXPORTED', 'analytics', null, {});

    res.set({ 
      'Content-Type': 'application/pdf', 
      'Content-Disposition': `attachment; filename=TextileOS-Analysis-${Date.now()}.pdf` 
    });
    res.send(pdfBuffer);
  } catch (err) {
    res.status(500).json({ error: 'PDF generation failed. Check html-pdf-node is installed.' });
  }
});

module.exports = router;