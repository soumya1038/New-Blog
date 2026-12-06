const {
  getBotInlineQuery,
  selectBotInlineResult,
  submitBotInlineQuery,
} = require('../services/botInlineQueryService');
const { logError } = require('../utils/safeErrorLog');

const handle = handler => async (req, res) => {
  try {
    await handler(req, res);
  } catch (error) {
    logError('[bot-inline-query] request failed:', error);
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: statusCode >= 500
        ? 'Bot inline request failed'
        : error.message,
      code: error.code || 'BOT_INLINE_REQUEST_FAILED',
    });
  }
};

exports.submitQuery = handle(async (req, res) => {
  const result = await submitBotInlineQuery({
    username: req.body?.bot_username,
    actorUserId: req.user._id,
    contextConversationId: req.body?.context_conversation_id,
    contextTopicKey: req.body?.context_topic_key,
    query: req.body?.query,
    offset: req.body?.offset,
    clientInteractionId: (
      req.body?.client_interaction_id
      || req.headers['idempotency-key']
    ),
  });
  res.status(result.idempotentReplay ? 200 : 202).json({
    success: true,
    ...result,
  });
});

exports.getQuery = handle(async (req, res) => {
  const inlineQuery = await getBotInlineQuery({
    inlineQueryId: req.params.inlineQueryId,
    actorUserId: req.user._id,
  });
  res.set('Cache-Control', 'no-store').json({
    success: true,
    inline_query: inlineQuery,
  });
});

exports.selectResult = handle(async (req, res) => {
  const result = await selectBotInlineResult({
    inlineQueryId: req.params.inlineQueryId,
    actorUserId: req.user._id,
    resultId: req.body?.result_id,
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
