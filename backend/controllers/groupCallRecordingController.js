const {
  cancelGroupCallRecording,
  getGroupCallRecordingDownload,
  getGroupCallRecordingState,
  requestGroupCallRecording,
  requestGroupCallRecordingDeletion,
  respondToGroupCallRecordingConsent,
  startGroupCallRecording,
  stopGroupCallRecording,
} = require('../services/groupCallRecordingService');
const { logError } = require('../utils/safeErrorLog');

const sendError = (res, error) => {
  logError('Group call recording request error:', error);
  const statusCode = Number(error?.statusCode) || 500;
  return res.status(statusCode).json({
    message: statusCode >= 500
      ? 'Group call recording request failed'
      : error.message,
    ...(error?.code ? { code: error.code } : {}),
  });
};

exports.requestRecording = async (req, res) => {
  try {
    return res.status(201).json(await requestGroupCallRecording({
      callId: req.params.callId,
      actorId: req.user._id,
      expectedRoomVersion: req.body?.expectedRoomVersion,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};

exports.respondToConsent = async (req, res) => {
  try {
    return res.json(await respondToGroupCallRecordingConsent({
      recordingId: req.params.recordingId,
      userId: req.user._id,
      decision: req.body?.decision,
      expectedVersion: req.body?.expectedVersion,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};

exports.startRecording = async (req, res) => {
  try {
    return res.status(202).json(await startGroupCallRecording({
      recordingId: req.params.recordingId,
      actorId: req.user._id,
      expectedVersion: req.body?.expectedVersion,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};

exports.stopRecording = async (req, res) => {
  try {
    return res.status(202).json(await stopGroupCallRecording({
      recordingId: req.params.recordingId,
      actorId: req.user._id,
      expectedVersion: req.body?.expectedVersion,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};

exports.cancelRecording = async (req, res) => {
  try {
    return res.json(await cancelGroupCallRecording({
      recordingId: req.params.recordingId,
      actorId: req.user._id,
      expectedVersion: req.body?.expectedVersion,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};

exports.getRecordingState = async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store, private');
    return res.json(await getGroupCallRecordingState({
      callId: req.params.callId,
      userId: req.user._id,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};

exports.getRecordingDownload = async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store, private');
    res.set('Pragma', 'no-cache');
    return res.json(await getGroupCallRecordingDownload({
      recordingId: req.params.recordingId,
      userId: req.user._id,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};

exports.requestRecordingDeletion = async (req, res) => {
  try {
    return res.status(202).json(await requestGroupCallRecordingDeletion({
      recordingId: req.params.recordingId,
      actorId: req.user._id,
      expectedVersion: req.body?.expectedVersion,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};
