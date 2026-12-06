const {
  getBotStreamingDraft,
} = require('../services/botStreamingDraftService');
const { logError } = require('../utils/safeErrorLog');

exports.getDraft = async (req, res) => {
  try {
    const draft = await getBotStreamingDraft({
      draftId: req.params.draftId,
      userId: req.user._id,
    });
    return res.set('Cache-Control', 'private, no-store').json({
      success: true,
      draft,
    });
  } catch (error) {
    logError('[bot-streaming-draft] fetch failed:', error);
    const status = error.statusCode || 500;
    return res.status(status).json({
      success: false,
      message: status >= 500
        ? 'Unable to load streaming draft'
        : error.message,
      code: error.code || 'BOT_DRAFT_FETCH_FAILED',
    });
  }
};
