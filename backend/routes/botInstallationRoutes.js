const express = require('express');
const { protect } = require('../middleware/auth');
const controller = require('../controllers/botInstallationController');

const router = express.Router();

router.use(protect);
router.post('/:groupId/bots', controller.installBot);
router.get('/:groupId/bots', controller.listBots);
router.delete(
  '/:groupId/bots/:installationId',
  controller.removeBot
);

module.exports = router;
