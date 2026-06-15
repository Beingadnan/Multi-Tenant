'use strict';

const tenantService = require('../services/tenantService');

/**
 * GET /tenants/me
 */
async function getMyTenant(req, res, next) {
  try {
    const tenant = await tenantService.getTenantById(req.user.tenantId);
    return res.status(200).json({ status: 'success', data: tenant });
  } catch (err) {
    next(err);
  }
}

/**
 * PUT /tenants/me
 */
async function updateMyTenant(req, res, next) {
  try {
    const { name, metadata } = req.body;
    const tenant = await tenantService.updateTenant(req.user.tenantId, { name, metadata });
    return res.status(200).json({ status: 'success', data: tenant });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /tenants/me/users
 */
async function listTenantUsers(req, res, next) {
  try {
    const page  = parseInt(req.query.page  || '1',  10);
    const limit = parseInt(req.query.limit || '20', 10);
    const result = await tenantService.listTenantUsers(req.dbClient, { page, limit });
    return res.status(200).json({ status: 'success', data: result });
  } catch (err) {
    next(err);
  }
}

module.exports = { getMyTenant, updateMyTenant, listTenantUsers };
