const {
  getBotCallback,
  submitBotCallback,
} = require('../services/botCallbackService');
const { logError } = require('../utils/safeErrorLog');

const handle = handler => async (req, res) => {
  try {
    await handler(req, res);
  } catch (error) {
    logError('[bot-callback] request failed:', error);
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: statusCode >= 500
        ? 'Bot callback request failed'
        : error.message,
      code: error.code || 'BOT_CALLBACK_REQUEST_FAILED',
    });
  }
};

exports.submitCallback = handle(async (req, res) => {
  const result = await submitBotCallback({
    messageId: req.params.messageId,
    actorUserId: req.user._id,
    buttonId: req.body?.button_id,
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

exports.getCallback = handle(async (req, res) => {
  const callback = await getBotCallback({
    callbackQueryId: req.params.callbackQueryId,
    actorUserId: req.user._id,
  });
  res.set('Cache-Control', 'no-store').json({
    success: true,
    callback,
  });
});
