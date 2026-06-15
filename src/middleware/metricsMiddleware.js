'use strict';

const {
  httpRequestsTotal,
  httpRequestDuration,
  activeConnections,
  httpErrorsTotal,
  tenantRequestsTotal,
} = require('../config/metrics');

/**
 * Prometheus instrumentation middleware.
 * Records request count, latency histogram, and active connection gauge.
 * Normalizes dynamic route segments (e.g. /resources/abc-123 → /resources/:id).
 */
function metricsMiddleware(req, res, next) {
  activeConnections.inc();
  const start = process.hrtime.bigint();

  res.on('finish', () => {
    activeConnections.dec();

    const durationSeconds = Number(process.hrtime.bigint() - start) / 1e9;
    const route = normalizeRoute(req.route?.path || req.path);
    const labels = {
      method:      req.method,
      route,
      status_code: res.statusCode,
    };

    httpRequestsTotal.inc(labels);
    httpRequestDuration.observe(labels, durationSeconds);

    // Track 4xx / 5xx separately for error-rate panels
    if (res.statusCode >= 400) {
      httpErrorsTotal.inc({
        method:      req.method,
        route,
        status_code: res.statusCode,
        error_type:  res.statusCode >= 500 ? 'server_error' : 'client_error',
      });
    }

    // Per-tenant tracking if tenant context is available
    if (req.user?.tenantId) {
      tenantRequestsTotal.inc({
        tenant_id: req.user.tenantId,
        plan:      req.user.plan || 'unknown',
      });
    }
  });

  next();
}

/**
 * Normalize parameterized path segments to stable route labels.
 * Prevents Prometheus cardinality explosion from unique UUIDs.
 */
function normalizeRoute(path) {
  return path
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')
    .replace(/\/\d+/g, '/:id')
    .replace(/\?.*$/, '');
}

module.exports = metricsMiddleware;
