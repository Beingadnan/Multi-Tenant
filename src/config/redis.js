'use strict';

const Redis = require('ioredis');
const logger = require('./logger');

const redisConfig = {
  host: process.env.REDIS_HOST || 'redis',
  port: parseInt(process.env.REDIS_PORT || '6379', 10),
  password: process.env.REDIS_PASSWORD || undefined,
  retryStrategy(times) {
    const delay = Math.min(times * 100, 3000);
    logger.warn(`Redis retry attempt ${times}, waiting ${delay}ms`);
    return delay;
  },
  maxRetriesPerRequest: 3,
  enableReadyCheck: true,
  lazyConnect: false,
};

const redis = new Redis(redisConfig);

redis.on('connect', () => logger.info('Redis connected'));
redis.on('ready',   () => logger.info('Redis ready'));
redis.on('error',   (err) => logger.error('Redis error', { error: err.message }));
redis.on('close',   () => logger.warn('Redis connection closed'));
redis.on('reconnecting', () => logger.info('Redis reconnecting...'));

// ─── Key Helpers ──────────────────────────────────────────────────
const KEYS = {
  blacklistToken:   (jti)      => `blacklist:token:${jti}`,
  refreshTokenFamily: (family) => `refresh:family:${family}`,
  rateLimitUser:    (userId)   => `ratelimit:user:${userId}`,
  rateLimitIp:      (ip)       => `ratelimit:ip:${ip}`,
  tenantSession:    (tenantId) => `session:tenant:${tenantId}`,
};

/**
 * Blacklist a JWT by its JTI.
 * TTL is set to match the token's remaining lifetime.
 * @param {string} jti
 * @param {number} ttlSeconds
 */
async function blacklistToken(jti, ttlSeconds) {
  await redis.setex(KEYS.blacklistToken(jti), ttlSeconds, '1');
}

/**
 * Check if a JTI is blacklisted.
 * @param {string} jti
 * @returns {Promise<boolean>}
 */
async function isTokenBlacklisted(jti) {
  const val = await redis.get(KEYS.blacklistToken(jti));
  return val !== null;
}

/**
 * Mark an entire refresh token family as compromised (reuse detected).
 * @param {string} family
 * @param {number} ttlSeconds
 */
async function revokeTokenFamily(family, ttlSeconds) {
  await redis.setex(KEYS.refreshTokenFamily(family), ttlSeconds, 'revoked');
}

/**
 * Check if a refresh token family has been revoked.
 * @param {string} family
 * @returns {Promise<boolean>}
 */
async function isTokenFamilyRevoked(family) {
  const val = await redis.get(KEYS.refreshTokenFamily(family));
  return val === 'revoked';
}

/**
 * Simple Redis health check.
 */
async function healthCheck() {
  const pong = await redis.ping();
  return pong === 'PONG';
}

module.exports = {
  redis,
  KEYS,
  blacklistToken,
  isTokenBlacklisted,
  revokeTokenFamily,
  isTokenFamilyRevoked,
  healthCheck,
};
