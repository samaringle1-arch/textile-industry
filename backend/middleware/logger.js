const db = require('../config/mysql');

/**
 * Call this helper inside any route to write a log entry.
 * It is non-blocking — errors are swallowed so a log failure
 * never breaks an actual API response.
 *
 * Usage:
 *   await logAction(req, 'ORDER_STATUS_CHANGED', 'orders', orderId, { from: old, to: new });
 */
async function logAction(req, action, entity = null, entityId = null, detail = null) {
  try {
    const user = req.user || {};
    await db.execute(
      `INSERT INTO activity_logs
         (user_id, user_name, role, action, entity, entity_id, detail, ip_address)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        user.user_id   || null,
        user.name      || 'anonymous',
        user.role      || null,
        action,
        entity,
        entityId,
        detail ? JSON.stringify(detail) : null,
        req.ip || req.headers['x-forwarded-for'] || null,
      ]
    );
  } catch (err) {
    // Never let a log failure crash the request
    console.error('[Logger] Failed to write log:', err.message);
  }
}

module.exports = { logAction };