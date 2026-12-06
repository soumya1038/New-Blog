const {
  processGroupCallProviderEvent,
  verifyLiveKitWebhookPayload,
} = require('../services/groupCallProviderEventService');
const {
  processChannelLiveStreamProviderEvent,
} = require('../services/channelLiveStreamProviderEventService');
const { logError } = require('../utils/safeErrorLog');

exports.receiveLiveKitWebhook = async (req, res) => {
  try {
    const event = await verifyLiveKitWebhookPayload({
      body: req.body,
      authorization: req.get('Authorization'),
    });
    const providerRoomName = String(event?.room?.name || '').trim();
    const result = providerRoomName.startsWith('lk_stream_')
      ? await processChannelLiveStreamProviderEvent({ event })
      : await processGroupCallProviderEvent({ event });
    return res.status(200).json(result);
  } catch (error) {
    logError('LiveKit provider webhook error:', error);
    const statusCode = Number(error?.statusCode) || 500;
    return res.status(statusCode).json({
      message: statusCode >= 500 ? 'LiveKit provider webhook failed' : error.message,
      ...(error?.code ? { code: error.code } : {}),
    });
  }
};
