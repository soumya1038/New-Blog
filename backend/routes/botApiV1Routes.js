const express = require('express');
const {
  requireBotQuota,
  requireBotScopes,
} = require('../middleware/botAuth');
const controller = require('../controllers/botApiV1Controller');
const mediaController = require('../controllers/botMediaController');
const {
  handleBotMediaUpload,
} = require('../middleware/botMediaUpload');
const {
  chatFileUploadLimiter,
} = require('../middleware/uploadLimiters');

const router = express.Router();

const quota = (method, quotaType = 'requests') =>
  requireBotQuota({ method, quotaType });

router.get('/me', requireBotScopes(), quota('get_me'), controller.getMe);
router.get(
  '/updates',
  requireBotScopes('updates:read'),
  quota('get_updates', 'updates'),
  controller.getUpdates
);
router.put(
  '/commands',
  requireBotScopes('commands:manage'),
  quota('set_commands'),
  controller.setCommands
);
router.get(
  '/commands',
  requireBotScopes('commands:manage'),
  quota('get_commands'),
  controller.getCommands
);
router.post(
  '/messages',
  requireBotScopes('messages:write'),
  quota('send_message', 'messages'),
  controller.sendMessage
);
router.post(
  '/answer-callback-query',
  requireBotScopes('callbacks:answer'),
  quota('answer_callback_query', 'updates'),
  controller.answerCallbackQuery
);
router.post(
  '/answer-inline-query',
  requireBotScopes('inline:query'),
  quota('answer_inline_query', 'updates'),
  controller.answerInlineQuery
);
router.post(
  '/polls',
  requireBotScopes('messages:write', 'polls:write'),
  quota('send_poll', 'messages'),
  controller.sendPoll
);
router.post(
  '/polls/:messageId/close',
  requireBotScopes('messages:write', 'polls:write'),
  quota('close_poll', 'messages'),
  controller.closePoll
);
router.post(
  '/media-assets',
  requireBotScopes('messages:write', 'media:write'),
  quota('upload_media', 'messages'),
  chatFileUploadLimiter,
  handleBotMediaUpload,
  mediaController.uploadAsset
);
router.get(
  '/media-assets/:assetId',
  requireBotScopes('messages:write', 'media:write'),
  quota('get_media'),
  mediaController.getAsset
);
router.post(
  '/media-groups',
  requireBotScopes('messages:write', 'media:write'),
  quota('send_media_group', 'messages'),
  controller.sendMediaGroup
);
router.put(
  '/message-drafts/:draftKey',
  requireBotScopes('messages:write'),
  quota('update_message_draft', 'messages'),
  controller.updateMessageDraft
);
router.post(
  '/message-drafts/:draftKey/finalize',
  requireBotScopes('messages:write'),
  quota('finalize_message_draft', 'messages'),
  controller.finalizeMessageDraft
);
router.post(
  '/message-drafts/:draftKey/cancel',
  requireBotScopes('messages:write'),
  quota('cancel_message_draft', 'messages'),
  controller.cancelMessageDraft
);

module.exports = router;
