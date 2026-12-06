const express = require('express');
const mongoose = require('mongoose');
const { protect } = require('../middleware/auth');
const { hashDeviceId } = require('../utils/deviceIdentity');
const { logError } = require('../utils/safeErrorLog');
const { sendTopicTextCommand } = require('../services/orderedMessageCommandService');
const {
  createTopic,
  deleteTopicDraft,
  getTopic,
  getTopicDraft,
  listForwardTopics,
  listTopicMessages,
  listTopicPins,
  listTopics,
  markTopicRead,
  pinTopicMessage,
  putTopicDraft,
  putTopicPreference,
  searchTopicMessages,
  unpinTopicMessage,
  updateTopic,
} = require('../services/groupTopicService');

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
    return res.status(400).json({ message: 'Invalid forum topic data' });
  }
  logError('[group-topics] request failed:', error);
  return res.status(500).json({ message: 'Forum topic request failed' });
};

const requireObjectId = parameter => (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params[parameter])) {
    return res.status(400).json({ message: `Invalid ${parameter} format` });
  }
  return next();
};

router.param('groupId', requireObjectId('groupId'));
router.param('messageId', requireObjectId('messageId'));

router.post('/:groupId/topics', protect, async (req, res) => {
  try {
    return res.status(201).json({
      topic: await createTopic({
        groupId: req.params.groupId,
        actorUserId: req.user._id,
        title: req.body?.title,
        iconColor: req.body?.iconColor,
        postingRole: req.body?.postingRole,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:groupId/topics', protect, async (req, res) => {
  const forForwarding = req.query?.forForwarding === 'true';
  res.set('Cache-Control', 'no-store');
  try {
    return res.json(await (forForwarding ? listForwardTopics : listTopics)({
      groupId: req.params.groupId,
      userId: req.user._id,
      limit: req.query?.limit,
      cursor: req.query?.cursor,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:groupId/topics/:topicKey', protect, async (req, res) => {
  try {
    return res.json({
      topic: await getTopic({
        groupId: req.params.groupId,
        userId: req.user._id,
        topicKey: req.params.topicKey,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.put('/:groupId/topics/:topicKey', protect, async (req, res) => {
  try {
    return res.json({
      topic: await updateTopic({
        groupId: req.params.groupId,
        actorUserId: req.user._id,
        topicKey: req.params.topicKey,
        title: req.body?.title,
        iconColor: req.body?.iconColor,
        status: req.body?.status,
        postingRole: req.body?.postingRole,
        expectedVersion: req.body?.expectedVersion,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:groupId/topics/:topicKey/messages', protect, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    return res.json(await listTopicMessages({
      groupId: req.params.groupId,
      userId: req.user._id,
      topicKey: req.params.topicKey,
      beforeTopicSequence: req.query?.beforeTopicSequence,
      atTopicSequence: req.query?.atTopicSequence,
      limit: req.query?.limit,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.post('/:groupId/topics/:topicKey/messages', protect, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const result = await sendTopicTextCommand({
      senderId: req.user._id,
      groupId: req.params.groupId,
      topicKey: req.params.topicKey,
      content: req.body?.content,
      clientMessageId: req.body?.clientMessageId,
      replyTo: req.body?.replyTo,
      mentionedUserIds: req.body?.mentionedUserIds,
      quoteStart: req.body?.quoteStart,
      quoteEnd: req.body?.quoteEnd,
      spoiler: req.body?.spoiler === true,
      senderDeviceId: req.get('X-Chat-Device-ID')
        ? hashDeviceId(req.get('X-Chat-Device-ID'))
        : null,
    });
    return res.status(result.idempotentReplay ? 200 : 201).json(result);
  } catch (error) {
    return sendError(res, error);
  }
});

router.put('/:groupId/topics/:topicKey/read', protect, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    return res.json(await markTopicRead({
      groupId: req.params.groupId,
      userId: req.user._id,
      topicKey: req.params.topicKey,
      sequence: req.body?.sequence,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.put('/:groupId/topics/:topicKey/preferences', protect, async (req, res) => {
  try {
    return res.json({
      preference: await putTopicPreference({
        groupId: req.params.groupId,
        userId: req.user._id,
        topicKey: req.params.topicKey,
        notificationLevel: req.body?.notificationLevel,
        mutedUntil: req.body?.mutedUntil,
        expectedVersion: req.body?.expectedVersion,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:groupId/topics/:topicKey/draft', protect, async (req, res) => {
  try {
    return res.json({
      draft: await getTopicDraft({
        groupId: req.params.groupId,
        userId: req.user._id,
        topicKey: req.params.topicKey,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.put('/:groupId/topics/:topicKey/draft', protect, async (req, res) => {
  try {
    return res.json({
      draft: await putTopicDraft({
        groupId: req.params.groupId,
        userId: req.user._id,
        topicKey: req.params.topicKey,
        content: req.body?.content,
        replyTo: req.body?.replyTo,
        expectedVersion: req.body?.expectedVersion,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.delete('/:groupId/topics/:topicKey/draft', protect, async (req, res) => {
  try {
    return res.json(await deleteTopicDraft({
      groupId: req.params.groupId,
      userId: req.user._id,
      topicKey: req.params.topicKey,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:groupId/topics/:topicKey/search', protect, async (req, res) => {
  try {
    return res.json({
      results: await searchTopicMessages({
        groupId: req.params.groupId,
        userId: req.user._id,
        topicKey: req.params.topicKey,
        query: req.query?.q,
        limit: req.query?.limit,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:groupId/topics/:topicKey/pins', protect, async (req, res) => {
  try {
    return res.json(await listTopicPins({
      groupId: req.params.groupId,
      userId: req.user._id,
      topicKey: req.params.topicKey,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.post('/:groupId/topics/:topicKey/pins/:messageId', protect, async (req, res) => {
  try {
    return res.status(201).json(await pinTopicMessage({
      groupId: req.params.groupId,
      actorUserId: req.user._id,
      topicKey: req.params.topicKey,
      messageId: req.params.messageId,
      expectedPinsVersion: req.body?.expectedPinsVersion,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.delete('/:groupId/topics/:topicKey/pins/:messageId', protect, async (req, res) => {
  try {
    return res.json(await unpinTopicMessage({
      groupId: req.params.groupId,
      actorUserId: req.user._id,
      topicKey: req.params.topicKey,
      messageId: req.params.messageId,
      expectedPinsVersion:
        req.body?.expectedPinsVersion ?? req.query?.expectedPinsVersion,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

module.exports = router;
