'use strict';

const jwt    = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const { query }      = require('../config/database');
const {
  blacklistToken,
  isTokenBlacklisted,
  revokeTokenFamily,
  isTokenFamilyRevoked,
} = require('../config/redis');
const { tokenOperationsTotal, authFailuresTotal } = require('../config/metrics');
const { createError } = require('../middleware/errorHandler');
const logger = require('../config/logger');

// ─── Token Config ─────────────────────────────────────────────────
const ACCESS_SECRET  = process.env.JWT_ACCESS_SECRET;
const REFRESH_SECRET = process.env.JWT_REFRESH_SECRET;
const ACCESS_EXPIRY  = process.env.JWT_ACCESS_EXPIRY  || '15m';
const REFRESH_EXPIRY = process.env.JWT_REFRESH_EXPIRY || '7d';

const REFRESH_EXPIRY_SECONDS = 7 * 24 * 60 * 60; // 7 days in seconds

// ─── Helpers ──────────────────────────────────────────────────────
function parseExpiryToSeconds(expiry) {
  const unit = expiry.slice(-1);
  const val  = parseInt(expiry.slice(0, -1), 10);
  const map  = { s: 1, m: 60, h: 3600, d: 86400 };
  return val * (map[unit] || 1);
}

const ACCESS_EXPIRY_SECONDS = parseExpiryToSeconds(ACCESS_EXPIRY);

// ─── Core Token Functions ─────────────────────────────────────────

/**
 * Generate a JWT access + refresh token pair.
 * Both tokens carry a unique JTI for blacklisting.
 * Refresh token also carries a "family" ID for reuse detection.
 *
 * @param {{ userId, tenantId, email, role }} payload
 * @param {string} [family] - existing family or new one
 */
function generateTokenPair(payload, family = uuidv4()) {
  const accessJti  = uuidv4();
  const refreshJti = uuidv4();

  const accessToken = jwt.sign(
    {
      sub:      payload.userId,
      tenantId: payload.tenantId,
      email:    payload.email,
      role:     payload.role,
      jti:      accessJti,
      type:     'access',
    },
    ACCESS_SECRET,
    { expiresIn: ACCESS_EXPIRY }
  );

  const refreshToken = jwt.sign(
    {
      sub:      payload.userId,
      tenantId: payload.tenantId,
      jti:      refreshJti,
      family,
      type:     'refresh',
    },
    REFRESH_SECRET,
    { expiresIn: REFRESH_EXPIRY }
  );

  return {
    accessToken,
    refreshToken,
    accessJti,
    refreshJti,
    family,
    expiresIn: ACCESS_EXPIRY_SECONDS,
  };
}

/**
 * Verify and decode a refresh token.
 * @param {string} token
 */
function verifyRefreshToken(token) {
  return jwt.verify(token, REFRESH_SECRET);
}

// ─── Auth Operations ──────────────────────────────────────────────

/**
 * Register a new tenant + owner user.
 * Runs in a system-level transaction (no RLS, uses raw query).
 */
