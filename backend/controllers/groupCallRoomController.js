const { hashDeviceId } = require('../utils/deviceIdentity');
const {
  cancelScheduledVoiceChat,
  createGroupCallRoom,
  endGroupCallRoom,
  getActiveGroupCallRoom,
  issueGroupCallAccessGrant,
  joinGroupCallRoom,
  listGroupCallParticipants,
  listScheduledVoiceChats,
  moderateVoiceChatParticipant,
  setVoiceChatHandRaised,
  scheduleVoiceChat,
  startScheduledVoiceChat,
} = require('../services/groupCallRoomService');
const { logError } = require('../utils/safeErrorLog');
const {
  inviteVoiceChatMembers,
  listMyVoiceChatInvitations,
  respondVoiceChatInvitation,
} = require('../services/groupCallInvitationService');

const deviceHash = req => hashDeviceId(
  req.body?.deviceId || req.get('X-Chat-Device-ID')
);
const sendError = (res, error) => {
  logError('Group call room request error:', error);
  const statusCode = Number(error?.statusCode) || 500;
  return res.status(statusCode).json({
    message: statusCode >= 500 ? 'Group call request failed' : error.message,
    ...(error?.code ? { code: error.code } : {}),
  });
};

exports.createRoom = async (req, res) => {
  try {
    const result = await createGroupCallRoom({
      groupId: req.body?.groupId,
      actorId: req.user._id,
      deviceIdHash: deviceHash(req),
      callType: req.body?.callType,
      mode: req.body?.mode,
      title: req.body?.title,
    });
    return res.status(201).json(result);
  } catch (error) {
    return sendError(res, error);
  }
};

exports.joinRoom = async (req, res) => {
  try {
    const result = await joinGroupCallRoom({
      callId: req.params.callId,
      userId: req.user._id,
      deviceIdHash: deviceHash(req),
    });
    return res.status(result.idempotentReplay ? 200 : 201).json(result);
  } catch (error) {
    return sendError(res, error);
  }
};

exports.issueAccessGrant = async (req, res) => {
  try {
    const result = await issueGroupCallAccessGrant({
      callId: req.params.callId,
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

exports.endRoom = async (req, res) => {
  try {
    return res.json(await endGroupCallRoom({
      callId: req.params.callId,
      actorId: req.user._id,
      expectedVersion: req.body?.expectedVersion,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};

exports.getActiveRoom = async (req, res) => {
  try {
    return res.json({
      room: await getActiveGroupCallRoom({
        groupId: req.params.groupId,
        userId: req.user._id,
      }),
    });
  } catch (error) {
    return sendError(res, error);
  }
};

exports.listParticipants = async (req, res) => {
  try {
    return res.json(await listGroupCallParticipants({
      callId: req.params.callId,
      userId: req.user._id,
      after: req.query?.after,
      limit: req.query?.limit,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};

exports.setHandRaised = async (req, res) => {
  try {
    return res.json(await setVoiceChatHandRaised({
      callId: req.params.callId,
      userId: req.user._id,
      deviceIdHash: deviceHash(req),
      raised: req.body?.raised,
      expectedVersion: req.body?.expectedVersion,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};

exports.moderateParticipant = async (req, res) => {
  try {
    return res.json(await moderateVoiceChatParticipant({
      callId: req.params.callId,
      actorId: req.user._id,
      participantId: req.params.participantId,
      action: req.body?.action,
      expectedVersion: req.body?.expectedVersion,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};

exports.scheduleVoiceChatRoom = async (req, res) => {
  try {
    return res.status(201).json(await scheduleVoiceChat({
      groupId: req.body?.groupId,
      actorId: req.user._id,
      scheduledAt: req.body?.scheduledAt,
      title: req.body?.title,
      maxParticipants: req.body?.maxParticipants,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};

exports.startScheduledVoiceChatRoom = async (req, res) => {
  try {
    return res.json(await startScheduledVoiceChat({
      callId: req.params.callId,
      actorId: req.user._id,
      deviceIdHash: deviceHash(req),
      expectedVersion: req.body?.expectedVersion,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};

exports.cancelScheduledVoiceChatRoom = async (req, res) => {
  try {
    return res.json(await cancelScheduledVoiceChat({
      callId: req.params.callId,
      actorId: req.user._id,
      expectedVersion: req.body?.expectedVersion,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};

exports.listScheduledVoiceChatRooms = async (req, res) => {
  try {
    return res.json(await listScheduledVoiceChats({
      groupId: req.params.groupId,
      userId: req.user._id,
      after: req.query?.after,
      limit: req.query?.limit,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};

exports.inviteVoiceChatRoomMembers = async (req, res) => {
  try {
    return res.status(201).json(await inviteVoiceChatMembers({
      callId: req.params.callId,
      actorId: req.user._id,
      inviteeIds: req.body?.inviteeIds,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};

exports.respondToVoiceChatInvitation = async (req, res) => {
  try {
    return res.json(await respondVoiceChatInvitation({
      invitationId: req.params.invitationId,
      userId: req.user._id,
      response: req.body?.response,
      expectedVersion: req.body?.expectedVersion,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};

exports.listMyVoiceChatRoomInvitations = async (req, res) => {
  try {
    return res.json(await listMyVoiceChatInvitations({
      userId: req.user._id,
      after: req.query?.after,
      limit: req.query?.limit,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};
