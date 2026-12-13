const {
  installBotInGroup,
  listGroupBots,
  removeBotFromGroup,
} = require('../services/botInstallationService');
const { logError } = require('../utils/safeErrorLog');

const handle = handler => async (req, res) => {
  try {
    await handler(req, res);
  } catch (error) {
    logError('[bot-installation] request failed:', error);
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: statusCode >= 500 ? 'Bot installation request failed' : error.message,
      code: error.code || 'BOT_INSTALLATION_REQUEST_FAILED',
    });
  }
};

exports.installBot = handle(async (req, res) => {
  const installation = await installBotInGroup({
    groupId: req.params.groupId,
    actorUserId: req.user._id,
    botId: req.body?.botId,
    privacyMode: req.body?.privacyMode,
    permissions: req.body?.permissions,
    expectedVersion: req.body?.expectedVersion ?? null,
  });
  res.status(201).json({ success: true, installation });
});

exports.listBots = handle(async (req, res) => {
  const bots = await listGroupBots({
    groupId: req.params.groupId,
    userId: req.user._id,
  });
  res.json({ success: true, bots });
});

exports.removeBot = handle(async (req, res) => {
  const installation = await removeBotFromGroup({
    groupId: req.params.groupId,
    actorUserId: req.user._id,
    installationId: req.params.installationId,
    expectedVersion: req.body?.expectedVersion,
  });
  res.json({ success: true, installation });
});
