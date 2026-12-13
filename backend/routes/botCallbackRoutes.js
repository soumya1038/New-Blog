const express = require('express');
const { protect } = require('../middleware/auth');
const controller = require('../controllers/botCallbackController');

const router = express.Router();

router.use(protect);
router.post('/messages/:messageId', controller.submitCallback);
router.get('/:callbackQueryId', controller.getCallback);

module.exports = router;
