'use strict';

const logger = require('../config/logger');

/**
 * Centralized error handler middleware (must be registered last).
 * Normalizes all errors into a consistent JSON response shape.
 */
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  // Validation errors (express-validator)
  if (err.type === 'validation') {
    return res.status(400).json({
      status: 'error',
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed',
      errors: err.errors,
    });
  }

  // PostgreSQL errors
  if (err.code && typeof err.code === 'string' && err.code.length === 5) {
    const pgError = mapPostgresError(err);
    return res.status(pgError.status).json({
      status: 'error',
      code:    pgError.code,
      message: pgError.message,
    });
  }

  // Known application errors
  if (err.isOperational) {
    return res.status(err.statusCode || 400).json({
      status: 'error',
      code:    err.code || 'APPLICATION_ERROR',
      message: err.message,
    });
  }

  // Unexpected errors — log fully, respond minimally
  logger.error('Unhandled error', {
    error:   err.message,
    stack:   err.stack,
    method:  req.method,
    path:    req.path,
    userId:  req.user?.userId,
    tenantId: req.user?.tenantId,
  });

  return res.status(500).json({
    status: 'error',
    code: 'INTERNAL_SERVER_ERROR',
    message: process.env.NODE_ENV === 'production'
      ? 'An unexpected error occurred'
      : err.message,
  });
}

function mapPostgresError(err) {
  switch (err.code) {
    case '23505': // unique_violation
      return { status: 409, code: 'CONFLICT', message: 'A record with this value already exists' };
    case '23503': // foreign_key_violation
      return { status: 400, code: 'BAD_REQUEST', message: 'Referenced resource does not exist' };
    case '23514': // check_violation
      return { status: 400, code: 'BAD_REQUEST', message: `Constraint violation: ${err.constraint}` };
    case '42501': // insufficient_privilege (RLS blocked)
      return { status: 403, code: 'FORBIDDEN', message: 'Insufficient privileges to access this resource' };
    default:
      return { status: 500, code: 'DATABASE_ERROR', message: 'A database error occurred' };
  }
}

/**
 * Factory to create operational (expected) errors.
 */
function createError(message, statusCode = 400, code = 'BAD_REQUEST') {
  const err = new Error(message);
  err.isOperational = true;
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

module.exports = { errorHandler, createError };
