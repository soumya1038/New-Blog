const express = require('express');
const mongoose = require('mongoose');
const { protect } = require('../middleware/auth');
const { logError } = require('../utils/safeErrorLog');
const {
  requireSensitiveActionToken,
  requireTwoFactorForAction,
} = require('../utils/twoFactor');
const {
  assignAdminTemplate,
  banMember,
  clearMemberRestriction,
  createCustomAdminTemplate,
  deleteCustomAdminTemplate,
  demoteAdmin,
  listPermissionTemplates,
  restrictMember,
  transferGroupOwnership,
  unbanMember,
} = require('../services/groupModerationService');

const router = express.Router();
const ownershipAction = 'transfer_group_ownership';

const sendError = (res, error) => {
  const status = Number(error?.statusCode || error?.status);
  if (Number.isInteger(status) && status >= 400 && status < 500) {
    return res.status(status).json({
      message: error.message,
      ...(error.code ? { code: error.code } : {}),
    });
  }
  if (error?.name === 'ValidationError') {
    return res.status(400).json({ message: 'Invalid group permission data' });
  }
  if (error?.code === 11000) {
    return res.status(409).json({ message: 'That administrator template already exists' });
  }
  logError('[group-moderation] request failed:', error);
  return res.status(500).json({ message: 'Group moderation request failed' });
};

const serializeMembership = membership => ({
  user: membership.user,
  role: membership.role,
  status: membership.status,
  permissionTemplate: membership.permissionTemplate,
  permissions: membership.permissions,
  permissionVersion: membership.permissionVersion,
  moderationVersion: membership.moderationVersion,
  restrictedActions: membership.restrictedActions,
  restrictedUntil: membership.restrictedUntil,
  restrictionReason: membership.restrictionReason,
  banUntil: membership.banUntil,
  banReason: membership.banReason,
});

const requireObjectId = parameter => (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params[parameter])) {
    return res.status(400).json({ message: `Invalid ${parameter} format` });
  }
  return next();
};

router.param('groupId', requireObjectId('groupId'));
router.param('memberId', requireObjectId('memberId'));

router.get('/:groupId/permission-templates', protect, async (req, res) => {
  try {
    const templates = await listPermissionTemplates({
      groupId: req.params.groupId,
      userId: req.user._id,
    });
    return res.json({ templates });
  } catch (error) {
    return sendError(res, error);
  }
});

router.post('/:groupId/permission-templates', protect, async (req, res) => {
  try {
    const template = await createCustomAdminTemplate({
      groupId: req.params.groupId,
      actorUserId: req.user._id,
      key: req.body?.key,
      name: req.body?.name,
      description: req.body?.description,
      permissions: req.body?.permissions,
    });
    return res.status(201).json({ template });
  } catch (error) {
    return sendError(res, error);
  }
});

router.delete('/:groupId/permission-templates/:key', protect, async (req, res) => {
  try {
    const template = await deleteCustomAdminTemplate({
      groupId: req.params.groupId,
      actorUserId: req.user._id,
      key: req.params.key,
      expectedVersion: req.body?.expectedVersion ?? req.query?.expectedVersion,
    });
    return res.json({
      template: {
        key: template.key,
        status: template.status,
        version: template.version,
      },
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.put('/:groupId/members/:memberId/admin', protect, async (req, res) => {
  try {
    const membership = await assignAdminTemplate({
      groupId: req.params.groupId,
      actorUserId: req.user._id,
      targetUserId: req.params.memberId,
      templateKey: req.body?.templateKey,
      expectedPermissionVersion: req.body?.expectedPermissionVersion,
    });
    return res.json({ membership: serializeMembership(membership) });
  } catch (error) {
    return sendError(res, error);
  }
});

router.delete('/:groupId/members/:memberId/admin', protect, async (req, res) => {
  try {
    const membership = await demoteAdmin({
      groupId: req.params.groupId,
      actorUserId: req.user._id,
      targetUserId: req.params.memberId,
      expectedPermissionVersion:
        req.body?.expectedPermissionVersion ?? req.query?.expectedPermissionVersion,
    });
    return res.json({ membership: serializeMembership(membership) });
  } catch (error) {
    return sendError(res, error);
  }
});

router.put('/:groupId/members/:memberId/restriction', protect, async (req, res) => {
  try {
    const membership = await restrictMember({
      groupId: req.params.groupId,
      actorUserId: req.user._id,
      targetUserId: req.params.memberId,
      actions: req.body?.actions,
      durationSeconds: req.body?.durationSeconds,
      reason: req.body?.reason,
      expectedModerationVersion: req.body?.expectedModerationVersion,
    });
    return res.json({ membership: serializeMembership(membership) });
  } catch (error) {
    return sendError(res, error);
  }
});

router.delete('/:groupId/members/:memberId/restriction', protect, async (req, res) => {
  try {
    const membership = await clearMemberRestriction({
      groupId: req.params.groupId,
      actorUserId: req.user._id,
      targetUserId: req.params.memberId,
      expectedModerationVersion:
        req.body?.expectedModerationVersion ?? req.query?.expectedModerationVersion,
    });
    return res.json({ membership: serializeMembership(membership) });
  } catch (error) {
    return sendError(res, error);
  }
});

router.put('/:groupId/members/:memberId/ban', protect, async (req, res) => {
  try {
    const membership = await banMember({
      groupId: req.params.groupId,
      actorUserId: req.user._id,
      targetUserId: req.params.memberId,
      durationSeconds: req.body?.durationSeconds,
      reason: req.body?.reason,
      expectedModerationVersion: req.body?.expectedModerationVersion,
    });
    return res.json({ membership: serializeMembership(membership) });
  } catch (error) {
    return sendError(res, error);
  }
});

router.delete('/:groupId/members/:memberId/ban', protect, async (req, res) => {
  try {
    const membership = await unbanMember({
      groupId: req.params.groupId,
      actorUserId: req.user._id,
      targetUserId: req.params.memberId,
      expectedModerationVersion:
        req.body?.expectedModerationVersion ?? req.query?.expectedModerationVersion,
    });
    return res.json({ membership: serializeMembership(membership) });
  } catch (error) {
    return sendError(res, error);
  }
});

router.post(
  '/:groupId/transfer-ownership',
  protect,
  requireSensitiveActionToken(ownershipAction),
  requireTwoFactorForAction(ownershipAction),
  async (req, res) => {
    try {
      const result = await transferGroupOwnership({
        groupId: req.params.groupId,
        actorUserId: req.user._id,
        targetUserId: req.body?.targetUserId,
        expectedOwnerPermissionVersion: req.body?.expectedOwnerPermissionVersion,
        expectedTargetPermissionVersion: req.body?.expectedTargetPermissionVersion,
      });
      return res.json({
        ownership: {
          owner: result.owner.user,
          previousOwner: result.previousOwner.user,
          ownerPermissionVersion: result.owner.permissionVersion,
          previousOwnerPermissionVersion: result.previousOwner.permissionVersion,
        },
      });
    } catch (error) {
      return sendError(res, error);
    }
  }
);

module.exports = router;
