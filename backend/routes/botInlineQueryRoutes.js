const express = require('express');
const { protect } = require('../middleware/auth');
const controller = require('../controllers/botInlineQueryController');

const router = express.Router();

router.use(protect);
router.post('/', controller.submitQuery);
router.get('/:inlineQueryId', controller.getQuery);
router.post('/:inlineQueryId/select', controller.selectResult);

module.exports = router;
