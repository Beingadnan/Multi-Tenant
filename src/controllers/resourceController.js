'use strict';

const { validationResult } = require('express-validator');
const resourceService = require('../services/resourceService');

function handleValidation(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({
      status: 'error',
      code: 'VALIDATION_ERROR',
      errors: errors.array(),
    });
    return true;
  }
  return false;
}

/**
 * GET /resources
 */
async function list(req, res, next) {
  try {
    const page   = parseInt(req.query.page   || '1',  10);
    const limit  = Math.min(parseInt(req.query.limit || '20', 10), 100);
    const search = req.query.search || undefined;
    const tags   = req.query.tags ? req.query.tags.split(',') : undefined;

    const result = await resourceService.listResources(req.dbClient, { page, limit, search, tags });
    return res.status(200).json({ status: 'success', data: result });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /resources/:id
 */
async function getOne(req, res, next) {
  try {
    const resource = await resourceService.getResource(req.dbClient, req.params.id);
    return res.status(200).json({ status: 'success', data: resource });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /resources
 */
async function create(req, res, next) {
  try {
    if (handleValidation(req, res)) return;

    const { name, description, data, tags } = req.body;
    const resource = await resourceService.createResource(req.dbClient, {
      tenantId: req.user.tenantId,
      userId:   req.user.userId,
      name,
      description,
      data,
      tags,
    });

    return res.status(201).json({ status: 'success', data: resource });
  } catch (err) {
    next(err);
  }
}

/**
 * PUT /resources/:id
 */
async function update(req, res, next) {
  try {
    if (handleValidation(req, res)) return;

    const resource = await resourceService.updateResource(
      req.dbClient,
      req.params.id,
      req.body
    );
    return res.status(200).json({ status: 'success', data: resource });
  } catch (err) {
    next(err);
  }
}

/**
 * DELETE /resources/:id
 */
async function remove(req, res, next) {
  try {
    await resourceService.deleteResource(req.dbClient, req.params.id);
    return res.status(200).json({ status: 'success', message: 'Resource deleted successfully' });
  } catch (err) {
    next(err);
  }
}

module.exports = { list, getOne, create, update, remove };
