const {
  createBot,
  createBotToken,
  getBot,
  listBotAuditEvents,
  listBotTeam,
  listBotTokens,
  listMyBots,
  putBotTeamMember,
  removeBotTeamMember,
  revokeBotToken,
  rotateBotToken,
  setBotVerification,
  updateBot,
} = require('../services/botFoundationService');
const {
  configureBotWebhook,
  getBotWebhook,
  listBotWebhookLogs,
  requeueDeadBotUpdate,
  setBotWebhookStatus,
} = require('../services/botUpdateService');
const { logError } = require('../utils/safeErrorLog');

const handle = handler => async (req, res) => {
  try {
    await handler(req, res);
  } catch (error) {
    logError('[bot-developer] request failed:', error);
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: statusCode >= 500 ? 'Bot platform request failed' : error.message,
      code: error.code || 'BOT_PLATFORM_REQUEST_FAILED',
    });
  }
};

exports.createBotAccount = handle(async (req, res) => {
  const bot = await createBot({
    ownerUserId: req.user._id,
    username: req.body?.username,
    displayName: req.body?.displayName,
    description: req.body?.description,
    environment: req.body?.environment,
  });
  res.status(201).json({ success: true, bot });
});

exports.listBotAccounts = handle(async (req, res) => {
  const result = await listMyBots({
    userId: req.user._id,
    cursor: req.query.cursor,
    limit: req.query.limit,
  });
  res.json({ success: true, ...result });
});

exports.getBotAccount = handle(async (req, res) => {
  const bot = await getBot({
    botId: req.params.botId,
    userId: req.user._id,
  });
  res.json({ success: true, bot });
});

exports.updateBotAccount = handle(async (req, res) => {
  const bot = await updateBot({
    botId: req.params.botId,
    userId: req.user._id,
    expectedVersion: req.body?.expectedVersion,
    displayName: req.body?.displayName,
    description: req.body?.description,
    privacyMode: req.body?.privacyMode,
    allowedScopes: req.body?.allowedScopes,
    status: req.body?.status,
    reason: req.body?.reason,
  });
  res.json({ success: true, bot });
});

exports.listTeam = handle(async (req, res) => {
  const team = await listBotTeam({
    botId: req.params.botId,
    userId: req.user._id,
  });
  res.json({ success: true, team });
});

exports.putTeamMember = handle(async (req, res) => {
  const membership = await putBotTeamMember({
    botId: req.params.botId,
    actorUserId: req.user._id,
    targetUserId: req.body?.userId,
    role: req.body?.role,
    expectedVersion: req.body?.expectedVersion ?? null,
  });
  res.json({ success: true, membership });
});

exports.removeTeamMember = handle(async (req, res) => {
  const membership = await removeBotTeamMember({
    botId: req.params.botId,
    actorUserId: req.user._id,
    membershipId: req.params.membershipId,
    expectedVersion: req.body?.expectedVersion,
    reason: req.body?.reason,
  });
  res.json({ success: true, membership });
});

exports.createToken = handle(async (req, res) => {
  const token = await createBotToken({
    botId: req.params.botId,
    userId: req.user._id,
    label: req.body?.label,
    scopes: req.body?.scopes,
    ttlDays: req.body?.ttlDays,
  });
  res.status(201).set('Cache-Control', 'no-store').json({
    success: true,
    token,
    notice: 'Store this token now. It will not be shown again.',
  });
});

exports.listTokens = handle(async (req, res) => {
  const tokens = await listBotTokens({
    botId: req.params.botId,
    userId: req.user._id,
  });
  res.set('Cache-Control', 'no-store').json({ success: true, tokens });
});

exports.rotateToken = handle(async (req, res) => {
  const token = await rotateBotToken({
    botId: req.params.botId,
    tokenId: req.params.tokenId,
    userId: req.user._id,
    label: req.body?.label,
    scopes: req.body?.scopes,
    ttlDays: req.body?.ttlDays,
    reason: req.body?.reason,
  });
  res.set('Cache-Control', 'no-store').json({
    success: true,
    token,
    notice: 'The previous token is invalid. Store this token now.',
  });
});

exports.revokeToken = handle(async (req, res) => {
  const token = await revokeBotToken({
    botId: req.params.botId,
    tokenId: req.params.tokenId,
    userId: req.user._id,
    reason: req.body?.reason,
  });
  res.set('Cache-Control', 'no-store').json({ success: true, token });
});

exports.listAuditEvents = handle(async (req, res) => {
  const result = await listBotAuditEvents({
    botId: req.params.botId,
    userId: req.user._id,
    cursor: req.query.cursor,
    limit: req.query.limit,
  });
  res.set('Cache-Control', 'no-store').json({ success: true, ...result });
});

exports.updateVerification = handle(async (req, res) => {
  const bot = await setBotVerification({
    botId: req.params.botId,
    administratorUserId: req.user._id,
    verificationStatus: req.body?.verificationStatus,
    reason: req.body?.reason,
  });
  res.json({ success: true, bot });
});

exports.configureWebhook = handle(async (req, res) => {
  const result = await configureBotWebhook({
    botId: req.params.botId,
    userId: req.user._id,
    url: req.body?.url,
    allowedUpdates: req.body?.allowedUpdates,
    expectedVersion: req.body?.expectedVersion ?? null,
  });
  res.set('Cache-Control', 'no-store').json({
    success: true,
    ...result,
    notice: 'Store the signing secret now. It will not be shown again.',
  });
});

exports.getWebhook = handle(async (req, res) => {
  const webhook = await getBotWebhook({
    botId: req.params.botId,
    userId: req.user._id,
  });
  res.set('Cache-Control', 'no-store').json({ success: true, webhook });
});

exports.setWebhookStatus = handle(async (req, res) => {
  const webhook = await setBotWebhookStatus({
    botId: req.params.botId,
    userId: req.user._id,
    expectedVersion: req.body?.expectedVersion,
    status: req.body?.status,
  });
  res.set('Cache-Control', 'no-store').json({ success: true, webhook });
});

exports.listWebhookLogs = handle(async (req, res) => {
  const result = await listBotWebhookLogs({
    botId: req.params.botId,
    userId: req.user._id,
    cursor: req.query.cursor,
    limit: req.query.limit,
  });
  res.set('Cache-Control', 'no-store').json({ success: true, ...result });
});

exports.requeueDeadUpdate = handle(async (req, res) => {
  const update = await requeueDeadBotUpdate({
    botId: req.params.botId,
    updateId: req.params.updateId,
    userId: req.user._id,
  });
  res.json({ success: true, update });
});
