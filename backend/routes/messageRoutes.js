const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const trackActivity = require('../middleware/trackActivity');
const {
  sendMessage,
  getConversations,
  getMessages,
  editMessage,
  sendRichMessage,
  sendMediaMessages,
  getPollState,
  votePoll,
  updateLiveLocation,
  stopLiveLocation,
  forwardMessages,
  deleteMessage,
  getUnreadCount,
  searchUsers,
  deleteConversation,
  clearChat,
  blockUser,
  unblockUser,
  getBlockedUsers,
  muteUser,
  unmuteUser,
  getMutedUsers,
  markMessagesAsRead,
  addReaction,
  removeReaction,
  updateLastSeen,
  pinMessage,
  unpinMessage,
  getPinnedMessages,
  getGroupMessages,
  sendGroupMessage,
  getDirectDraft,
  putDirectDraft,
  createScheduledMessage,
  listScheduledMessages,
  cancelScheduledMessage,
  sendSavedMessage,
  forwardToSavedMessages,
  getSavedMessages,
  sendSavedMediaMessages,
  sendSavedForwardedMedia,
  sendDirectForwardedMedia,
  sendGroupForwardedMedia,
  sendTopicForwardedMedia,
} = require('../controllers/messageController');

router.post('/', protect, trackActivity, sendMessage);
router.post('/forward', protect, trackActivity, forwardMessages);
router.post('/forward-media', protect, trackActivity, sendDirectForwardedMedia);
router.post('/group/forward-media', protect, trackActivity, sendGroupForwardedMedia);
router.post('/topic/forward-media', protect, trackActivity, sendTopicForwardedMedia);
router.post('/rich', protect, trackActivity, sendRichMessage);
router.post('/media', protect, trackActivity, sendMediaMessages);
router.get('/drafts/direct/:receiverId', protect, trackActivity, getDirectDraft);
router.put('/drafts/direct/:receiverId', protect, trackActivity, putDirectDraft);
router.post('/scheduled', protect, trackActivity, createScheduledMessage);
router.get('/scheduled', protect, trackActivity, listScheduledMessages);
router.delete('/scheduled/:id', protect, trackActivity, cancelScheduledMessage);
router.post('/saved', protect, trackActivity, sendSavedMessage);
router.get('/saved', protect, trackActivity, getSavedMessages);
router.post('/saved/forward', protect, trackActivity, forwardToSavedMessages);
router.post('/saved/media', protect, trackActivity, sendSavedMediaMessages);
router.post('/saved/forward-media', protect, trackActivity, sendSavedForwardedMedia);
router.get('/:id/poll', protect, trackActivity, getPollState);
router.post('/:id/poll-vote', protect, trackActivity, votePoll);
router.patch('/:id/live-location', protect, trackActivity, updateLiveLocation);
router.post('/:id/live-location/stop', protect, trackActivity, stopLiveLocation);
router.get('/conversations', protect, trackActivity, getConversations);
router.get('/unread-count', protect, trackActivity, getUnreadCount);
router.get('/search-users', protect, trackActivity, searchUsers);
router.get('/blocked-users', protect, trackActivity, getBlockedUsers);
router.get('/muted-users', protect, trackActivity, getMutedUsers);
router.get('/:userId', protect, trackActivity, getMessages);
router.patch('/:id', protect, trackActivity, editMessage);
router.delete('/:id', protect, trackActivity, deleteMessage);
router.delete('/conversation/:userId', protect, trackActivity, deleteConversation);
router.delete('/clear/:userId', protect, trackActivity, clearChat);
router.post('/block/:userId', protect, trackActivity, blockUser);
router.post('/unblock/:userId', protect, trackActivity, unblockUser);
router.post('/mute/:userId', protect, trackActivity, muteUser);
router.post('/unmute/:userId', protect, trackActivity, unmuteUser);
router.put('/mark-read/:userId', protect, trackActivity, markMessagesAsRead);
router.post('/reaction/:messageId', protect, trackActivity, addReaction);
router.delete('/reaction/:messageId', protect, trackActivity, removeReaction);
router.put('/last-seen', protect, trackActivity, updateLastSeen);
router.post('/pin/:messageId', protect, trackActivity, pinMessage);
router.post('/unpin/:messageId', protect, trackActivity, unpinMessage);
router.get('/pinned/:userId', protect, trackActivity, getPinnedMessages);
router.get('/group/:groupId', protect, trackActivity, getGroupMessages);
router.post('/group', protect, trackActivity, sendGroupMessage);

module.exports = router;
