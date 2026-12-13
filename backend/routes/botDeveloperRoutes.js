const express = require('express');
const {
  adminAuth,
  protect,
} = require('../middleware/auth');
const controller = require('../controllers/botDeveloperController');
const governanceController = require('../controllers/botGovernanceController');

const router = express.Router();

router.patch(
  '/admin/:botId/verification',
  adminAuth,
  controller.updateVerification
);
router.patch(
  '/admin/:botId/review',
  adminAuth,
  governanceController.reviewRelease
);
router.get(
  '/admin/reports',
  adminAuth,
  governanceController.listReports
);
router.patch(
  '/admin/reports/:reportId',
  adminAuth,
  governanceController.reviewReport
);

router.use(protect);
router.post('/', controller.createBotAccount);
router.get('/', controller.listBotAccounts);
router.post('/:botId/reports', governanceController.reportBot);
router.get('/:botId', controller.getBotAccount);
router.patch('/:botId', controller.updateBotAccount);
router.post('/:botId/review/submit', governanceController.submitReview);
router.put('/:botId/sandbox-grants', governanceController.putSandboxGrant);
router.get('/:botId/sandbox-grants', governanceController.listSandboxGrants);
router.delete(
  '/:botId/sandbox-grants/:grantId',
  governanceController.revokeSandboxGrant
);
router.get('/:botId/team', controller.listTeam);
router.put('/:botId/team', controller.putTeamMember);
router.delete(
  '/:botId/team/:membershipId',
  controller.removeTeamMember
);
router.post('/:botId/tokens', controller.createToken);
router.get('/:botId/tokens', controller.listTokens);
router.post('/:botId/tokens/:tokenId/rotate', controller.rotateToken);
router.post('/:botId/tokens/:tokenId/revoke', controller.revokeToken);
router.get('/:botId/audit-events', controller.listAuditEvents);
router.put('/:botId/webhook', controller.configureWebhook);
router.get('/:botId/webhook', controller.getWebhook);
router.patch('/:botId/webhook/status', controller.setWebhookStatus);
router.get('/:botId/webhook/logs', controller.listWebhookLogs);
router.post(
  '/:botId/updates/:updateId/requeue',
  controller.requeueDeadUpdate
);

module.exports = router;
