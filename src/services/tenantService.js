'use strict';

const { query } = require('../config/database');
const { createError } = require('../middleware/errorHandler');

/**
 * Get the current tenant's details.
 * @param {string} tenantId
 */
async function getTenantById(tenantId) {
  const result = await query(
    `SELECT id, name, slug, plan, is_active, metadata, created_at, updated_at
     FROM tenants WHERE id = $1`,
    [tenantId]
  );
  if (result.rowCount === 0) {
    throw createError('Tenant not found', 404, 'NOT_FOUND');
  }
  return result.rows[0];
}

/**
 * Update tenant details (name, metadata).
 * @param {string} tenantId
 * @param {{ name?, metadata? }} updates
 */
async function updateTenant(tenantId, { name, metadata }) {
  const fields = [];
  const values = [];
  let i = 1;

  if (name !== undefined) {
    fields.push(`name = $${i++}`);
    values.push(name);
  }
  if (metadata !== undefined) {
    fields.push(`metadata = metadata || $${i++}::jsonb`);
    values.push(JSON.stringify(metadata));
  }

  if (fields.length === 0) {
    throw createError('No updatable fields provided', 400, 'BAD_REQUEST');
  }

  values.push(tenantId);
  const result = await query(
    `UPDATE tenants SET ${fields.join(', ')}, updated_at = NOW()
     WHERE id = $${i} RETURNING id, name, slug, plan, metadata, updated_at`,
    values
  );

  if (result.rowCount === 0) {
    throw createError('Tenant not found', 404, 'NOT_FOUND');
  }
  return result.rows[0];
}

/**
 * List users belonging to a tenant (uses RLS — client must have tenant context set).
 * @param {import('pg').PoolClient} client  - Tenant-contexted client
 * @param {{ page, limit }} pagination
 */
async function listTenantUsers(client, { page = 1, limit = 20 } = {}) {
  const offset = (page - 1) * limit;
  const result = await client.query(
    `SELECT id, email, role, is_active, last_login_at, created_at
     FROM users
     ORDER BY created_at DESC
     LIMIT $1 OFFSET $2`,
    [limit, offset]
  );

  const count = await client.query('SELECT COUNT(*) FROM users');
  return {
    data:  result.rows,
    total: parseInt(count.rows[0].count, 10),
    page,
    limit,
  };
}

module.exports = { getTenantById, updateTenant, listTenantUsers };
