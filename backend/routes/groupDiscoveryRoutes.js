const express = require('express');
const mongoose = require('mongoose');
const { protect } = require('../middleware/auth');
const { logError } = require('../utils/safeErrorLog');
const {
  getDiscoverySettings,
  joinPublicGroup,
  resolvePublicGroup,
  searchPublicGroups,
  updateDiscoverySettings,
} = require('../services/groupDiscoveryService');

const router = express.Router();

const sendError = (res, error) => {
  const status = Number(error?.statusCode || error?.status);
  if (Number.isInteger(status) && status >= 400 && status < 500) {
    return res.status(status).json({
      message: error.message,
      ...(error.code ? { code: error.code } : {}),
    });
  }
  if (error?.name === 'ValidationError' || error?.name === 'CastError') {
    return res.status(400).json({ message: 'Invalid public group data' });
  }
  logError('[group-discovery] request failed:', error);
  return res.status(500).json({ message: 'Public group request failed' });
};

const requireObjectId = parameter => (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params[parameter])) {
    return res.status(400).json({ message: `Invalid ${parameter} format` });
  }
  return next();
};

router.param('groupId', requireObjectId('groupId'));

router.get('/discovery', async (req, res) => {
  try {
    const groups = await searchPublicGroups({
      query: req.query?.query,
      limit: req.query?.limit,
    });
    return res.json({ groups });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/public/:username', async (req, res) => {
  try {
    return res.json({ group: await resolvePublicGroup({ username: req.params.username }) });
  } catch (error) {
    return sendError(res, error);
  }
});

router.post('/public/:username/join', protect, async (req, res) => {
  try {
    return res.json(await joinPublicGroup({
      username: req.params.username,
      userId: req.user._id,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:groupId/discovery-settings', protect, async (req, res) => {
  try {
    const settings = await getDiscoverySettings({
      groupId: req.params.groupId,
      actorUserId: req.user._id,
    });
    return res.json({ settings });
  } catch (error) {
    return sendError(res, error);
  }
});

router.put('/:groupId/discovery-settings', protect, async (req, res) => {
  try {
    const settings = await updateDiscoverySettings({
      groupId: req.params.groupId,
      actorUserId: req.user._id,
      visibility: req.body?.visibility,
      username: req.body?.username,
      historyVisibility: req.body?.historyVisibility,
      contentProtectionEnabled: req.body?.contentProtectionEnabled,
      expectedVersion: req.body?.expectedVersion,
    });
    return res.json({ settings });
  } catch (error) {
    return sendError(res, error);
  }
});

module.exports = router;