async function register({ tenantName, tenantSlug, email, password }) {
  // Check if slug already taken
  const existing = await query('SELECT id FROM tenants WHERE slug = $1', [tenantSlug]);
  if (existing.rowCount > 0) {
    throw createError('Tenant slug already taken', 409, 'CONFLICT');
  }

  // Check if email already registered globally
  const emailCheck = await query('SELECT id FROM users WHERE email = $1', [email]);
  if (emailCheck.rowCount > 0) {
    throw createError('Email already registered', 409, 'CONFLICT');
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const tenantId     = uuidv4();
  const userId       = uuidv4();

  await query('BEGIN');
  try {
    await query(
      `INSERT INTO tenants (id, name, slug, plan) VALUES ($1, $2, $3, 'free')`,
      [tenantId, tenantName, tenantSlug]
    );

    await query(
      `INSERT INTO users (id, tenant_id, email, password_hash, role)
       VALUES ($1, $2, $3, $4, 'owner')`,
      [userId, tenantId, email, passwordHash]
    );

    await query('COMMIT');
  } catch (err) {
    await query('ROLLBACK');
    throw err;
  }

  logger.info('New tenant registered', { tenantId, tenantSlug, userId });

  const tokens = generateTokenPair({ userId, tenantId, email, role: 'owner' });

  // Persist refresh token
  await persistRefreshToken({ userId, tenantId, jti: tokens.refreshJti, family: tokens.family });

  tokenOperationsTotal.inc({ operation: 'issue', tenant_id: tenantId });

  return {
    user:   { id: userId, email, role: 'owner' },
    tenant: { id: tenantId, name: tenantName, slug: tenantSlug, plan: 'free' },
    tokens: {
      accessToken:  tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresIn:    tokens.expiresIn,
    },
  };
}

/**
 * Login with email + password. Returns token pair.
 */
async function login({ email, password }) {
  const result = await query(
    `SELECT u.id, u.password_hash, u.role, u.is_active,
            t.id AS tenant_id, t.plan, t.is_active AS tenant_active
     FROM   users u
     JOIN   tenants t ON t.id = u.tenant_id
     WHERE  u.email = $1`,
    [email]
  );

  if (result.rowCount === 0) {
    authFailuresTotal.inc({ reason: 'wrong_credentials' });
    throw createError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
  }

  const user = result.rows[0];

  if (!user.is_active) {
    throw createError('Account is disabled', 403, 'ACCOUNT_DISABLED');
  }
  if (!user.tenant_active) {
    throw createError('Tenant account is suspended', 403, 'TENANT_SUSPENDED');
  }

  const valid = await bcrypt.compare(password, user.password_hash);
  if (!valid) {
    authFailuresTotal.inc({ reason: 'wrong_credentials' });
    throw createError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
  }

  // Update last login
  await query('UPDATE users SET last_login_at = NOW() WHERE id = $1', [user.id]);

  const tokens = generateTokenPair({
    userId:   user.id,
    tenantId: user.tenant_id,
    email,
    role:     user.role,
  });

  await persistRefreshToken({
    userId:   user.id,
    tenantId: user.tenant_id,
    jti:      tokens.refreshJti,
    family:   tokens.family,
  });

  tokenOperationsTotal.inc({ operation: 'issue', tenant_id: user.tenant_id });

  return {
    tokens: {
      accessToken:  tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresIn:    tokens.expiresIn,
    },
  };
}

/**
 * Refresh token rotation.
 * - Verifies the refresh token
 * - Checks Redis blacklist
 * - Detects token reuse (same family, different JTI) → revokes entire family
 * - Issues a new token pair in the same family
 * - Blacklists the old refresh token JTI
 */
async function rotateRefreshToken(oldRefreshToken) {
  let decoded;
  try {
    decoded = verifyRefreshToken(oldRefreshToken);
  } catch (err) {
    authFailuresTotal.inc({ reason: err.name === 'TokenExpiredError' ? 'expired' : 'invalid_token' });
    throw createError('Invalid or expired refresh token', 401, 'INVALID_REFRESH_TOKEN');
  }

  if (decoded.type !== 'refresh') {
    throw createError('Not a refresh token', 401, 'INVALID_REFRESH_TOKEN');
  }

  // Check if this JTI is already blacklisted
  const blacklisted = await isTokenBlacklisted(decoded.jti);
  if (blacklisted) {
    // Token reuse detected — revoke the entire family
    authFailuresTotal.inc({ reason: 'token_reuse' });
    await revokeTokenFamily(decoded.family, REFRESH_EXPIRY_SECONDS);
    logger.warn('Refresh token reuse detected — family revoked', {
      userId: decoded.sub,
      family: decoded.family,
    });
    throw createError('Refresh token already used. Please login again.', 401, 'TOKEN_REUSE_DETECTED');
  }

  // Check if family is globally revoked
  const familyRevoked = await isTokenFamilyRevoked(decoded.family);
  if (familyRevoked) {
    authFailuresTotal.inc({ reason: 'family_revoked' });
    throw createError('Session revoked. Please login again.', 401, 'SESSION_REVOKED');
  }

  // Fetch current user data
  const result = await query(
    `SELECT u.id, u.email, u.role, u.is_active, t.id AS tenant_id
     FROM users u JOIN tenants t ON t.id = u.tenant_id
     WHERE u.id = $1`,
    [decoded.sub]
  );

  if (result.rowCount === 0 || !result.rows[0].is_active) {
    throw createError('User not found or disabled', 401, 'UNAUTHORIZED');
  }

  const user = result.rows[0];

  // Blacklist the old refresh token
  const now = Math.floor(Date.now() / 1000);
  const remainingTtl = Math.max(decoded.exp - now, 1);
  await blacklistToken(decoded.jti, remainingTtl);

  // Issue new pair in the same family
  const tokens = generateTokenPair(
    { userId: user.id, tenantId: user.tenant_id, email: user.email, role: user.role },
    decoded.family
  );

  await persistRefreshToken({
    userId:   user.id,
    tenantId: user.tenant_id,
    jti:      tokens.refreshJti,
    family:   decoded.family,
  });

  tokenOperationsTotal.inc({ operation: 'rotate', tenant_id: user.tenant_id });

  return {
    tokens: {
      accessToken:  tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresIn:    tokens.expiresIn,
    },
  };
}

/**
 * Logout — blacklist both the access token JTI and the refresh token.
 */
async function logout({ accessJti, accessExp, refreshToken }) {
  // Blacklist access token
  const now = Math.floor(Date.now() / 1000);
  const accessTtl = Math.max((accessExp || now + ACCESS_EXPIRY_SECONDS) - now, 1);
  await blacklistToken(accessJti, accessTtl);

  // If refresh token provided, blacklist it too
  if (refreshToken) {
    try {
      const decoded = verifyRefreshToken(refreshToken);
      const refreshTtl = Math.max(decoded.exp - now, 1);
      await blacklistToken(decoded.jti, refreshTtl);
    } catch (_) {
      // Silently ignore invalid/expired refresh tokens on logout
    }
  }

  tokenOperationsTotal.inc({ operation: 'blacklist', tenant_id: 'system' });
  logger.info('User logged out', { accessJti });
}

// ─── Internal Helpers ─────────────────────────────────────────────

async function persistRefreshToken({ userId, tenantId, jti, family }) {
  const expiresAt = new Date(Date.now() + REFRESH_EXPIRY_SECONDS * 1000);
  await query(
    `INSERT INTO refresh_tokens (user_id, tenant_id, jti, family, expires_at)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (jti) DO NOTHING`,
    [userId, tenantId, jti, family, expiresAt]
  );
}

module.exports = { register, login, rotateRefreshToken, logout };
