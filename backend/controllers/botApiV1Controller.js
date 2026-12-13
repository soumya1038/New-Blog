const {
  pollBotUpdates,
} = require('../services/botUpdateService');
const {
  listBotCommandSets,
  setBotCommands,
} = require('../services/botCommandService');
const {
  sendBotTextMessage,
} = require('../services/botActionService');
const {
  answerBotCallback,
} = require('../services/botCallbackService');
const {
  answerBotInlineQuery,
} = require('../services/botInlineQueryService');
const {
  closeBotPoll,
  sendBotPoll,
} = require('../services/botPollService');
const {
  sendBotMediaGroup,
} = require('../services/botMediaService');
const {
  cancelBotStreamingDraft,
  finalizeBotStreamingDraft,
  updateBotStreamingDraft,
} = require('../services/botStreamingDraftService');
const { logError } = require('../utils/safeErrorLog');

const handle = handler => async (req, res) => {
  try {
    await handler(req, res);
  } catch (error) {
    logError('[bot-api-v1] request failed:', error);
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      ok: false,
      error: {
        code: error.code || 'BOT_API_REQUEST_FAILED',
        message: statusCode >= 500 ? 'Bot API request failed' : error.message,
      },
    });
  }
};

exports.getMe = handle(async (req, res) => {
  res.set('Cache-Control', 'no-store').json({
    ok: true,
    result: {
      bot_id: req.bot.botId,
      username: req.bot.username,
      display_name: req.bot.displayName,
      environment: req.bot.environment,
      privacy_mode: req.bot.privacyMode,
      verification_status: req.bot.verificationStatus,
    },
  });
});

exports.getUpdates = handle(async (req, res) => {
  const updates = await pollBotUpdates({
    bot: req.bot,
    offset: req.query.offset,
    limit: req.query.limit,
  });
  res.set('Cache-Control', 'no-store').json({
    ok: true,
    result: updates,
  });
});

exports.setCommands = handle(async (req, res) => {
  const commandSet = await setBotCommands({
    bot: req.bot,
    credential: req.botCredential,
    scope: req.body?.scope,
    commands: req.body?.commands,
    expectedVersion: req.body?.expectedVersion ?? null,
  });
  res.json({ ok: true, result: commandSet });
});

exports.getCommands = handle(async (req, res) => {
  const commandSets = await listBotCommandSets({ bot: req.bot });
  res.set('Cache-Control', 'no-store').json({
    ok: true,
    result: commandSets,
  });
});

exports.sendMessage = handle(async (req, res) => {
  const result = await sendBotTextMessage({
    bot: req.bot,
    credential: req.botCredential,
    idempotencyKey: req.headers['idempotency-key'],
    conversationId: req.body?.conversation_id,
    topicId: req.body?.topic_id,
    text: req.body?.text,
    replyMarkup: req.body?.reply_markup,
  });
  res.status(result.idempotentReplay ? 200 : 201).json({
    ok: true,
    result: result.message,
    idempotent_replay: result.idempotentReplay,
  });
});

exports.answerCallbackQuery = handle(async (req, res) => {
  const result = await answerBotCallback({
    bot: req.bot,
    credential: req.botCredential,
    callbackQueryId: req.body?.callback_query_id,
    text: req.body?.text,
    showAlert: req.body?.show_alert,
  });
  res.json({
    ok: true,
    result: result.callback,
    idempotent_replay: result.idempotentReplay,
  });
});

exports.answerInlineQuery = handle(async (req, res) => {
  const result = await answerBotInlineQuery({
    bot: req.bot,
    credential: req.botCredential,
    inlineQueryId: req.body?.inline_query_id,
    results: req.body?.results,
    nextOffset: req.body?.next_offset,
    cacheTimeSeconds: req.body?.cache_time_seconds ?? 0,
    isPersonal: req.body?.is_personal ?? true,
  });
  res.json({
    ok: true,
    result: result.inlineQuery,
    idempotent_replay: result.idempotentReplay,
  });
});

exports.sendPoll = handle(async (req, res) => {
  const result = await sendBotPoll({
    bot: req.bot,
    credential: req.botCredential,
    idempotencyKey: req.headers['idempotency-key'],
    conversationId: req.body?.conversation_id,
    topicId: req.body?.topic_id,
    poll: req.body?.poll,
  });
  res.status(result.idempotentReplay ? 200 : 201).json({
    ok: true,
    result: result.poll,
    idempotent_replay: result.idempotentReplay,
  });
});

exports.closePoll = handle(async (req, res) => {
  const result = await closeBotPoll({
    bot: req.bot,
    credential: req.botCredential,
    idempotencyKey: req.headers['idempotency-key'],
    messageId: req.params.messageId,
  });
  res.json({
    ok: true,
    result: result.poll,
    idempotent_replay: result.idempotentReplay,
  });
});

exports.sendMediaGroup = handle(async (req, res) => {
  const result = await sendBotMediaGroup({
    bot: req.bot,
    credential: req.botCredential,
    idempotencyKey: req.headers['idempotency-key'],
    conversationId: req.body?.conversation_id,
    topicId: req.body?.topic_id,
    assetIds: req.body?.file_ids,
    caption: req.body?.caption,
  });
  res.status(result.idempotentReplay ? 200 : 201).json({
    ok: true,
    result: {
      action_id: result.action_id,
      media_group_id: result.media_group_id,
      messages: result.messages,
    },
    idempotent_replay: result.idempotentReplay,
  });
});

exports.updateMessageDraft = handle(async (req, res) => {
  const result = await updateBotStreamingDraft({
    bot: req.bot,
    credential: req.botCredential,
    idempotencyKey: req.headers['idempotency-key'],
    developerDraftKey: req.params.draftKey,
    conversationId: req.body?.conversation_id,
    text: req.body?.text,
    expectedVersion: req.body?.expected_version ?? null,
  });
  res.status(result.idempotentReplay ? 200 : 202).json({
    ok: true,
    result: result.draft,
    idempotent_replay: result.idempotentReplay,
  });
});

exports.finalizeMessageDraft = handle(async (req, res) => {
  const result = await finalizeBotStreamingDraft({
    bot: req.bot,
    credential: req.botCredential,
    idempotencyKey: req.headers['idempotency-key'],
    developerDraftKey: req.params.draftKey,
    conversationId: req.body?.conversation_id,
    expectedVersion: req.body?.expected_version,
    text: req.body?.text,
  });
  res.status(result.idempotentReplay ? 200 : 201).json({
    ok: true,
    result: {
      draft: result.draft,
      message: result.message,
    },
    idempotent_replay: result.idempotentReplay,
  });
});

exports.cancelMessageDraft = handle(async (req, res) => {
  const result = await cancelBotStreamingDraft({
    bot: req.bot,
    credential: req.botCredential,
    idempotencyKey: req.headers['idempotency-key'],
    developerDraftKey: req.params.draftKey,
    conversationId: req.body?.conversation_id,
    expectedVersion: req.body?.expected_version,
  });
  res.json({
    ok: true,
    result: result.draft,
    idempotent_replay: result.idempotentReplay,
  });
});
