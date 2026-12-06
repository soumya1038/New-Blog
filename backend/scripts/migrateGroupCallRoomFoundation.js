#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
const Group = require('../models/Group');
const GroupCall = require('../models/GroupCall');
const GroupCallAccessGrant = require('../models/GroupCallAccessGrant');
const GroupCallInvitation = require('../models/GroupCallInvitation');
const GroupCallModerationAction = require('../models/GroupCallModerationAction');
const GroupCallParticipant = require('../models/GroupCallParticipant');
const GroupCallProviderCommand = require('../models/GroupCallProviderCommand');
const GroupCallProviderEvent = require('../models/GroupCallProviderEvent');
const GroupCallReconciliationState = require('../models/GroupCallReconciliationState');
const GroupCallRecording = require('../models/GroupCallRecording');
const GroupCallRecordingConsent = require('../models/GroupCallRecordingConsent');
const GroupCallRoom = require('../models/GroupCallRoom');
const User = require('../models/User');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-group-call-room-foundation');
const DEVICE_HASH_PATTERN = /^[a-f0-9]{64}$/;
const PROVIDER_IDENTITY_PATTERN = /^lkp_[a-f0-9]{32}$/;
const PROVIDER_ROOM_PATTERN = /^lk_group_[a-f0-9]{32}$/;
const TOKEN_HASH_PATTERN = /^[a-f0-9]{64}$/;

