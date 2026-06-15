'use strict';

const express = require('express');
const { body } = require('express-validator');
const controller = require('../controllers/resourceController');
const { authenticate } = require('../middleware/auth');
const tenantContext = require('../middleware/tenantContext');

const router = express.Router();

// All resource routes require authentication + tenant DB context (RLS)
router.use(authenticate, tenantContext);

// ─── Validation ───────────────────────────────────────────────────
const createRules = [
  body('name').trim().notEmpty().withMessage('name is required').isLength({ max: 255 }),
  body('description').optional().trim().isLength({ max: 2000 }),
  body('data').optional().isObject(),
  body('tags').optional().isArray(),
  body('tags.*').optional().isString(),
];

const updateRules = [
  body('name').optional().trim().notEmpty().isLength({ max: 255 }),
  body('description').optional().trim().isLength({ max: 2000 }),
  body('data').optional().isObject(),
  body('tags').optional().isArray(),
  body('tags.*').optional().isString(),
];

// ─── Routes ───────────────────────────────────────────────────────
router.get('/',     controller.list);
router.post('/',    createRules, controller.create);
router.get('/:id',  controller.getOne);
router.put('/:id',  updateRules, controller.update);
router.delete('/:id', controller.remove);

module.exports = router;
