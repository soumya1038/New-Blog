const express = require('express');
const mongoose = require('mongoose');
const { protect } = require('../middleware/auth');
const { logError } = require('../utils/safeErrorLog');
const {
  createPolicyRule,
  getAntiAbuseSettings,
  listPolicyIncidents,
  listPolicyRules,
  removePolicyRule,
  reviewPolicyIncident,
  updateAntiAbuseSettings,
  updatePolicyRule,
} = require('../services/groupAntiAbuseService');

const router = express.Router();

const sendError = (res, error) => {
  const status = Number(error?.statusCode || error?.status);
  if (Number.isInteger(status) && status >= 400 && status < 500) {
    if (error.retryAfterSeconds) {
      res.set('Retry-After', String(error.retryAfterSeconds));
    }
    return res.status(status).json({
      message: error.message,
      ...(error.code ? { code: error.code } : {}),
      ...(error.retryAfterSeconds
        ? { retryAfterSeconds: error.retryAfterSeconds }
        : {}),
    });
  }
  if (error?.name === 'ValidationError' || error?.name === 'CastError') {
    return res.status(400).json({ message: 'Invalid group anti-abuse data' });
  }
  logError('[group-anti-abuse] request failed:', error);
  return res.status(500).json({ message: 'Group anti-abuse request failed' });
};
const requireObjectId = parameter => (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params[parameter])) {
    return res.status(400).json({ message: `Invalid ${parameter} format` });
  }
  return next();
};

router.param('groupId', requireObjectId('groupId'));
router.param('ruleId', requireObjectId('ruleId'));
router.param('incidentId', requireObjectId('incidentId'));

router.get('/:groupId/anti-abuse-settings', protect, async (req, res) => {
  try {
    return res.json({
      settings: await getAntiAbuseSettings({
        groupId: req.params.groupId,
        userId: req.user._id,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.put('/:groupId/anti-abuse-settings', protect, async (req, res) => {
  try {
    const { expectedVersion, ...changes } = req.body || {};
    return res.json({
      settings: await updateAntiAbuseSettings({
        groupId: req.params.groupId,
        actorUserId: req.user._id,
        changes,
        expectedVersion,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:groupId/policy-rules', protect, async (req, res) => {
  try {
    return res.json({
      rules: await listPolicyRules({
        groupId: req.params.groupId,
        userId: req.user._id,
        includeDisabled: req.query?.includeDisabled === 'true',
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.post('/:groupId/policy-rules', protect, async (req, res) => {
  try {
    return res.status(201).json(await createPolicyRule({
      groupId: req.params.groupId,
      actorUserId: req.user._id,
      kind: req.body?.kind,
      value: req.body?.value,
      action: req.body?.action,
      expectedPolicyVersion: req.body?.expectedPolicyVersion,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.put('/:groupId/policy-rules/:ruleId', protect, async (req, res) => {
  try {
    return res.json(await updatePolicyRule({
      groupId: req.params.groupId,
      actorUserId: req.user._id,
      ruleId: req.params.ruleId,
      action: req.body?.action,
      status: req.body?.status,
      expectedRuleVersion: req.body?.expectedRuleVersion,
      expectedPolicyVersion: req.body?.expectedPolicyVersion,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.delete('/:groupId/policy-rules/:ruleId', protect, async (req, res) => {
  try {
    return res.json(await removePolicyRule({
      groupId: req.params.groupId,
      actorUserId: req.user._id,
      ruleId: req.params.ruleId,
      expectedRuleVersion:
        req.body?.expectedRuleVersion ?? req.query?.expectedRuleVersion,
      expectedPolicyVersion:
        req.body?.expectedPolicyVersion ?? req.query?.expectedPolicyVersion,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:groupId/policy-incidents', protect, async (req, res) => {
  try {
    return res.json({
      incidents: await listPolicyIncidents({
        groupId: req.params.groupId,
        reviewerUserId: req.user._id,
        status: req.query?.status,
        limit: req.query?.limit,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.put('/:groupId/policy-incidents/:incidentId', protect, async (req, res) => {
  try {
    return res.json({
      incident: await reviewPolicyIncident({
        groupId: req.params.groupId,
        reviewerUserId: req.user._id,
        incidentId: req.params.incidentId,
        status: req.body?.status,
        reason: req.body?.reason,
        expectedVersion: req.body?.expectedVersion,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

module.exports = router;
