const express = require('express');
const { protect } = require('../middleware/auth');
const trackActivity = require('../middleware/trackActivity');
const { searchMessages, getJumpContext } = require('../controllers/chatSearchController');
const router = express.Router();
router.get('/', protect, trackActivity, searchMessages);
router.get('/jump/:messageId', protect, trackActivity, getJumpContext);
module.exports = router;
