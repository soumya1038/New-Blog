const express = require('express');
const { protect } = require('../middleware/auth');
const controller = require('../controllers/botStreamingDraftController');

const router = express.Router();

router.use(protect);
router.get('/:draftId', controller.getDraft);

module.exports = router;
