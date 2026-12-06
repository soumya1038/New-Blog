const router = require('express').Router();
const { protect } = require('../middleware/auth');
const { getPushConfiguration, registerPush, unregisterPush, listNotificationPreferences, updateNotificationPreference } = require('../controllers/chatPushController');

router.get('/configuration', protect, getPushConfiguration);
router.put('/subscription', protect, registerPush);
router.delete('/subscription', protect, unregisterPush);
router.get('/preferences', protect, listNotificationPreferences);
router.put('/conversations/:conversationId', protect, updateNotificationPreference);

module.exports = router;
