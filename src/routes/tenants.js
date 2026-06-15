'use strict';

const express = require('express');
const { body } = require('express-validator');
const controller = require('../controllers/tenantController');
const { authenticate, requireRole } = require('../middleware/auth');
const tenantContext = require('../middleware/tenantContext');

const router = express.Router();

// All tenant routes require authentication + tenant DB context
router.use(authenticate, tenantContext);

router.get('/',          controller.getMyTenant);
router.put('/',          requireRole('owner', 'admin'), [
  body('name').optional().trim().notEmpty().isLength({ max: 255 }),
  body('metadata').optional().isObject(),
], controller.updateMyTenant);
router.get('/users',     requireRole('owner', 'admin'), controller.listTenantUsers);

module.exports = router;
