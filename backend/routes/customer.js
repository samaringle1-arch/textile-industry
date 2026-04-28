const express  = require('express');
const db       = require('../config/mysql');
const { authenticate, requireRole } = require('../middleware/auth');
const router   = express.Router();

router.use(authenticate, requireRole('customer'));

// KEY RULE: every query appends WHERE customer_id = req.user.customer_id
// This ensures a customer can NEVER see another customer's data

// GET /api/customer/orders — only THIS customer's orders
router.get('/orders', async (req, res) => {
  const [rows] = await db.execute(`
    SELECT o.order_id, o.order_date, o.status, o.total_amount, o.expected_date,
           p.product_name, p.category, oi.quantity, oi.unit_price
    FROM orders o
    JOIN order_items oi ON o.order_id = oi.order_id
    JOIN products p ON oi.product_id = p.product_id
    WHERE o.customer_id = ?
    ORDER BY o.order_date DESC
  `, [req.user.customer_id]);
  res.json(rows);
});

// POST /api/customer/orders — place a new order
router.post('/orders', async (req, res) => {
  const { product_id, quantity, expected_date, delivery_address, notes } = req.body;

  const [product] = await db.execute('SELECT * FROM products WHERE product_id = ? AND is_active = TRUE', [product_id]);
  if (!product.length) return res.status(404).json({ error: 'Product not found' });

  const total = product[0].unit_price * quantity;

  const conn = await require('../config/mysql').getConnection();
  try {
    await conn.beginTransaction();
    const [order] = await conn.execute(
      'INSERT INTO orders (customer_id, expected_date, status, total_amount) VALUES (?,?,?,?)',
      [req.user.customer_id, expected_date, 'pending', total]
    );
    await conn.execute(
      'INSERT INTO order_items (order_id, product_id, quantity, unit_price) VALUES (?,?,?,?)',
      [order.insertId, product_id, quantity, product[0].unit_price]
    );
    await conn.commit();
    res.json({ order_id: order.insertId, total });
  } catch (err) {
    await conn.rollback();
    res.status(500).json({ error: 'Order failed' });
  } finally {
    conn.release();
  }
});

// GET /api/customer/catalogue — products (NO stock quantity, NO cost_price)
router.get('/catalogue', async (req, res) => {
  const [rows] = await db.execute(`
    SELECT p.product_id, p.product_name, p.category, p.colour, p.unit_price, p.unit_type,
           pi.image_url,
           (i.quantity > i.reorder_level) as available
    FROM products p
    LEFT JOIN product_images pi ON p.product_id = pi.product_id AND pi.is_primary = TRUE
    LEFT JOIN inventory i ON p.product_id = i.product_id
    WHERE p.is_active = TRUE
    ORDER BY p.category, p.product_name
  `);
  // NOTE: actual stock numbers (i.quantity) are intentionally excluded
  res.json(rows);
});

// GET /api/customer/invoices — only THIS customer's invoices
router.get('/invoices', async (req, res) => {
  const [rows] = await db.execute(`
    SELECT o.order_id, o.order_date, o.total_amount, o.status,
           p.product_name, oi.quantity, oi.unit_price
    FROM orders o
    JOIN order_items oi ON o.order_id = oi.order_id
    JOIN products p ON oi.product_id = p.product_id
    WHERE o.customer_id = ? AND o.status = 'delivered'
    ORDER BY o.order_date DESC
  `, [req.user.customer_id]);
  res.json(rows);
});

module.exports = router;