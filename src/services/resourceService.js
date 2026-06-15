'use strict';

const { createError } = require('../middleware/errorHandler');
const { dbQueryDuration } = require('../config/metrics');

/**
 * List all resources for the current tenant.
 * RLS ensures only tenant's own rows are returned.
 *
 * @param {import('pg').PoolClient} client
 * @param {{ page, limit, search, tags }} options
 */
async function listResources(client, { page = 1, limit = 20, search, tags } = {}) {
  const end = dbQueryDuration.startTimer({ operation: 'SELECT', table: 'resources' });
  const offset = (page - 1) * limit;
  const conditions = [];
  const values = [];
  let i = 1;

  if (search) {
    conditions.push(`(name ILIKE $${i} OR description ILIKE $${i})`);
    values.push(`%${search}%`);
    i++;
  }
  if (tags && tags.length > 0) {
    conditions.push(`tags && $${i}::text[]`);
    values.push(tags);
    i++;
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  const [rows, count] = await Promise.all([
    client.query(
      `SELECT id, name, description, data, tags, is_active, created_at, updated_at,
              created_by
       FROM   resources
       ${where}
       ORDER  BY created_at DESC
       LIMIT  $${i} OFFSET $${i + 1}`,
      [...values, limit, offset]
    ),
    client.query(`SELECT COUNT(*) FROM resources ${where}`, values),
  ]);

  end();
  return {
    data:  rows.rows,
    total: parseInt(count.rows[0].count, 10),
    page,
    limit,
  };
}

/**
 * Get a single resource by ID.
 * RLS guarantees cross-tenant access returns 404.
 *
 * @param {import('pg').PoolClient} client
 * @param {string} id
 */
async function getResource(client, id) {
  const end = dbQueryDuration.startTimer({ operation: 'SELECT', table: 'resources' });
  const result = await client.query(
    `SELECT id, name, description, data, tags, is_active, created_by, created_at, updated_at
     FROM   resources WHERE id = $1`,
    [id]
  );
  end();

  if (result.rowCount === 0) {
    throw createError('Resource not found', 404, 'NOT_FOUND');
  }
  return result.rows[0];
}

/**
 * Create a new resource.
 *
 * @param {import('pg').PoolClient} client
 * @param {{ tenantId, userId, name, description, data, tags }} payload
 */
async function createResource(client, { tenantId, userId, name, description, data, tags }) {
  const end = dbQueryDuration.startTimer({ operation: 'INSERT', table: 'resources' });
  const result = await client.query(
    `INSERT INTO resources (tenant_id, created_by, name, description, data, tags)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, name, description, data, tags, is_active, created_at, updated_at`,
    [tenantId, userId, name, description || null, JSON.stringify(data || {}), tags || []]
  );
  end();
  return result.rows[0];
}

/**
 * Update a resource (partial update).
 *
 * @param {import('pg').PoolClient} client
 * @param {string} id
 * @param {{ name?, description?, data?, tags? }} updates
 */
async function updateResource(client, id, updates) {
  // First check it exists (RLS enforced)
  await getResource(client, id);

  const fields = [];
  const values = [];
  let i = 1;

  if (updates.name !== undefined) {
    fields.push(`name = $${i++}`);
    values.push(updates.name);
  }
  if (updates.description !== undefined) {
    fields.push(`description = $${i++}`);
    values.push(updates.description);
  }
  if (updates.data !== undefined) {
    // Deep merge JSONB
    fields.push(`data = data || $${i++}::jsonb`);
    values.push(JSON.stringify(updates.data));
  }
  if (updates.tags !== undefined) {
    fields.push(`tags = $${i++}::text[]`);
    values.push(updates.tags);
  }

  if (fields.length === 0) {
    throw createError('No updatable fields provided', 400, 'BAD_REQUEST');
  }

  values.push(id);
  const end = dbQueryDuration.startTimer({ operation: 'UPDATE', table: 'resources' });
  const result = await client.query(
    `UPDATE resources SET ${fields.join(', ')}, updated_at = NOW()
     WHERE id = $${i}
     RETURNING id, name, description, data, tags, is_active, created_at, updated_at`,
    values
  );
  end();

  return result.rows[0];
}

/**
 * Soft-delete a resource.
 *
 * @param {import('pg').PoolClient} client
 * @param {string} id
 */
async function deleteResource(client, id) {
  await getResource(client, id);

  const end = dbQueryDuration.startTimer({ operation: 'DELETE', table: 'resources' });
  await client.query(
    `UPDATE resources SET is_active = FALSE, updated_at = NOW() WHERE id = $1`,
    [id]
  );
  end();
}

module.exports = { listResources, getResource, createResource, updateResource, deleteResource };
