const express = require('express');
const mongoose = require('mongoose');
const { protect } = require('../middleware/auth');
const { logError } = require('../utils/safeErrorLog');
const {
  addChannelAdministrator,
  addChannelSubscriber,
  createChannel,
  getChannel,
  leaveChannel,
  listChannelAdministrators,
  listChannelSubscribers,
  listMyChannels,
  removeChannelAdministrator,
  removeChannelSubscriber,
  updateChannel,
  updateChannelAdministrator,
} = require('../services/channelFoundationService');
const {
  deleteChannelPost,
  editChannelTextPost,
  getChannelPost,
  listChannelPosts,
  publishChannelTextPost,
} = require('../services/channelPostService');
const {
  deleteChannelPostReaction,
  getChannelPostEngagement,
  putChannelPostReaction,
  recordChannelPostView,
} = require('../services/channelEngagementService');
const {
  cancelScheduledChannelPost,
  listScheduledChannelPosts,
  scheduleChannelTextPost,
} = require('../services/channelSchedulingService');
const {
  getChannelPollState,
  publishChannelMediaAlbum,
  publishChannelPollPost,
  voteChannelPoll,
} = require('../services/channelRichPostService');
const {
  cancelOwnChannelJoinRequest,
  createChannelInvite,
  decideChannelJoinRequest,
  getPublicChannel,
  joinChannelByInvite,
  joinPublicChannel,
  listChannelInvites,
  listChannelJoinRequests,
  resolveChannelInvite,
  revokeChannelInvite,
  searchPublicChannels,
  updateChannelAccess,
} = require('../services/channelAccessService');
const {
  createChannelDiscussionComment,
  deleteChannelDiscussionComment,
  editChannelDiscussionComment,
  ensureChannelPostDiscussionThread,
  getChannelDiscussionLink,
  linkChannelDiscussionGroup,
  listChannelDiscussionComments,
  unlinkChannelDiscussionGroup,
} = require('../services/channelDiscussionService');
const {
  getChannelAnalytics,
} = require('../services/channelAnalyticsService');
const {
  listChannelModerationAppeals,
  listChannelModerationQueue,
  listOwnChannelAppeals,
  listOwnChannelCases,
  reviewChannelModerationAppeal,
  reviewChannelModerationCase,
  setChannelModerationLegalHold,
  submitChannelCopyrightClaim,
  submitChannelModerationAppeal,
  submitChannelReport,
  submitCopyrightCounterNotice,
  withdrawChannelCase,
} = require('../services/channelModerationService');
const {
  createLiveStream,
  endLiveStream,
  getActiveLiveStream,
  getLiveStreamManifest,
  issueLiveStreamGrant,
  joinLiveStream,
  listLiveStreamParticipants,
  listScheduledLiveStreams,
  startScheduledLiveStream,
} = require('../controllers/channelLiveStreamController');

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
    return res.status(400).json({ message: 'Invalid channel data' });
  }
  logError('[channels] request failed:', error);
  return res.status(500).json({ message: 'Channel request failed' });
};

const requireUserId = (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.userId)) {
    return res.status(400).json({ message: 'Invalid userId format' });
  }
  return next();
};

