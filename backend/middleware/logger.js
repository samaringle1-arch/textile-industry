const db = require('../config/mysql');

/**
 * Log an action to activity_logs table
 */
const logAction = async (req, action, entity, entityId, detail) => {
  try {
    const user_id = req.user?.user_id || null;
    const user_name = req.user?.name || null;
    const user_role = req.user?.role || 'customer';
    const ip = req.headers['x-forwarded-for'] || req.ip || req.connection.remoteAddress;

    await db.execute(
      'INSERT INTO activity_logs (user_id, user_name, user_role, action, entity, entity_id, detail, ip) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [user_id, user_name, user_role, action, entity, entityId, JSON.stringify(detail || {}), ip]
    );
  } catch (err) {
    // Silently fail as per requirements
    // console.error('Logging failed:', err);
  }
};

/**
 * Middleware to log non-GET requests as HTTP_REQUEST
 */
const requestLogger = async (req, res, next) => {
  // Only log if not a GET request to reduce noise
  if (req.method !== 'GET') {
    res.on('finish', async () => {
      await logAction(req, 'HTTP_REQUEST', null, null, {
        method: req.method,
        path: req.path,
        statusCode: res.statusCode
      });
    });
  }
  next();
};

module.exports = { logAction, requestLogger };
