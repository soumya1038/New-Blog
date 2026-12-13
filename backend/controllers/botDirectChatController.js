const {
  listBotDirectMessages,
  resolveBotDeepLink,
  sendUserBotTextMessage,
  startBotDirectChat,
  stopBotDirectChat,
} = require('../services/botDirectChatService');
const { logError } = require('../utils/safeErrorLog');

const handle = handler => async (req, res) => {
  try {
    await handler(req, res);
  } catch (error) {
    logError('[bot-direct-chat] request failed:', error);
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: statusCode >= 500
        ? 'Bot chat request failed'
        : error.message,
      code: error.code || 'BOT_CHAT_REQUEST_FAILED',
    });
  }
};

exports.resolveDeepLink = handle(async (req, res) => {
  const result = await resolveBotDeepLink({
    username: req.params.username,
    userId: req.user._id,
    startParameter: req.query.start,
  });
  res.set('Cache-Control', 'no-store').json({
    success: true,
    ...result,
  });
});

exports.startChat = handle(async (req, res) => {
  const result = await startBotDirectChat({
    username: req.params.username,
    userId: req.user._id,
    startParameter: req.body?.start_parameter,
    clientMessageId: (
      req.body?.client_message_id
      || req.headers['idempotency-key']
    ),
  });
  res.status(result.idempotentReplay ? 200 : 201).json({
    success: true,
    ...result,
  });
});

exports.sendMessage = handle(async (req, res) => {
  const result = await sendUserBotTextMessage({
    chatId: req.params.chatId,
    userId: req.user._id,
    text: req.body?.text,
    clientMessageId: (
      req.body?.client_message_id
      || req.headers['idempotency-key']
    ),
  });
  res.status(result.idempotentReplay ? 200 : 201).json({
    success: true,
    ...result,
  });
});

exports.listMessages = handle(async (req, res) => {
  const result = await listBotDirectMessages({
    chatId: req.params.chatId,
    userId: req.user._id,
    beforeSequence: req.query.before_sequence,
    limit: req.query.limit,
  });
  res.set('Cache-Control', 'no-store').json({
    success: true,
    ...result,
  });
});

exports.stopChat = handle(async (req, res) => {
  const chat = await stopBotDirectChat({
    chatId: req.params.chatId,
    userId: req.user._id,
    expectedVersion: req.body?.expected_version,
  });
  res.json({ success: true, chat });
});
