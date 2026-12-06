const express = require('express');
const { protect } = require('../middleware/auth');
const controller = require('../controllers/botDirectChatController');

const router = express.Router();

router.use(protect);
router.get('/resolve/:username', controller.resolveDeepLink);
router.post('/:username/start', controller.startChat);
router.get('/:chatId/messages', controller.listMessages);
router.post('/:chatId/messages', controller.sendMessage);
router.post('/:chatId/stop', controller.stopChat);

module.exports = router;
