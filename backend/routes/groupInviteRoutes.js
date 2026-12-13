const express = require('express');
const mongoose = require('mongoose');
const { protect } = require('../middleware/auth');
const { logError } = require('../utils/safeErrorLog');
const {
  cancelJoinRequest,
  createInviteLink,
  decideJoinRequest,
  joinViaInviteLink,
  listInviteLinks,
  listJoinRequests,
  previewInviteLink,
  revokeInviteLink,
  serializeInvite,
  serializeRequest,
} = require('../services/groupInviteService');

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
    return res.status(400).json({ message: 'Invalid group invite data' });
  }
  if (error?.code === 11000) {
    return res.status(409).json({ message: 'The invite operation conflicted; retry safely' });
  }
  logError('[group-invites] request failed:', error);
  return res.status(500).json({ message: 'Group invite request failed' });
};

const requireObjectId = parameter => (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params[parameter])) {
    return res.status(400).json({ message: `Invalid ${parameter} format` });
  }
  return next();
};

router.param('groupId', requireObjectId('groupId'));
router.param('inviteLinkId', requireObjectId('inviteLinkId'));
router.param('requestId', requireObjectId('requestId'));

router.post('/:groupId/invite-links', protect, async (req, res) => {
  try {
    const result = await createInviteLink({
      groupId: req.params.groupId,
      actorUserId: req.user._id,
      name: req.body?.name,
      approvalRequired: req.body?.approvalRequired,
      expiresInSeconds: req.body?.expiresInSeconds,
      maxUses: req.body?.maxUses,
    });
    return res.status(201).json(result);
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:groupId/invite-links', protect, async (req, res) => {
  try {
    const invites = await listInviteLinks({
      groupId: req.params.groupId,
      actorUserId: req.user._id,
      includeRevoked: req.query?.includeRevoked === 'true',
    });
    return res.json({ invites });
  } catch (error) {
    return sendError(res, error);
  }
});

router.delete('/:groupId/invite-links/:inviteLinkId', protect, async (req, res) => {
  try {
    const invite = await revokeInviteLink({
      groupId: req.params.groupId,
      actorUserId: req.user._id,
      inviteLinkId: req.params.inviteLinkId,
      expectedVersion: req.body?.expectedVersion ?? req.query?.expectedVersion,
    });
    return res.json({ invite: serializeInvite(invite) });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/invite-links/:token/preview', protect, async (req, res) => {
  try {
    return res.json(await previewInviteLink({
      token: req.params.token,
      userId: req.user._id,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.post('/invite-links/:token/join', protect, async (req, res) => {
  try {
    const result = await joinViaInviteLink({
      token: req.params.token,
      userId: req.user._id,
      message: req.body?.message,
    });
    const status = result.outcome === 'pending' ? 202 : 200;
    return res.status(status).json(result);
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:groupId/join-requests', protect, async (req, res) => {
  try {
    const requests = await listJoinRequests({
      groupId: req.params.groupId,
      actorUserId: req.user._id,
      status: req.query?.status,
      limit: req.query?.limit,
    });
    return res.json({ requests });
  } catch (error) {
    return sendError(res, error);
  }
});

router.put('/:groupId/join-requests/:requestId', protect, async (req, res) => {
  try {
    const result = await decideJoinRequest({
      groupId: req.params.groupId,
      actorUserId: req.user._id,
      requestId: req.params.requestId,
      decision: req.body?.decision,
      reason: req.body?.reason,
      expectedVersion: req.body?.expectedVersion,
    });
    return res.json({
      request: serializeRequest(result.request),
      idempotent: result.idempotent === true,
      expired: result.expired === true,
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.delete('/join-requests/:requestId', protect, async (req, res) => {
  try {
    const request = await cancelJoinRequest({
      requestId: req.params.requestId,
      userId: req.user._id,
      expectedVersion: req.body?.expectedVersion ?? req.query?.expectedVersion,
    });
    return res.json({ request: serializeRequest(request) });
  } catch (error) {
    return sendError(res, error);
  }
});

module.exports = router;