router.post('/', protect, async (req, res) => {
  try {
    return res.status(201).json({
      channel: await createChannel({
        ownerUserId: req.user._id,
        title: req.body?.title,
        description: req.body?.description,
        contentProtectionEnabled: req.body?.contentProtectionEnabled,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/mine', protect, async (req, res) => {
  try {
    return res.json(await listMyChannels({
      userId: req.user._id,
      cursor: req.query?.cursor,
      limit: req.query?.limit,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/moderation/cases/mine', protect, async (req, res) => {
  try {
    return res.json(await listOwnChannelCases({
      userId: req.user._id,
      kind: req.query?.kind,
      beforeId: req.query?.beforeId,
      limit: req.query?.limit,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/moderation/appeals/mine', protect, async (req, res) => {
  try {
    return res.json(await listOwnChannelAppeals({
      userId: req.user._id,
      beforeId: req.query?.beforeId,
      limit: req.query?.limit,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.post('/:channelKey/live-streams', protect, createLiveStream);
router.get('/:channelKey/live-streams/active', protect, getActiveLiveStream);
router.get(
  '/:channelKey/live-streams/scheduled',
  protect,
  listScheduledLiveStreams
);
router.post(
  '/:channelKey/live-streams/:streamId/start',
  protect,
  startScheduledLiveStream
);
router.post(
  '/:channelKey/live-streams/:streamId/join',
  protect,
  joinLiveStream
);
router.post(
  '/:channelKey/live-streams/:streamId/grants',
  protect,
  issueLiveStreamGrant
);
router.get(
  '/:channelKey/live-streams/:streamId/manifest',
  protect,
  getLiveStreamManifest
);
router.get(
  '/:channelKey/live-streams/:streamId/participants',
  protect,
  listLiveStreamParticipants
);
router.post(
  '/:channelKey/live-streams/:streamId/end',
  protect,
  endLiveStream
);

router.get('/moderation/cases', protect, async (req, res) => {
  try {
    return res.json(await listChannelModerationQueue({
      platformAdminId: req.user._id,
      kind: req.query?.kind,
      status: req.query?.status,
      beforeId: req.query?.beforeId,
      limit: req.query?.limit,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.patch('/moderation/cases/:caseId', protect, async (req, res) => {
  try {
    return res.json(await reviewChannelModerationCase({
      platformAdminId: req.user._id,
      caseId: req.params.caseId,
      status: req.body?.status,
      outcome: req.body?.outcome,
      reason: req.body?.reason,
      expectedVersion: req.body?.expectedVersion,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.delete('/moderation/cases/:caseId', protect, async (req, res) => {
  try {
    return res.json({
      moderationCase: await withdrawChannelCase({
        caseId: req.params.caseId,
        userId: req.user._id,
        expectedVersion: req.body?.expectedVersion,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/moderation/appeals', protect, async (req, res) => {
  try {
    return res.json(await listChannelModerationAppeals({
      platformAdminId: req.user._id,
      status: req.query?.status,
      beforeId: req.query?.beforeId,
      limit: req.query?.limit,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.patch('/moderation/appeals/:appealId', protect, async (req, res) => {
  try {
    return res.json({
      appeal: await reviewChannelModerationAppeal({
        platformAdminId: req.user._id,
        appealId: req.params.appealId,
        status: req.body?.status,
        reason: req.body?.reason,
        expectedVersion: req.body?.expectedVersion,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.patch(
  '/moderation/legal-hold/:targetType/:targetId',
  protect,
  async (req, res) => {
    try {
      return res.json(await setChannelModerationLegalHold({
        platformAdminId: req.user._id,
        targetType: req.params.targetType,
        targetId: req.params.targetId,
        enabled: req.body?.enabled,
        reason: req.body?.reason,
        expectedVersion: req.body?.expectedVersion,
      }));
    } catch (error) {
      return sendError(res, error);
    }
  }
);

router.post('/:channelKey/reports', protect, async (req, res) => {
  try {
    return res.status(201).json({
      moderationCase: await submitChannelReport({
        channelKey: req.params.channelKey,
        submitterUserId: req.user._id,
        subjectType: req.body?.subjectType,
        postNumber: req.body?.postNumber,
        category: req.body?.category,
        details: req.body?.details,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.post('/:channelKey/copyright-claims', protect, async (req, res) => {
  try {
    return res.status(201).json({
      moderationCase: await submitChannelCopyrightClaim({
        channelKey: req.params.channelKey,
        submitterUserId: req.user._id,
        postNumber: req.body?.postNumber,
        rightsType: req.body?.rightsType,
        details: req.body?.details,
        contact: req.body?.contact,
        rightsStatement: req.body?.rightsStatement,
        goodFaithConfirmed: req.body?.goodFaithConfirmed,
        accuracyConfirmed: req.body?.accuracyConfirmed,
        authorityConfirmed: req.body?.authorityConfirmed,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.post(
  '/:channelKey/copyright-claims/:caseId/counter-notice',
  protect,
  async (req, res) => {
    try {
      return res.json({
        moderationCase: await submitCopyrightCounterNotice({
          channelKey: req.params.channelKey,
          caseId: req.params.caseId,
          ownerUserId: req.user._id,
          statement: req.body?.statement,
          expectedVersion: req.body?.expectedVersion,
        }),
      });
    } catch (error) {
      return sendError(res, error);
    }
  }
);

router.post('/:channelKey/appeals', protect, async (req, res) => {
  try {
    return res.status(201).json({
      appeal: await submitChannelModerationAppeal({
        channelKey: req.params.channelKey,
        ownerUserId: req.user._id,
        enforcementActionId: req.body?.enforcementActionId,
        grounds: req.body?.grounds,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:channelKey/analytics', protect, async (req, res) => {
  try {
    return res.json({
      analytics: await getChannelAnalytics({
        channelKey: req.params.channelKey,
        actorUserId: req.user._id,
        from: req.query?.from,
        to: req.query?.to,
        topPostLimit: req.query?.topPostLimit,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/discover/search', async (req, res) => {
  try {
    return res.json(await searchPublicChannels({
      query: req.query?.q,
      beforeId: req.query?.cursor,
      limit: req.query?.limit,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/public/:username', async (req, res) => {
  try {
    return res.json({
      channel: await getPublicChannel({
        username: req.params.username,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.post('/public/:username/join', protect, async (req, res) => {
  try {
    return res.json(await joinPublicChannel({
      username: req.params.username,
      userId: req.user._id,
      message: req.body?.message,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/invite/:token', async (req, res) => {
  try {
    return res.json(await resolveChannelInvite({
      token: req.params.token,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.post('/invite/:token/join', protect, async (req, res) => {
  try {
    return res.json(await joinChannelByInvite({
      token: req.params.token,
      userId: req.user._id,
      message: req.body?.message,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.delete('/join-requests/:requestId', protect, async (req, res) => {
  try {
    return res.json({
      request: await cancelOwnChannelJoinRequest({
        requestId: req.params.requestId,
        userId: req.user._id,
        expectedVersion: req.body?.expectedVersion,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:channelKey', protect, async (req, res) => {
  try {
    return res.json({
      channel: await getChannel({
        channelKey: req.params.channelKey,
        userId: req.user._id,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.patch('/:channelKey/access', protect, async (req, res) => {
  try {
    return res.json({
      access: await updateChannelAccess({
        channelKey: req.params.channelKey,
        actorUserId: req.user._id,
        visibility: req.body?.visibility,
        accessMode: req.body?.accessMode,
        username: req.body?.username,
        contentProtectionEnabled: req.body?.contentProtectionEnabled,
        expectedChannelVersion: req.body?.expectedChannelVersion,
        expectedDiscoveryVersion: req.body?.expectedDiscoveryVersion,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.post('/:channelKey/discussion', protect, async (req, res) => {
  try {
    return res.status(201).json({
      discussion: await linkChannelDiscussionGroup({
        channelKey: req.params.channelKey,
        actorUserId: req.user._id,
        groupId: req.body?.groupId,
        expectedPreviousVersion: req.body?.expectedPreviousVersion,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:channelKey/discussion', protect, async (req, res) => {
  try {
    return res.json({
      discussion: await getChannelDiscussionLink({
        channelKey: req.params.channelKey,
        userId: req.user._id,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.delete('/:channelKey/discussion', protect, async (req, res) => {
  try {
    return res.json({
      discussion: await unlinkChannelDiscussionGroup({
        channelKey: req.params.channelKey,
        actorUserId: req.user._id,
        expectedVersion: req.body?.expectedVersion,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.post('/:channelKey/invites', protect, async (req, res) => {
  try {
    return res.status(201).json(await createChannelInvite({
      channelKey: req.params.channelKey,
      actorUserId: req.user._id,
      name: req.body?.name,
      approvalRequired: req.body?.approvalRequired ?? false,
      expiresInSeconds: req.body?.expiresInSeconds,
      maxUses: req.body?.maxUses,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:channelKey/invites', protect, async (req, res) => {
  try {
    return res.json(await listChannelInvites({
      channelKey: req.params.channelKey,
      actorUserId: req.user._id,
      includeRevoked: req.query?.includeRevoked === 'true',
      beforeId: req.query?.cursor,
      limit: req.query?.limit,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.delete('/:channelKey/invites/:inviteId', protect, async (req, res) => {
  try {
    return res.json({
      invite: await revokeChannelInvite({
        channelKey: req.params.channelKey,
        actorUserId: req.user._id,
        inviteId: req.params.inviteId,
        expectedVersion: req.body?.expectedVersion,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:channelKey/join-requests', protect, async (req, res) => {
  try {
    return res.json(await listChannelJoinRequests({
      channelKey: req.params.channelKey,
      actorUserId: req.user._id,
      status: req.query?.status,
      beforeId: req.query?.cursor,
      limit: req.query?.limit,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.post('/:channelKey/join-requests/:requestId/decision', protect, async (req, res) => {
  try {
    return res.json({
      request: await decideChannelJoinRequest({
        channelKey: req.params.channelKey,
        actorUserId: req.user._id,
        requestId: req.params.requestId,
        decision: req.body?.decision,
        reason: req.body?.reason,
        expectedVersion: req.body?.expectedVersion,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.patch('/:channelKey', protect, async (req, res) => {
  try {
    return res.json({
      channel: await updateChannel({
        channelKey: req.params.channelKey,
        actorUserId: req.user._id,
        title: req.body?.title,
        description: req.body?.description,
        signaturesEnabled: req.body?.signaturesEnabled,
        showAuthorProfiles: req.body?.showAuthorProfiles,
        expectedVersion: req.body?.expectedVersion,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.post('/:channelKey/posts', protect, async (req, res) => {
  try {
    return res.status(201).json(await publishChannelTextPost({
      channelKey: req.params.channelKey,
      actorUserId: req.user._id,
      content: req.body?.content,
      clientMessageId: req.body?.clientMessageId,
      identityMode: req.body?.identityMode,
      silent: req.body?.silent ?? false,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:channelKey/posts', protect, async (req, res) => {
  try {
    return res.json(await listChannelPosts({
      channelKey: req.params.channelKey,
      userId: req.user._id,
      beforePostNumber: req.query?.beforePostNumber,
      limit: req.query?.limit,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.post('/:channelKey/polls', protect, async (req, res) => {
  try {
    return res.status(201).json(await publishChannelPollPost({
      channelKey: req.params.channelKey,
      actorUserId: req.user._id,
      payload: req.body?.payload,
      clientMessageId: req.body?.clientMessageId,
      identityMode: req.body?.identityMode,
      silent: req.body?.silent ?? false,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.post('/:channelKey/media-albums', protect, async (req, res) => {
  try {
    return res.status(201).json(await publishChannelMediaAlbum({
      channelKey: req.params.channelKey,
      actorUserId: req.user._id,
      assetIds: req.body?.assetIds,
      clientMessageId: req.body?.clientMessageId,
      caption: req.body?.caption,
      identityMode: req.body?.identityMode,
      silent: req.body?.silent ?? false,
      allowDownload: req.body?.allowDownload ?? true,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.post('/:channelKey/scheduled-posts', protect, async (req, res) => {
  try {
    return res.status(201).json(await scheduleChannelTextPost({
      channelKey: req.params.channelKey,
      actorUserId: req.user._id,
      content: req.body?.content,
      clientMessageId: req.body?.clientMessageId,
      identityMode: req.body?.identityMode,
      silent: req.body?.silent ?? false,
      scheduledAt: req.body?.scheduledAt,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:channelKey/scheduled-posts', protect, async (req, res) => {
  try {
    return res.json(await listScheduledChannelPosts({
      channelKey: req.params.channelKey,
      actorUserId: req.user._id,
      status: req.query?.status,
      beforeId: req.query?.beforeId,
      limit: req.query?.limit,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.delete('/:channelKey/scheduled-posts/:scheduledPostId', protect, async (req, res) => {
  try {
    return res.json({
      scheduledPost: await cancelScheduledChannelPost({
        channelKey: req.params.channelKey,
        actorUserId: req.user._id,
        scheduledPostId: req.params.scheduledPostId,
        expectedVersion: req.body?.expectedVersion,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:channelKey/posts/:postNumber', protect, async (req, res) => {
  try {
    return res.json({
      post: await getChannelPost({
        channelKey: req.params.channelKey,
        userId: req.user._id,
        postNumber: req.params.postNumber,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.post('/:channelKey/posts/:postNumber/discussion', protect, async (req, res) => {
  try {
    return res.status(201).json({
      thread: await ensureChannelPostDiscussionThread({
        channelKey: req.params.channelKey,
        userId: req.user._id,
        postNumber: req.params.postNumber,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:channelKey/posts/:postNumber/comments', protect, async (req, res) => {
  try {
    return res.json(await listChannelDiscussionComments({
      channelKey: req.params.channelKey,
      userId: req.user._id,
      postNumber: req.params.postNumber,
      beforeSequence: req.query?.beforeSequence,
      limit: req.query?.limit,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.post('/:channelKey/posts/:postNumber/comments', protect, async (req, res) => {
  try {
    return res.status(201).json(await createChannelDiscussionComment({
      channelKey: req.params.channelKey,
      userId: req.user._id,
      postNumber: req.params.postNumber,
      content: req.body?.content,
      replyTo: req.body?.replyTo,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.patch('/:channelKey/posts/:postNumber/comments/:commentId', protect, async (req, res) => {
  try {
    return res.json({
      comment: await editChannelDiscussionComment({
        channelKey: req.params.channelKey,
        userId: req.user._id,
        postNumber: req.params.postNumber,
        commentId: req.params.commentId,
        content: req.body?.content,
        expectedVersion: req.body?.expectedVersion,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.delete('/:channelKey/posts/:postNumber/comments/:commentId', protect, async (req, res) => {
  try {
    return res.json({
      comment: await deleteChannelDiscussionComment({
        channelKey: req.params.channelKey,
        userId: req.user._id,
        postNumber: req.params.postNumber,
        commentId: req.params.commentId,
        expectedVersion: req.body?.expectedVersion,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:channelKey/posts/:postNumber/poll', protect, async (req, res) => {
  try {
    return res.json({
      state: await getChannelPollState({
        channelKey: req.params.channelKey,
        userId: req.user._id,
        postNumber: req.params.postNumber,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.put('/:channelKey/posts/:postNumber/poll', protect, async (req, res) => {
  try {
    return res.json(await voteChannelPoll({
      channelKey: req.params.channelKey,
      userId: req.user._id,
      postNumber: req.params.postNumber,
      optionIndexes: req.body?.optionIndexes,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.patch('/:channelKey/posts/:postNumber', protect, async (req, res) => {
  try {
    return res.json({
      post: await editChannelTextPost({
        channelKey: req.params.channelKey,
        actorUserId: req.user._id,
        postNumber: req.params.postNumber,
        content: req.body?.content,
        expectedVersion: req.body?.expectedVersion,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.delete('/:channelKey/posts/:postNumber', protect, async (req, res) => {
  try {
    return res.json({
      post: await deleteChannelPost({
        channelKey: req.params.channelKey,
        actorUserId: req.user._id,
        postNumber: req.params.postNumber,
        expectedVersion: req.body?.expectedVersion,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.post('/:channelKey/posts/:postNumber/view', protect, async (req, res) => {
  try {
    return res.json(await recordChannelPostView({
      channelKey: req.params.channelKey,
      userId: req.user._id,
      postNumber: req.params.postNumber,
      source: req.body?.source,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:channelKey/posts/:postNumber/engagement', protect, async (req, res) => {
  try {
    return res.json({
      engagement: await getChannelPostEngagement({
        channelKey: req.params.channelKey,
        userId: req.user._id,
        postNumber: req.params.postNumber,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.put('/:channelKey/posts/:postNumber/reaction', protect, async (req, res) => {
  try {
    return res.json(await putChannelPostReaction({
      channelKey: req.params.channelKey,
      userId: req.user._id,
      postNumber: req.params.postNumber,
      emoji: req.body?.emoji,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.delete('/:channelKey/posts/:postNumber/reaction', protect, async (req, res) => {
  try {
    return res.json(await deleteChannelPostReaction({
      channelKey: req.params.channelKey,
      userId: req.user._id,
      postNumber: req.params.postNumber,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:channelKey/subscribers', protect, async (req, res) => {
  try {
    return res.json(await listChannelSubscribers({
      channelKey: req.params.channelKey,
      actorUserId: req.user._id,
      cursor: req.query?.cursor,
      limit: req.query?.limit,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.post('/:channelKey/subscribers', protect, async (req, res) => {
  try {
    return res.status(201).json({
      subscription: await addChannelSubscriber({
        channelKey: req.params.channelKey,
        actorUserId: req.user._id,
        targetUserId: req.body?.userId,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.delete('/:channelKey/subscribers/:userId', protect, requireUserId, async (req, res) => {
  try {
    return res.json({
      subscription: await removeChannelSubscriber({
        channelKey: req.params.channelKey,
        actorUserId: req.user._id,
        targetUserId: req.params.userId,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.delete('/:channelKey/subscription', protect, async (req, res) => {
  try {
    return res.json({
      subscription: await leaveChannel({
        channelKey: req.params.channelKey,
        userId: req.user._id,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:channelKey/administrators', protect, async (req, res) => {
  try {
    return res.json(await listChannelAdministrators({
      channelKey: req.params.channelKey,
      userId: req.user._id,
      cursor: req.query?.cursor,
      limit: req.query?.limit,
    }));
  } catch (error) {
    return sendError(res, error);
  }
});

router.post('/:channelKey/administrators', protect, async (req, res) => {
  try {
    return res.status(201).json({
      administrator: await addChannelAdministrator({
        channelKey: req.params.channelKey,
        actorUserId: req.user._id,
        targetUserId: req.body?.userId,
        template: req.body?.template,
        permissions: req.body?.permissions,
        customTitle: req.body?.customTitle,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.patch(
  '/:channelKey/administrators/:userId',
  protect,
  requireUserId,
  async (req, res) => {
    try {
      return res.json({
        administrator: await updateChannelAdministrator({
          channelKey: req.params.channelKey,
          actorUserId: req.user._id,
          targetUserId: req.params.userId,
          template: req.body?.template,
          permissions: req.body?.permissions,
          customTitle: req.body?.customTitle,
          expectedVersion: req.body?.expectedVersion,
        }),
      });
    } catch (error) {
      return sendError(res, error);
    }
  }
);

router.delete(
  '/:channelKey/administrators/:userId',
  protect,
  requireUserId,
  async (req, res) => {
    try {
      return res.json({
        administrator: await removeChannelAdministrator({
          channelKey: req.params.channelKey,
          actorUserId: req.user._id,
          targetUserId: req.params.userId,
          expectedVersion: req.body?.expectedVersion,
        }),
      });
    } catch (error) {
      return sendError(res, error);
    }
  }
);

module.exports = router;
