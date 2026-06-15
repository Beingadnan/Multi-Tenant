'use strict';

const { validationResult } = require('express-validator');
const authService = require('../services/authService');

function handleValidation(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({
      status: 'error',
      code: 'VALIDATION_ERROR',
      errors: errors.array(),
    });
  }
}

/**
 * POST /auth/register
 */
async function register(req, res, next) {
  try {
    const invalid = handleValidation(req, res);
    if (invalid) return;

    const { tenantName, tenantSlug, email, password } = req.body;
    const result = await authService.register({ tenantName, tenantSlug, email, password });

    return res.status(201).json({
      status: 'success',
      message: 'Tenant and user registered successfully',
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /auth/login
 */
async function login(req, res, next) {
  try {
    const invalid = handleValidation(req, res);
    if (invalid) return;

    const { email, password } = req.body;
    const result = await authService.login({ email, password });

    return res.status(200).json({
      status: 'success',
      message: 'Login successful',
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /auth/refresh
 */
async function refresh(req, res, next) {
  try {
    const { refreshToken } = req.body;
    if (!refreshToken) {
      return res.status(400).json({
        status: 'error',
        code: 'BAD_REQUEST',
        message: 'refreshToken is required',
      });
    }

    const result = await authService.rotateRefreshToken(refreshToken);
    return res.status(200).json({
      status: 'success',
      message: 'Token refreshed successfully',
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /auth/logout
 */
async function logout(req, res, next) {
  try {
    const { refreshToken } = req.body;
    await authService.logout({
      accessJti:  req.user.jti,
      accessExp:  req.user.exp,
      refreshToken,
    });

    return res.status(200).json({
      status: 'success',
      message: 'Logged out successfully',
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /auth/me
 */
async function me(req, res) {
  return res.status(200).json({
    status: 'success',
    data: {
      userId:   req.user.userId,
      tenantId: req.user.tenantId,
      email:    req.user.email,
      role:     req.user.role,
    },
  });
}

module.exports = { register, login, refresh, logout, me };
