const {
  decideDirectCallReport,
  getDirectCallQualityAggregate,
  hideDirectCallHistoryEntry,
  listDirectCallHistory,
  listDirectCallReports,
  submitDirectCallDiagnostics,
  submitDirectCallReport,
  withdrawDirectCallReport,
} = require('../services/directCallSafetyService');
const { logError } = require('../utils/safeErrorLog');

const sendError = (res, error) => {
  logError('Direct call safety request error:', error);
  const statusCode = Number(error?.statusCode) || 500;
  return res.status(statusCode).json({
    message: statusCode >= 500 ? 'Direct call safety request failed' : error.message,
    ...(error?.code ? { code: error.code } : {}),
  });
};

exports.listHistory = async (req, res) => {
  try {
    return res.json(await listDirectCallHistory({
      userId: req.user._id,
      peerId: req.query?.peerId,
      cursor: req.query?.cursor,
      limit: req.query?.limit,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};

exports.hideHistoryEntry = async (req, res) => {
  try {
    return res.json(await hideDirectCallHistoryEntry({
      callId: req.params.callId,
      userId: req.user._id,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};

exports.submitReport = async (req, res) => {
  try {
    const result = await submitDirectCallReport({
      callId: req.params.callId,
      reporterId: req.user._id,
      clientReportId: req.body?.clientReportId,
      category: req.body?.category,
      details: req.body?.details,
    });
    return res.status(result.idempotentReplay ? 200 : 201).json(result);
  } catch (error) {
    return sendError(res, error);
  }
};

exports.withdrawReport = async (req, res) => {
  try {
    return res.json(await withdrawDirectCallReport({
      reportId: req.params.reportId,
      reporterId: req.user._id,
      expectedVersion: req.body?.expectedVersion,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};

exports.listReports = async (req, res) => {
  try {
    return res.json(await listDirectCallReports({
      administratorId: req.user._id,
      status: req.query?.status,
      beforeId: req.query?.beforeId,
      limit: req.query?.limit,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};

exports.decideReport = async (req, res) => {
  try {
    return res.json(await decideDirectCallReport({
      reportId: req.params.reportId,
      administratorId: req.user._id,
      status: req.body?.status,
      resolution: req.body?.resolution,
      expectedVersion: req.body?.expectedVersion,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};

exports.submitDiagnostics = async (req, res) => {
  try {
    const result = await submitDirectCallDiagnostics({
      callId: req.params.callId,
      submittedBy: req.user._id,
      clientSubmissionId: req.body?.clientSubmissionId,
      consent: req.body?.consent,
      consentVersion: req.body?.consentVersion,
      metrics: req.body?.metrics,
      note: req.body?.note,
    });
    return res.status(result.idempotentReplay ? 200 : 201).json(result);
  } catch (error) {
    return sendError(res, error);
  }
};

exports.getQualityAggregate = async (req, res) => {
  try {
    return res.json(await getDirectCallQualityAggregate({
      administratorId: req.user._id,
      from: req.query?.from,
      to: req.query?.to,
    }));
  } catch (error) {
    return sendError(res, error);
  }
};
