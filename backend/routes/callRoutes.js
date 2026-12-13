const express = require('express');
const router = express.Router();
const { adminAuth, protect } = require('../middleware/auth');
const {
  acceptDirectCallSession,
  cancelDirectCallSession,
  connectDirectCallSession,
  createCallLog,
  deleteCallLog,
  endDirectCallSession,
  getCallHistory,
  getDirectCallSession,
  getIceServers,
  getTurnStatus,
  reconnectDirectCallSession,
  rejectDirectCallSession,
  updateCallLog,
} = require('../controllers/callController');
const {
  decideReport,
  getQualityAggregate,
  hideHistoryEntry,
  listHistory,
  listReports,
  submitDiagnostics,
  submitReport,
  withdrawReport,
} = require('../controllers/directCallSafetyController');

// Get ICE server configuration for WebRTC
router.get('/ice-servers', protect, getIceServers);
router.get('/ice-servers/status', adminAuth, getTurnStatus);

// Get call history with specific user
router.get('/history/:userId', protect, getCallHistory);

// Durable Phase 5 direct-call session state. Initiation is realtime-only because
// the server, not the caller, determines which authenticated device legs ring.
router.get('/v2/sessions/:callId', protect, getDirectCallSession);
router.post('/v2/sessions/:callId/accept', protect, acceptDirectCallSession);
router.post('/v2/sessions/:callId/reject', protect, rejectDirectCallSession);
router.post('/v2/sessions/:callId/cancel', protect, cancelDirectCallSession);
router.post('/v2/sessions/:callId/connected', protect, connectDirectCallSession);
router.post('/v2/sessions/:callId/reconnect', protect, reconnectDirectCallSession);
router.post('/v2/sessions/:callId/end', protect, endDirectCallSession);
router.get('/v2/history', protect, listHistory);
router.delete('/v2/sessions/:callId/history', protect, hideHistoryEntry);
router.post('/v2/sessions/:callId/reports', protect, submitReport);
router.post('/v2/sessions/:callId/diagnostics', protect, submitDiagnostics);
router.post('/v2/reports/:reportId/withdraw', protect, withdrawReport);
router.get('/v2/moderation/reports', adminAuth, listReports);
router.patch('/v2/moderation/reports/:reportId', adminAuth, decideReport);
router.get('/v2/diagnostics/aggregate', adminAuth, getQualityAggregate);

// Create call log
router.post('/log', protect, createCallLog);

// Update call log
router.put('/log/:callLogId', protect, updateCallLog);

// Delete call log
router.delete('/log/:callLogId', protect, deleteCallLog);

module.exports = router;
