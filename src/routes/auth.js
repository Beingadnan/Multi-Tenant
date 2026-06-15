'use strict';

const express = require('express');
const { body } = require('express-validator');
const controller = require('../controllers/authController');
const { authenticate } = require('../middleware/auth');
const { authLimiter } = require('../middleware/rateLimiter');

const router = express.Router();

// ─── Validation Rules ─────────────────────────────────────────────
const registerRules = [
  body('tenantName').trim().notEmpty().withMessage('Tenant name is required').isLength({ max: 255 }),
  body('tenantSlug')
    .trim()
    .notEmpty()
    .withMessage('Tenant slug is required')
    .matches(/^[a-z0-9-]+$/)
    .withMessage('Slug must be lowercase alphanumeric with hyphens only')
    .isLength({ min: 3, max: 100 }),
  body('email').isEmail().normalizeEmail().withMessage('Valid email required'),
  body('password')
    .isLength({ min: 8 })
    .withMessage('Password must be at least 8 characters')
    .matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/)
    .withMessage('Password must contain uppercase, lowercase, and a number'),
];

const loginRules = [
  body('email').isEmail().normalizeEmail(),
  body('password').notEmpty(),
];

// ─── Routes ───────────────────────────────────────────────────────
router.post('/register', authLimiter, registerRules, controller.register);
router.post('/login',    authLimiter, loginRules,    controller.login);
router.post('/refresh',  authLimiter,                controller.refresh);
router.post('/logout',   authenticate,               controller.logout);
router.get('/me',        authenticate,               controller.me);

module.exports = router;
