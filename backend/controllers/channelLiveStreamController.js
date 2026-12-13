const { hashDeviceId } = require('../utils/deviceIdentity');
const { logError } = require('../utils/safeErrorLog');
const {
  createChannelLiveStream,
  endChannelLiveStream,
  getActiveChannelLiveStream,
  getChannelLiveStreamManifest,
  issueChannelLiveStreamAccessGrant,
  joinChannelLiveStream,
  listChannelLiveStreamParticipants,
  listScheduledChannelLiveStreams,
  startScheduledChannelLiveStream,
} = require('../services/channelLiveStreamService');

const deviceHash = req => hashDeviceId(
  req.body?.deviceId || req.get('X-Chat-Device-ID')
);
const sendError = (res, error) => {
  const statusCode = Number(error?.statusCode || error?.status) || 500;
  if (statusCode >= 500) {
    logError('[channel-live-stream] request failed:', error);
  }
  return res.status(statusCode).json({
    message: statusCode >= 500 ? 'Channel live-stream request failed' : error.message,
    ...(error?.code ? { code: error.code } : {}),
  });
};

exports.createLiveStream = async (req, res) => {
  try {
    return res.status(201).json(await createChannelLiveStream({
      channelKey: req.params.channelKey,
      actorUserId: req.user._id,
      deviceIdHash: req.body?.scheduledAt ? null : deviceHash(req),
      title: req.body?.title,
      callType: req.body?.callType,
      deliveryMode: req.body?.deliveryMode,
      scheduledAt: req.body?.scheduledAt,
      maxPublishers: req.body?.maxPublishers,
      maxViewers: req.body?.maxViewers,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};

exports.startScheduledLiveStream = async (req, res) => {
  try {
    return res.json(await startScheduledChannelLiveStream({
      channelKey: req.params.channelKey,
      streamId: req.params.streamId,
      actorUserId: req.user._id,
      deviceIdHash: deviceHash(req),
      expectedVersion: req.body?.expectedVersion,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};

exports.joinLiveStream = async (req, res) => {
  try {
    const result = await joinChannelLiveStream({
      channelKey: req.params.channelKey,
      streamId: req.params.streamId,
      userId: req.user._id,
      deviceIdHash: deviceHash(req),
      asPublisher: req.body?.asPublisher === true,
    });
    return res.status(result.idempotentReplay ? 200 : 201).json(result);
  } catch (error) {
    return sendError(res, error);
  }
};

exports.issueLiveStreamGrant = async (req, res) => {
  try {
    const result = await issueChannelLiveStreamAccessGrant({
      channelKey: req.params.channelKey,
      streamId: req.params.streamId,
      userId: req.user._id,
      deviceIdHash: deviceHash(req),
    });
    res.set('Cache-Control', 'no-store, private');
    res.set('Pragma', 'no-cache');
    return res.json(result);
  } catch (error) {
    return sendError(res, error);
  }
};

exports.getLiveStreamManifest = async (req, res) => {
  try {
    const result = await getChannelLiveStreamManifest({
      channelKey: req.params.channelKey,
      streamId: req.params.streamId,
      userId: req.user._id,
    });
    res.set('Cache-Control', 'no-store, private');
    res.set('Pragma', 'no-cache');
    return res.json(result);
  } catch (error) {
    return sendError(res, error);
  }
};

exports.getActiveLiveStream = async (req, res) => {
  try {
    return res.json({
      stream: await getActiveChannelLiveStream({
        channelKey: req.params.channelKey,
        userId: req.user._id,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
};

exports.listScheduledLiveStreams = async (req, res) => {
  try {
    return res.json(await listScheduledChannelLiveStreams({
      channelKey: req.params.channelKey,
      userId: req.user._id,
      after: req.query?.after,
      limit: req.query?.limit,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};

exports.listLiveStreamParticipants = async (req, res) => {
  try {
    return res.json(await listChannelLiveStreamParticipants({
      channelKey: req.params.channelKey,
      streamId: req.params.streamId,
      userId: req.user._id,
      after: req.query?.after,
      limit: req.query?.limit,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};

exports.endLiveStream = async (req, res) => {
  try {
    return res.json(await endChannelLiveStream({
      channelKey: req.params.channelKey,
      streamId: req.params.streamId,
      actorUserId: req.user._id,
      expectedVersion: req.body?.expectedVersion,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};
