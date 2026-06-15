'use strict';

const client = require('prom-client');

// ─── Registry ────────────────────────────────────────────────────
const register = new client.Registry();

// Default Node.js metrics (event loop lag, GC, heap, etc.)
client.collectDefaultMetrics({
  register,
  prefix: 'saas_',
  gcDurationBuckets: [0.001, 0.01, 0.1, 1, 2, 5],
});

// ─── HTTP Metrics ─────────────────────────────────────────────────

/**
 * Total HTTP requests counter.
 * Labels: method, route, status_code
 */
const httpRequestsTotal = new client.Counter({
  name: 'saas_http_requests_total',
  help: 'Total number of HTTP requests',
  labelNames: ['method', 'route', 'status_code'],
  registers: [register],
});

/**
 * HTTP request duration histogram.
 * Tracks P50 / P95 / P99 latency per route.
 * Labels: method, route
 */
const httpRequestDuration = new client.Histogram({
  name: 'saas_http_request_duration_seconds',
  help: 'HTTP request duration in seconds',
  labelNames: ['method', 'route', 'status_code'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [register],
});

/**
 * Active HTTP connections gauge.
 */
const activeConnections = new client.Gauge({
  name: 'saas_active_connections',
  help: 'Number of currently active HTTP connections',
  registers: [register],
});

/**
 * HTTP error rate counter.
 * Labels: method, route, status_code, error_type
 */
const httpErrorsTotal = new client.Counter({
  name: 'saas_http_errors_total',
  help: 'Total number of HTTP errors (4xx and 5xx)',
  labelNames: ['method', 'route', 'status_code', 'error_type'],
  registers: [register],
});

// ─── Auth / Token Metrics ─────────────────────────────────────────

/**
 * Token operation counter.
 * Labels: operation (issue | rotate | blacklist | rejected)
 */
const tokenOperationsTotal = new client.Counter({
  name: 'saas_token_operations_total',
  help: 'Total token operations',
  labelNames: ['operation', 'tenant_id'],
  registers: [register],
});

/**
 * Auth failure counter.
 * Labels: reason (invalid_token | expired | blacklisted | wrong_credentials)
 */
const authFailuresTotal = new client.Counter({
  name: 'saas_auth_failures_total',
  help: 'Total authentication failures',
  labelNames: ['reason'],
  registers: [register],
});

// ─── Database Metrics ─────────────────────────────────────────────

/**
 * Database query duration histogram.
 * Labels: operation, table
 */
const dbQueryDuration = new client.Histogram({
  name: 'saas_db_query_duration_seconds',
  help: 'Database query duration in seconds',
  labelNames: ['operation', 'table'],
  buckets: [0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 2],
  registers: [register],
});

/**
 * DB connection pool size gauge.
 */
const dbPoolSize = new client.Gauge({
  name: 'saas_db_pool_size',
  help: 'PostgreSQL connection pool size',
  labelNames: ['state'],
  registers: [register],
});

// ─── Tenant Metrics ───────────────────────────────────────────────

/**
 * Requests per tenant counter.
 */
const tenantRequestsTotal = new client.Counter({
  name: 'saas_tenant_requests_total',
  help: 'Total requests per tenant',
  labelNames: ['tenant_id', 'plan'],
  registers: [register],
});

// ─── Redis Metrics ────────────────────────────────────────────────

/**
 * Redis operation duration histogram.
 */
const redisOperationDuration = new client.Histogram({
  name: 'saas_redis_operation_duration_seconds',
  help: 'Redis operation duration in seconds',
  labelNames: ['operation'],
  buckets: [0.0001, 0.001, 0.005, 0.01, 0.05, 0.1],
  registers: [register],
});

module.exports = {
  register,
  httpRequestsTotal,
  httpRequestDuration,
  activeConnections,
  httpErrorsTotal,
  tokenOperationsTotal,
  authFailuresTotal,
  dbQueryDuration,
  dbPoolSize,
  tenantRequestsTotal,
  redisOperationDuration,
};