const duplicateCount = async (model, match, groupId) => {
  const rows = await model.aggregate([
    { $match: match },
    { $group: { _id: groupId, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
    { $count: 'count' },
  ]);
  return Number(rows[0]?.count || 0);
};

const runAudit = async () => {
  const now = new Date();
  const report = {
    mode: execute ? 'execute' : 'dry-run',
    roomsScanned: 0,
    participantsScanned: 0,
    grantsScanned: 0,
    providerEventsScanned: 0,
    providerCommandsScanned: 0,
    moderationActionsScanned: 0,
    invitationsScanned: 0,
    reconciliationStatesScanned: 0,
    recordingsScanned: 0,
    recordingConsentsScanned: 0,
    legacyGroupCallsScanned: await GroupCall.countDocuments({}),
    duplicateCallIds: await duplicateCount(GroupCallRoom, {}, '$callId'),
    duplicateProviderRooms: await duplicateCount(GroupCallRoom, {}, '$providerRoomName'),
    duplicateActiveGroupSlots: await duplicateCount(
      GroupCallRoom,
      { activeSlot: 'active' },
      '$group'
    ),
    duplicateParticipantIds: await duplicateCount(
      GroupCallParticipant,
      {},
      '$participantId'
    ),
    duplicateProviderIdentities: await duplicateCount(
      GroupCallParticipant,
      {},
      '$providerIdentity'
    ),
    duplicateParticipantDevices: await duplicateCount(
      GroupCallParticipant,
      {},
      {
        callRoom: '$callRoom',
        user: '$user',
        deviceIdHash: '$deviceIdHash',
      }
    ),
    duplicateActiveParticipants: await duplicateCount(
      GroupCallParticipant,
      { state: 'active' },
      { callRoom: '$callRoom', user: '$user' }
    ),
    duplicateGrantIds: await duplicateCount(GroupCallAccessGrant, {}, '$grantId'),
    duplicateGrantTokenHashes: await duplicateCount(
      GroupCallAccessGrant,
      {},
      '$tokenHash'
    ),
    duplicateProviderEventIds: await duplicateCount(
      GroupCallProviderEvent,
      {},
      '$eventId'
    ),
    duplicateProviderCommandIds: await duplicateCount(
      GroupCallProviderCommand,
      {},
      '$commandId'
    ),
    duplicateProviderCommandDedupeKeys: await duplicateCount(
      GroupCallProviderCommand,
      {},
      '$dedupeKey'
    ),
    duplicateModerationActionIds: await duplicateCount(
      GroupCallModerationAction,
      {},
      '$actionId'
    ),
    duplicateInvitationIds: await duplicateCount(
      GroupCallInvitation,
      {},
      '$invitationId'
    ),
    duplicateRoomInvitees: await duplicateCount(
      GroupCallInvitation,
      {},
      { callRoom: '$callRoom', invitee: '$invitee' }
    ),
    duplicateReconciliationKeys: await duplicateCount(
      GroupCallReconciliationState,
      {},
      '$reconciliationKey'
    ),
    duplicateRecordingIds: await duplicateCount(
      GroupCallRecording,
      {},
      '$recordingId'
    ),
    duplicateActiveRecordings: await duplicateCount(
      GroupCallRecording,
      { activeSlot: 'active' },
      '$callRoom'
    ),
    duplicateRecordingConsentIds: await duplicateCount(
      GroupCallRecordingConsent,
      {},
      '$consentId'
    ),
    duplicateRecordingConsentUsers: await duplicateCount(
      GroupCallRecordingConsent,
      { user: { $type: 'objectId' } },
      { recording: '$recording', user: '$user' }
    ),
    invalidRoomReferences: 0,
    invalidRoomProviderFields: 0,
    invalidRoomStateProjection: 0,
    invalidRoomCounts: 0,
    invalidRoomRetentionReview: 0,
    retentionReviewsDue: await GroupCallRoom.countDocuments({
      retentionReviewAt: { $lte: now },
    }),
    invalidParticipantReferences: 0,
    invalidParticipantDeviceHashes: 0,
    invalidParticipantProviderIdentities: 0,
    invalidParticipantPermissions: 0,
    invalidGrantReferences: 0,
    invalidGrantTokenHashes: 0,
    invalidGrantExpiry: 0,
    invalidProviderEventReferences: 0,
    invalidProviderEventRetentionReview: 0,
    invalidProviderCommandReferences: 0,
    invalidProviderCommandTargets: 0,
    invalidProviderCommandState: 0,
    invalidProviderCommandRetentionReview: 0,
    invalidModerationActionReferences: 0,
    invalidModerationActionRetentionReview: 0,
    invalidInvitationReferences: 0,
    invalidInvitationState: 0,
    invalidInvitationRetentionReview: 0,
    invalidReconciliationState: 0,
    invalidReconciliationRetentionReview: 0,
    invalidRecordingReferences: 0,
    invalidRecordingState: 0,
    invalidRecordingStorage: 0,
    invalidRecordingRetentionReview: 0,
    invalidRecordingConsentReferences: 0,
    invalidRecordingConsentState: 0,
    invalidRecordingConsentRetentionReview: 0,
    migrated: {
      legacyCallsInferred: 0,
      embeddedParticipantsCopied: 0,
      clientRoomNamesTrusted: 0,
      providerTokensCopied: 0,
      recordsDeleted: 0,
    },
  };

  const roomCursor = GroupCallRoom.find({})
    .select('+providerRoomName')
    .sort({ _id: 1 })
    .cursor();
  for await (const room of roomCursor) {
    report.roomsScanned += 1;
    const [group, conversation, creator, activeParticipants] = await Promise.all([
      Group.findById(room.group).lean(),
      Conversation.findOne({
        _id: room.conversation,
        type: 'group',
        legacyGroup: room.group,
      }).lean(),
      room.createdBy ? User.exists({ _id: room.createdBy }) : Promise.resolve(true),
      GroupCallParticipant.find({
        callRoom: room._id,
        state: 'active',
      }).select('role').lean(),
    ]);
    if (!group || !conversation || !creator) report.invalidRoomReferences += 1;
    if (
      room.provider !== 'livekit'
      || !PROVIDER_ROOM_PATTERN.test(room.providerRoomName || '')
    ) {
      report.invalidRoomProviderFields += 1;
    }
    const active = ['active', 'ending'].includes(room.status);
    const scheduled = room.status === 'scheduled';
    if (
      (active && room.activeSlot !== 'active')
      || (!active && room.activeSlot !== null)
      || (scheduled && (!room.scheduledAt || room.startedAt))
      || (room.status === 'ended' && !room.endedAt)
      || (room.status === 'active' && room.endedAt)
    ) {
      report.invalidRoomStateProjection += 1;
    }
    const speakerCount = activeParticipants.filter(item =>
      ['host', 'administrator', 'speaker'].includes(item.role)
    ).length;
    const listenerCount = activeParticipants.filter(item => item.role === 'listener').length;
    if (
      room.participantCount !== activeParticipants.length
      || room.speakerCount !== speakerCount
      || room.listenerCount !== listenerCount
    ) {
      report.invalidRoomCounts += 1;
    }
    if (!(room.retentionReviewAt instanceof Date)) {
      report.invalidRoomRetentionReview += 1;
    }
  }

  const participantCursor = GroupCallParticipant.find({})
    .select('+deviceIdHash +providerIdentity')
    .sort({ _id: 1 })
    .cursor();
  for await (const participant of participantCursor) {
    report.participantsScanned += 1;
    const [room, user] = await Promise.all([
      GroupCallRoom.findById(participant.callRoom).lean(),
      User.exists({ _id: participant.user }),
    ]);
    if (
      !room
      || !user
      || room.callId !== participant.callId
    ) {
      report.invalidParticipantReferences += 1;
    }
    if (!DEVICE_HASH_PATTERN.test(participant.deviceIdHash || '')) {
      report.invalidParticipantDeviceHashes += 1;
    }
    if (!PROVIDER_IDENTITY_PATTERN.test(participant.providerIdentity || '')) {
      report.invalidParticipantProviderIdentities += 1;
    }
    const canSpeak = ['host', 'administrator', 'speaker'].includes(participant.role);
    if (
      participant.canPublishAudio !== canSpeak
      || participant.canPublishScreen !== canSpeak
      || participant.canPublishVideo !== (canSpeak && room?.callType === 'video')
    ) {
      report.invalidParticipantPermissions += 1;
    }
  }

  const grantCursor = GroupCallAccessGrant.find({})
    .select('+tokenHash')
    .sort({ _id: 1 })
    .cursor();
  for await (const grant of grantCursor) {
    report.grantsScanned += 1;
    const [room, participant, user] = await Promise.all([
      GroupCallRoom.findById(grant.callRoom).lean(),
      GroupCallParticipant.findById(grant.participant).lean(),
      User.exists({ _id: grant.user }),
    ]);
    if (
      !room
      || !participant
      || !user
      || String(participant.callRoom) !== String(grant.callRoom)
      || String(participant.user) !== String(grant.user)
      || (participant.role !== grant.role && !grant.revokedAt)
    ) {
      report.invalidGrantReferences += 1;
    }
    if (!TOKEN_HASH_PATTERN.test(grant.tokenHash || '')) {
      report.invalidGrantTokenHashes += 1;
    }
    if (
      !(grant.issuedAt instanceof Date)
      || !(grant.expiresAt instanceof Date)
      || grant.expiresAt <= grant.issuedAt
      || (grant.revokedAt && grant.revokedAt < grant.issuedAt)
    ) {
      report.invalidGrantExpiry += 1;
    }
  }

  const providerEventCursor = GroupCallProviderEvent.find({})
    .sort({ _id: 1 })
    .cursor();
  for await (const providerEvent of providerEventCursor) {
    report.providerEventsScanned += 1;
    const [room, participant] = await Promise.all([
      GroupCallRoom.findById(providerEvent.callRoom).lean(),
      providerEvent.participant
        ? GroupCallParticipant.findById(providerEvent.participant).lean()
        : Promise.resolve(null),
    ]);
    if (
      !room
      || room.callId !== providerEvent.callId
      || (
        providerEvent.participant
        && (!participant || String(participant.callRoom) !== String(providerEvent.callRoom))
      )
    ) {
      report.invalidProviderEventReferences += 1;
    }
    if (!(providerEvent.retentionReviewAt instanceof Date)) {
      report.invalidProviderEventRetentionReview += 1;
    }
  }

  const providerCommandCursor = GroupCallProviderCommand.find({})
    .select('+dedupeKey +providerRoomName +providerIdentity +claimToken')
    .sort({ _id: 1 })
    .cursor();
  for await (const command of providerCommandCursor) {
    report.providerCommandsScanned += 1;
    const [room, participant] = await Promise.all([
      GroupCallRoom.findById(command.callRoom).lean(),
      command.participant
        ? GroupCallParticipant.findById(command.participant).lean()
        : Promise.resolve(null),
    ]);
    if (
      !room
      || (
        command.participant
        && (!participant || String(participant.callRoom) !== String(command.callRoom))
      )
    ) {
      report.invalidProviderCommandReferences += 1;
    }
    const participantTargeted = command.type !== 'end_room';
    if (
      !PROVIDER_ROOM_PATTERN.test(command.providerRoomName || '')
      || (
        participantTargeted
        && !PROVIDER_IDENTITY_PATTERN.test(command.providerIdentity || '')
      )
      || (!participantTargeted && command.providerIdentity)
    ) {
      report.invalidProviderCommandTargets += 1;
    }
    if (
      (command.status === 'processing' && (!command.leaseUntil || !command.claimToken))
      || (command.status !== 'processing' && (command.leaseUntil || command.claimToken))
      || (
        command.status === 'completed'
        && (!command.completedAt || command.completionReason === 'none')
      )
      || (
        command.status !== 'completed'
        && (command.completedAt || command.completionReason !== 'none')
      )
      || !Number.isInteger(command.targetVersion)
    ) {
      report.invalidProviderCommandState += 1;
    }
    if (!(command.retentionReviewAt instanceof Date)) {
      report.invalidProviderCommandRetentionReview += 1;
    }
  }

  const moderationActionCursor = GroupCallModerationAction.find({})
    .select('+actor +targetUser')
    .sort({ _id: 1 })
    .cursor();
  for await (const action of moderationActionCursor) {
    report.moderationActionsScanned += 1;
    const [room, actorExists, targetExists] = await Promise.all([
      GroupCallRoom.findById(action.callRoom).lean(),
      action.actor ? User.exists({ _id: action.actor }) : Promise.resolve(true),
      action.targetUser
        ? User.exists({ _id: action.targetUser })
        : Promise.resolve(true),
    ]);
    if (
      !room
      || room.callId !== action.callId
      || !actorExists
      || !targetExists
    ) {
      report.invalidModerationActionReferences += 1;
    }
    if (!(action.retentionReviewAt instanceof Date)) {
      report.invalidModerationActionRetentionReview += 1;
    }
  }

  const invitationCursor = GroupCallInvitation.find({})
    .select('+invitedBy +reminderClaimToken')
    .sort({ _id: 1 })
    .cursor();
  for await (const invitation of invitationCursor) {
    report.invitationsScanned += 1;
    const [room, inviteeExists, inviterExists] = await Promise.all([
      GroupCallRoom.findById(invitation.callRoom).lean(),
      User.exists({ _id: invitation.invitee }),
      invitation.invitedBy
        ? User.exists({ _id: invitation.invitedBy })
        : Promise.resolve(true),
    ]);
    if (
      !room
      || room.callId !== invitation.callId
      || String(room.conversation) !== String(invitation.conversation)
      || !inviteeExists
      || !inviterExists
    ) {
      report.invalidInvitationReferences += 1;
    }
    if (
      (
        invitation.reminderStatus === 'processing'
        && (!invitation.reminderLeaseUntil || !invitation.reminderClaimToken)
      )
      || (
        invitation.reminderStatus !== 'processing'
        && (invitation.reminderLeaseUntil || invitation.reminderClaimToken)
      )
      || (invitation.reminderStatus === 'sent' && !invitation.reminderSentAt)
      || (invitation.reminderStatus !== 'sent' && invitation.reminderSentAt)
      || (invitation.status === 'declined' && !invitation.respondedAt)
      || (invitation.status === 'accepted' && !invitation.respondedAt)
    ) {
      report.invalidInvitationState += 1;
    }
    if (!(invitation.retentionReviewAt instanceof Date)) {
      report.invalidInvitationRetentionReview += 1;
    }
  }

  const reconciliationCursor = GroupCallReconciliationState.find({})
    .select('+leaseToken')
    .sort({ _id: 1 })
    .cursor();
  for await (const state of reconciliationCursor) {
    report.reconciliationStatesScanned += 1;
    if (
      (
        state.status === 'running'
        && (!state.leaseUntil || !state.leaseToken || !state.lastRunId)
      )
      || (
        state.status !== 'running'
        && (state.leaseUntil || state.leaseToken)
      )
      || (
        state.status === 'succeeded'
        && (!state.lastSuccessfulAt || !state.lastCompletedAt)
      )
      || (
        state.lastResult?.providerContacted === true
        && !state.lastProviderContactAt
      )
    ) {
      report.invalidReconciliationState += 1;
    }
    if (!(state.retentionReviewAt instanceof Date)) {
      report.invalidReconciliationRetentionReview += 1;
    }
  }

  const recordingCursor = GroupCallRecording.find({})
    .select(
      '+requestedBy +providerEgressId +storageObjectKey +operationClaimToken'
    )
    .sort({ _id: 1 })
    .cursor();
  for await (const recording of recordingCursor) {
    report.recordingsScanned += 1;
    const [room, requesterExists, consentCounts] = await Promise.all([
      GroupCallRoom.findById(recording.callRoom).lean(),
      recording.requestedBy
        ? User.exists({ _id: recording.requestedBy })
        : Promise.resolve(true),
      GroupCallRecordingConsent.aggregate([
        { $match: { recording: recording._id } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
    ]);
    if (
      !room
      || room.callId !== recording.callId
      || String(room.conversation) !== String(recording.conversation)
      || !requesterExists
    ) {
      report.invalidRecordingReferences += 1;
    }
    const counts = Object.fromEntries(
      consentCounts.map(item => [item._id, item.count])
    );
    const totalConsents = Object.values(counts)
      .reduce((sum, value) => sum + Number(value || 0), 0);
    const claimActive = Boolean(
      recording.operationClaimToken || recording.operationLeaseUntil
    );
    if (
      totalConsents !== recording.requiredConsentCount
      || recording.approvedConsentCount > recording.requiredConsentCount
      || recording.declinedConsentCount > recording.requiredConsentCount
      || (
        recording.approvedConsentCount + recording.declinedConsentCount
        > recording.requiredConsentCount
      )
      || (recording.operationClaimToken && !recording.operationLeaseUntil)
      || (!recording.operationClaimToken && recording.operationLeaseUntil)
      || (
        claimActive
        && ![
          'start_processing',
          'stop_processing',
          'finalizing',
          'delete_processing',
        ].includes(recording.status)
      )
      || (
        ['stopped', 'cancelled', 'deleted'].includes(recording.status)
        && recording.activeSlot
      )
      || (
        ['consent_pending', 'ready', 'start_pending', 'start_processing',
          'recording', 'stop_pending', 'stop_processing', 'finalizing']
          .includes(recording.status)
        && recording.activeSlot !== 'active'
      )
    ) {
      report.invalidRecordingState += 1;
    }
    if (
      !/^group-call-recordings\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.(?:mp4|ogg)$/
        .test(recording.storageObjectKey)
      || (
        recording.storageStatus === 'available'
        && !['stopped', 'delete_pending', 'delete_processing'].includes(
          recording.status
        )
      )
      || (
        recording.storageStatus === 'deleted'
        && recording.status !== 'deleted'
      )
    ) {
      report.invalidRecordingStorage += 1;
    }
    if (!(recording.retentionReviewAt instanceof Date)) {
      report.invalidRecordingRetentionReview += 1;
    }
  }

  const recordingConsentCursor = GroupCallRecordingConsent.find({})
    .select('+user +participant')
    .sort({ _id: 1 })
    .cursor();
  for await (const consent of recordingConsentCursor) {
    report.recordingConsentsScanned += 1;
    const [recording, room, userExists, participantExists] = await Promise.all([
      GroupCallRecording.findById(consent.recording).lean(),
      GroupCallRoom.findById(consent.callRoom).lean(),
      consent.user
        ? User.exists({ _id: consent.user })
        : Promise.resolve(true),
      consent.participant
        ? GroupCallParticipant.exists({ _id: consent.participant })
        : Promise.resolve(true),
    ]);
    if (
      !recording
      || !room
      || recording.recordingId !== consent.recordingId
      || room.callId !== consent.callId
      || String(recording.callRoom) !== String(consent.callRoom)
      || !userExists
      || !participantExists
    ) {
      report.invalidRecordingConsentReferences += 1;
    }
    if (
      (consent.status === 'pending' && consent.respondedAt)
      || (consent.status !== 'pending' && !consent.respondedAt)
      || (
        recording
        && consent.noticeVersion !== recording.consentVersion
      )
    ) {
      report.invalidRecordingConsentState += 1;
    }
    if (!(consent.retentionReviewAt instanceof Date)) {
      report.invalidRecordingConsentRetentionReview += 1;
    }
  }

  return report;
};

const getBlockerTotal = report => [
  'duplicateCallIds',
  'duplicateProviderRooms',
  'duplicateActiveGroupSlots',
  'duplicateParticipantIds',
  'duplicateProviderIdentities',
  'duplicateParticipantDevices',
  'duplicateActiveParticipants',
  'duplicateGrantIds',
  'duplicateGrantTokenHashes',
  'duplicateProviderEventIds',
  'duplicateProviderCommandIds',
  'duplicateProviderCommandDedupeKeys',
  'duplicateModerationActionIds',
  'duplicateInvitationIds',
  'duplicateRoomInvitees',
  'duplicateReconciliationKeys',
  'duplicateRecordingIds',
  'duplicateActiveRecordings',
  'duplicateRecordingConsentIds',
  'duplicateRecordingConsentUsers',
  'invalidRoomReferences',
  'invalidRoomProviderFields',
  'invalidRoomStateProjection',
  'invalidRoomCounts',
  'invalidRoomRetentionReview',
  'invalidParticipantReferences',
  'invalidParticipantDeviceHashes',
  'invalidParticipantProviderIdentities',
  'invalidParticipantPermissions',
  'invalidGrantReferences',
  'invalidGrantTokenHashes',
  'invalidGrantExpiry',
  'invalidProviderEventReferences',
  'invalidProviderEventRetentionReview',
  'invalidProviderCommandReferences',
  'invalidProviderCommandTargets',
  'invalidProviderCommandState',
  'invalidProviderCommandRetentionReview',
  'invalidModerationActionReferences',
  'invalidModerationActionRetentionReview',
  'invalidInvitationReferences',
  'invalidInvitationState',
  'invalidInvitationRetentionReview',
  'invalidReconciliationState',
  'invalidReconciliationRetentionReview',
  'invalidRecordingReferences',
  'invalidRecordingState',
  'invalidRecordingStorage',
  'invalidRecordingRetentionReview',
  'invalidRecordingConsentReferences',
  'invalidRecordingConsentState',
  'invalidRecordingConsentRetentionReview',
].reduce((sum, key) => sum + Number(report[key] || 0), 0);

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (execute && !confirmed) {
    throw new Error('Execution requires --confirm-group-call-room-foundation');
  }
  if (execute && process.env.CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED === 'true') {
    throw new Error('Disable CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED before execution');
  }

  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const report = await runAudit();
  if (execute && getBlockerTotal(report) > 0) {
    throw new Error('Group call room foundation audit contains blockers; no execution was applied');
  }
  console.log(JSON.stringify(report, null, 2));
  if (!execute) {
    console.log(
      'Dry-run only. Legacy GroupCall rows and client room names are intentionally not trusted or inferred.'
    );
  }
};

run()
  .catch(error => {
    console.error('[migrate-group-call-room-foundation] Failed:', error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect().catch(() => {});
  });
