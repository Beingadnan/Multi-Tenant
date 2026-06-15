'use strict';

const jwt = require('jsonwebtoken');
const { isTokenBlacklisted } = require('../config/redis');
const { authFailuresTotal } = require('../config/metrics');
const logger = require('../config/logger');

/**
 * Verify JWT access token and inject decoded user into req.user.
 * Checks the Redis blacklist for revoked tokens.
 *
 * req.user = { userId, tenantId, email, role, jti }
 */
async function authenticate(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      authFailuresTotal.inc({ reason: 'missing_token' });
      return res.status(401).json({
        status: 'error',
        code: 'UNAUTHORIZED',
        message: 'Authorization header missing or malformed',
      });
    }

    const token = authHeader.slice(7);
    let decoded;

    try {
      decoded = jwt.verify(token, process.env.JWT_ACCESS_SECRET);
    } catch (err) {
      const reason = err.name === 'TokenExpiredError' ? 'expired' : 'invalid_token';
      authFailuresTotal.inc({ reason });
      return res.status(401).json({
        status: 'error',
        code: reason === 'expired' ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN',
        message: err.message,
      });
    }

    // Check Redis blacklist (logout / rotation invalidation)
    const blacklisted = await isTokenBlacklisted(decoded.jti);
    if (blacklisted) {
      authFailuresTotal.inc({ reason: 'blacklisted' });
      return res.status(401).json({
        status: 'error',
        code: 'TOKEN_REVOKED',
        message: 'Token has been revoked. Please login again.',
      });
    }

    req.user = {
      userId:   decoded.sub,
      tenantId: decoded.tenantId,
      email:    decoded.email,
      role:     decoded.role,
      jti:      decoded.jti,
    };

    logger.debug('Authenticated request', {
      userId:   req.user.userId,
      tenantId: req.user.tenantId,
      route:    req.path,
    });

    next();
  } catch (err) {
    logger.error('Auth middleware error', { error: err.message });
    next(err);
  }
}

/**
 * Role-based access control factory.
 * Usage: requireRole('admin', 'owner')
 */
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        status: 'error',
        code: 'UNAUTHORIZED',
        message: 'Authentication required',
      });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        status: 'error',
        code: 'FORBIDDEN',
        message: `This action requires one of the following roles: ${roles.join(', ')}`,
      });
    }
    next();
  };
}

module.exports = { authenticate, requireRole };
