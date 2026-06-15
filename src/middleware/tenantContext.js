'use strict';

const { pool, setTenantContext } = require('../config/database');
const logger = require('../config/logger');

/**
 * Tenant context middleware.
 *
 * Acquires a dedicated DB client per request, runs `SET LOCAL app.current_tenant_id`
 * to activate PostgreSQL Row-Level Security, and attaches the client to req so
 * downstream controllers can reuse the same connection within the same transaction.
 *
 * IMPORTANT: Must be used AFTER the `authenticate` middleware so req.user is available.
 */
async function tenantContext(req, res, next) {
  if (!req.user?.tenantId) {
    return next();
  }

  const client = await pool.connect();

  try {
    // Begin a transaction so SET LOCAL is scoped to this request
    await client.query('BEGIN');
    await setTenantContext(client, req.user.tenantId);

    // Attach to request for controller use
    req.dbClient = client;
    req.tenantId = req.user.tenantId;

    // Commit / release after response is sent
    res.on('finish', async () => {
      try {
        await client.query('COMMIT');
      } catch (e) {
        logger.error('Failed to commit tenant transaction', { error: e.message });
      } finally {
        client.release();
      }
    });

    res.on('close', async () => {
      try {
        await client.query('ROLLBACK');
      } catch (_) {
        // Ignore rollback errors on closed responses
      } finally {
        try { client.release(); } catch (_) {}
      }
    });

    next();
  } catch (err) {
    client.release();
    logger.error('Failed to set tenant context', { error: err.message, tenantId: req.user.tenantId });
    next(err);
  }
}

module.exports = tenantContext;
