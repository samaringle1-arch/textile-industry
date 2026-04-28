const express  = require('express');
const db       = require('../config/mysql');
const { authenticate, requireRole } = require('../middleware/auth');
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

module.exports = router;