const express = require('express');
const mongoose = require('mongoose');
const { protect } = require('../middleware/auth');
const { logError } = require('../utils/safeErrorLog');
const {
  acknowledgeAttention,
  getAttentionCounts,
  listGroupPins,
  listSharedMedia,
  pinGroupMessage,
  searchGroupMembers,
  unpinGroupMessage,
} = require('../services/groupExperienceService');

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
    return res.status(400).json({ message: 'Invalid group experience data' });
  }
  logError('[group-experience] request failed:', error);
  return res.status(500).json({ message: 'Group experience request failed' });
};
const requireObjectId = parameter => (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params[parameter])) {
    return res.status(400).json({ message: `Invalid ${parameter} format` });
  }
  return next();
};

router.param('groupId', requireObjectId('groupId'));
router.param('messageId', requireObjectId('messageId'));

router.get('/:groupId/attention-counts', protect, async (req, res) => {
  try {
    return res.json(await getAttentionCounts({
      groupId: req.params.groupId,
      userId: req.user._id,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.put('/:groupId/attention-cursor', protect, async (req, res) => {
  try {
    return res.json(await acknowledgeAttention({
      groupId: req.params.groupId,
      userId: req.user._id,
      kind: req.body?.kind,
      sequence: req.body?.sequence,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:groupId/members/search', protect, async (req, res) => {
  try {
    return res.json(await searchGroupMembers({
      groupId: req.params.groupId,
      userId: req.user._id,
      query: req.query?.query,
      limit: req.query?.limit,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:groupId/shared-media', protect, async (req, res) => {
  try {
    return res.json(await listSharedMedia({
      groupId: req.params.groupId,
      userId: req.user._id,
      kind: req.query?.kind,
      beforeSequence: req.query?.beforeSequence,
      limit: req.query?.limit,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:groupId/pins', protect, async (req, res) => {
  try {
    return res.json(await listGroupPins({
      groupId: req.params.groupId,
      userId: req.user._id,
      limit: req.query?.limit,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.post('/:groupId/pins/:messageId', protect, async (req, res) => {
  try {
    return res.status(201).json(await pinGroupMessage({
      groupId: req.params.groupId,
      actorUserId: req.user._id,
      messageId: req.params.messageId,
      expectedPinsVersion: req.body?.expectedPinsVersion,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.delete('/:groupId/pins/:messageId', protect, async (req, res) => {
  try {
    return res.json(await unpinGroupMessage({
      groupId: req.params.groupId,
      actorUserId: req.user._id,
      messageId: req.params.messageId,
      expectedPinsVersion:
        req.body?.expectedPinsVersion ?? req.query?.expectedPinsVersion,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

module.exports = router;
