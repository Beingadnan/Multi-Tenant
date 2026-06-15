'use strict';

const rateLimit = require('express-rate-limit');
const { RedisStore } = require('rate-limit-redis');
const { redis } = require('../config/redis');

/**
 * Create a rate limiter backed by Redis.
 * @param {object} options
 * @param {number} options.windowMs
 * @param {number} options.max
 * @param {string} options.keyPrefix
 */
function createRateLimiter({ windowMs, max, keyPrefix = 'rl' }) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => {
      // Key by tenant if authenticated, otherwise by IP
      const base = req.user?.tenantId || req.ip;
      return `${keyPrefix}:${base}`;
    },
    store: new RedisStore({
      sendCommand: (...args) => redis.call(...args),
      prefix: `saas:${keyPrefix}:`,
    }),
    handler: (req, res) => {
      res.status(429).json({
        status: 'error',
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many requests. Please try again later.',
        retryAfter: Math.ceil(windowMs / 1000),
      });
    },
  });
}

// ─── Prebuilt limiters ────────────────────────────────────────────

/** General API limiter: 100 req / 60s */
const apiLimiter = createRateLimiter({
  windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS || '60000', 10),
  max:      parseInt(process.env.RATE_LIMIT_MAX       || '100',   10),
  keyPrefix: 'api',
});

/** Strict limiter for auth endpoints: 10 req / 15 min */
const authLimiter = createRateLimiter({
  windowMs:  15 * 60 * 1000,
  max:       10,
  keyPrefix: 'auth',
});

module.exports = { apiLimiter, authLimiter, createRateLimiter };
