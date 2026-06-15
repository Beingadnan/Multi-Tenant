'use strict';

const { Pool } = require('pg');
const logger = require('./logger');

// ─── Connection Pool ─────────────────────────────────────────────
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 20,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
  statement_timeout: 30_000,
});

pool.on('error', (err) => {
  logger.error('Unexpected PostgreSQL pool error', { error: err.message });
});

pool.on('connect', () => {
  logger.debug('New PostgreSQL client connected');
});

/**
 * Execute a query without tenant context (system-level ops, auth routes).
 * @param {string} text
 * @param {any[]}  params
 */
async function query(text, params) {
  const start = Date.now();
  try {
    const result = await pool.query(text, params);
    const duration = Date.now() - start;
    logger.debug('Query executed', { query: text.slice(0, 80), duration, rows: result.rowCount });
    return result;
  } catch (err) {
    logger.error('Query failed', { query: text.slice(0, 80), error: err.message });
    throw err;
  }
}

/**
 * Set the tenant context on a client so RLS policies activate.
 * Must be called within a transaction (SET LOCAL is transaction-scoped).
 * @param {import('pg').PoolClient} client
 * @param {string} tenantId
 */
async function setTenantContext(client, tenantId) {
  await client.query(
    `SET LOCAL app.current_tenant_id = '${tenantId}'`
  );
}

/**
 * Run a callback inside a transaction with tenant context active.
 * RLS policies on users/resources/etc. are automatically enforced.
 *
 * @param {string}   tenantId
 * @param {Function} callback  - async (client) => { ... }
 */
async function withTenantTransaction(tenantId, callback) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await setTenantContext(client, tenantId);
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Acquire a client and set tenant context (no full transaction wrapper).
 * Caller is responsible for releasing the client.
 * @param {string} tenantId
 * @returns {{ client: import('pg').PoolClient, release: Function }}
 */
async function getTenantClient(tenantId) {
  const client = await pool.connect();
  await client.query('BEGIN');
  await setTenantContext(client, tenantId);
  return client;
}

/**
 * Simple connectivity health check.
 */
async function healthCheck() {
  const result = await pool.query('SELECT 1 AS ok');
  return result.rows[0].ok === 1;
}

module.exports = { pool, query, setTenantContext, withTenantTransaction, getTenantClient, healthCheck };
