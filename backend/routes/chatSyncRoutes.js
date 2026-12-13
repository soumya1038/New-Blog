const express = require('express');
const { protect } = require('../middleware/auth');
const {
  acknowledgeSyncCursor,
  getChatSync,
  registerChatDevice,
  updateConversationReadCursor,
} = require('../controllers/chatSyncController');
const { requireChatDeviceManagement, listChatDevices, revokeChatDevice } = require('../controllers/chatDeviceManagementController');

const router = express.Router();
router.get('/', protect, getChatSync);
router.post('/device', protect, registerChatDevice);
router.get('/devices', requireChatDeviceManagement, protect, listChatDevices);
router.delete('/devices/:registrationId', requireChatDeviceManagement, protect, revokeChatDevice);
router.put('/cursor', protect, acknowledgeSyncCursor);
router.put('/read', protect, updateConversationReadCursor);

module.exports = router;
