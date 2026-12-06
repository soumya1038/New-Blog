const express = require('express');
const { protect } = require('../middleware/auth');
const {
  cancelScheduledVoiceChatRoom,
  createRoom,
  endRoom,
  getActiveRoom,
  issueAccessGrant,
  inviteVoiceChatRoomMembers,
  joinRoom,
  listMyVoiceChatRoomInvitations,
  listParticipants,
  listScheduledVoiceChatRooms,
  moderateParticipant,
  respondToVoiceChatInvitation,
  setHandRaised,
  scheduleVoiceChatRoom,
  startScheduledVoiceChatRoom,
} = require('../controllers/groupCallRoomController');
const {
  cancelRecording,
  getRecordingDownload,
  getRecordingState,
  requestRecording,
  requestRecordingDeletion,
  respondToConsent,
  startRecording,
  stopRecording,
} = require('../controllers/groupCallRecordingController');

const router = express.Router();

router.post('/', protect, createRoom);
router.post('/voice-chats/scheduled', protect, scheduleVoiceChatRoom);
router.get(
  '/voice-chats/invitations/mine',
  protect,
  listMyVoiceChatRoomInvitations
);
router.post(
  '/voice-chats/invitations/:invitationId/respond',
  protect,
  respondToVoiceChatInvitation
);
router.get(
  '/voice-chats/scheduled/:groupId',
  protect,
  listScheduledVoiceChatRooms
);
router.get('/active/:groupId', protect, getActiveRoom);
router.post(
  '/recordings/:recordingId/consent',
  protect,
  respondToConsent
);
router.post(
  '/recordings/:recordingId/start',
  protect,
  startRecording
);
router.post(
  '/recordings/:recordingId/stop',
  protect,
  stopRecording
);
router.post(
  '/recordings/:recordingId/cancel',
  protect,
  cancelRecording
);
router.get(
  '/recordings/:recordingId/download',
  protect,
  getRecordingDownload
);
router.post(
  '/recordings/:recordingId/deletion',
  protect,
  requestRecordingDeletion
);
router.post('/:callId/recordings', protect, requestRecording);
router.get('/:callId/recording', protect, getRecordingState);
router.post('/:callId/join', protect, joinRoom);
router.post('/:callId/grants', protect, issueAccessGrant);
router.post('/:callId/invitations', protect, inviteVoiceChatRoomMembers);
router.get('/:callId/participants', protect, listParticipants);
router.post('/:callId/hand', protect, setHandRaised);
router.post('/:callId/start-scheduled', protect, startScheduledVoiceChatRoom);
router.post('/:callId/cancel-scheduled', protect, cancelScheduledVoiceChatRoom);
router.post(
  '/:callId/participants/:participantId/moderate',
  protect,
  moderateParticipant
);
router.post('/:callId/end', protect, endRoom);

module.exports = router;
