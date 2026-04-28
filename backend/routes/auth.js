const express  = require('express');
const bcrypt   = require('bcryptjs');
const jwt      = require('jsonwebtoken');
const db       = require('../config/mysql');
const router   = express.Router();

// POST /api/auth/login
router.post('/login', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: 'Email and password required' });

  try {
    const [rows] = await db.execute(
      'SELECT * FROM users WHERE email = ? AND status = "active"', [email]
    );
    if (!rows.length) return res.status(401).json({ error: 'Invalid credentials' });

    const user = rows[0];
    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) return res.status(401).json({ error: 'Invalid credentials' });

    // Update last_login
    await db.execute('UPDATE users SET last_login = NOW() WHERE user_id = ?', [user.user_id]);

    const token = jwt.sign(
      { user_id: user.user_id, role: user.role, name: user.name, customer_id: user.customer_id },
      process.env.JWT_SECRET,
      { expiresIn: '8h' }
    );
// Inside the existing POST /api/auth/login route, AFTER the token is created:
const { logAction } = require('../middleware/logger');

// ✨ Add this line right before res.json(...)
await logAction(
  { ip: req.ip, headers: req.headers, user: { user_id: user.user_id, name: user.name, role: user.role } },
  'LOGIN_SUCCESS', 'users', user.user_id, { email: user.email }
);
    res.json({ token, role: user.role, name: user.name });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
  
});

// Seed route — run ONCE then delete this
router.post('/seed-passwords', async (req, res) => {
  const users = [
    { email: 'owner@textileos.in',  pass: 'owner123' },
    { email: 'amit@textileos.in',   pass: 'manager123' },
    { email: 'orders@bluestar.com', pass: 'customer123' },
  ];
  for (const u of users) {
    const hash = await bcrypt.hash(u.pass, 10);
    await db.execute('UPDATE users SET password_hash = ? WHERE email = ?', [hash, u.email]);
  }
  res.json({ done: true });
});

module.exports = router;