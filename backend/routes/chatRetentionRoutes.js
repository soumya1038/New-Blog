const router = require('express').Router();
const { protect } = require('../middleware/auth');
const trackActivity = require('../middleware/trackActivity');
const { getRetention, putRetention } = require('../controllers/chatRetentionController');

router.get('/:conversationId', protect, trackActivity, getRetention);
router.put('/:conversationId', protect, trackActivity, putRetention);

module.exports = router;
