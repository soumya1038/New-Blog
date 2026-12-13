const {
  listBotReportsForReview,
  listBotSandboxGrants,
  putBotSandboxGrant,
  reportBot,
  reviewBotRelease,
  reviewBotReport,
  revokeBotSandboxGrant,
  submitBotReview,
} = require('../services/botGovernanceService');
const { logError } = require('../utils/safeErrorLog');

const handle = handler => async (req, res) => {
  try {
    await handler(req, res);
  } catch (error) {
    logError('[bot-governance] request failed:', error);
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: statusCode >= 500
        ? 'Bot governance request failed'
        : error.message,
      code: error.code || 'BOT_GOVERNANCE_REQUEST_FAILED',
    });
  }
};

exports.putSandboxGrant = handle(async (req, res) => {
  const grant = await putBotSandboxGrant({
    botId: req.params.botId,
    actorUserId: req.user._id,
    targetType: req.body?.target_type,
    targetId: req.body?.target_id,
    durationSeconds: req.body?.duration_seconds,
  });
  res.status(201).json({ success: true, grant });
});

exports.listSandboxGrants = handle(async (req, res) => {
  const result = await listBotSandboxGrants({
    botId: req.params.botId,
    userId: req.user._id,
    cursor: req.query.cursor,
    limit: req.query.limit,
  });
  res.set('Cache-Control', 'no-store').json({
    success: true,
    ...result,
  });
});

exports.revokeSandboxGrant = handle(async (req, res) => {
  const grant = await revokeBotSandboxGrant({
    botId: req.params.botId,
    grantId: req.params.grantId,
    actorUserId: req.user._id,
    expectedVersion: req.body?.expected_version,
  });
  res.json({ success: true, grant });
});

exports.submitReview = handle(async (req, res) => {
  const bot = await submitBotReview({
    botId: req.params.botId,
    userId: req.user._id,
    expectedVersion: req.body?.expected_version,
  });
  res.status(202).json({ success: true, bot });
});

exports.reviewRelease = handle(async (req, res) => {
  const bot = await reviewBotRelease({
    botId: req.params.botId,
    administratorUserId: req.user._id,
    reviewStatus: req.body?.review_status,
    reason: req.body?.reason,
    expectedVersion: req.body?.expected_version,
  });
  res.json({ success: true, bot });
});

exports.reportBot = handle(async (req, res) => {
  const report = await reportBot({
    botId: req.params.botId,
    reporterUserId: req.user._id,
    category: req.body?.category,
    details: req.body?.details,
    conversationId: req.body?.conversation_id,
    messageId: req.body?.message_id,
  });
  res.status(report.idempotent_replay ? 200 : 201).json({
    success: true,
    report,
  });
});

exports.listReports = handle(async (req, res) => {
  const result = await listBotReportsForReview({
    status: req.query.status,
    cursor: req.query.cursor,
    limit: req.query.limit,
  });
  res.set('Cache-Control', 'no-store').json({
    success: true,
    ...result,
  });
});

exports.reviewReport = handle(async (req, res) => {
  const report = await reviewBotReport({
    reportId: req.params.reportId,
    administratorUserId: req.user._id,
    status: req.body?.status,
    resolution: req.body?.resolution,
    expectedVersion: req.body?.expected_version,
    botAction: req.body?.bot_action,
  });
  res.json({ success: true, report });
});
