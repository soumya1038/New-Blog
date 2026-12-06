const express = require('express');
const { protect } = require('../middleware/auth');
const trackActivity = require('../middleware/trackActivity');
const { listOrganization, putConversationPreference, createFolder, updateFolder, deleteFolder } = require('../controllers/chatOrganizationController');

const router = express.Router();
router.get('/', protect, trackActivity, listOrganization);
router.put('/conversations/:conversationId', protect, trackActivity, putConversationPreference);
router.post('/folders', protect, trackActivity, createFolder);
router.patch('/folders/:key', protect, trackActivity, updateFolder);
router.delete('/folders/:key', protect, trackActivity, deleteFolder);

module.exports = router;
