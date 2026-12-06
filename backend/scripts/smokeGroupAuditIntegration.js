#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_AUDIT_ENABLED = 'true';
process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';

const assert = require('assert/strict');
const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Group = require('../models/Group');
const GroupAdminAction = require('../models/GroupAdminAction');
const GroupContentReport = require('../models/GroupContentReport');
const GroupModeratorNote = require('../models/GroupModeratorNote');
const GroupServiceEvent = require('../models/GroupServiceEvent');
const Message = require('../models/Message');
const ReadCursor = require('../models/ReadCursor');
require('../models/User');
const { encrypt } = require('../utils/encryption');
const {
  reconcileNormalizedGroupState,
  runGroupMembershipTransaction,
} = require('../services/groupMembershipFoundationService');
const {
  assignAdminTemplate,
  restrictMember,
} = require('../services/groupModerationService');
const { recordGroupAction } = require('../services/groupActionRecorder');
const {
  addModeratorNote,
  listAdminActions,
  listGroupReports,
  listModeratorNotes,
  listServiceEvents,
  reviewGroupReport,
  submitGroupReport,
  withdrawGroupReport,
} = require('../services/groupAuditService');

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });

  const groupId = new mongoose.Types.ObjectId();
  const ownerId = new mongoose.Types.ObjectId();
  const reporterId = new mongoose.Types.ObjectId();
  const subjectId = new mongoose.Types.ObjectId();
  const adminCandidateId = new mongoose.Types.ObjectId();
  let conversationId = null;
  let messageId = null;

  try {
    await runGroupMembershipTransaction(async session => {
      const group = new Group({
        _id: groupId,
        name: 'Phase 3 audit integration smoke',
        createdBy: ownerId,
        owner: ownerId,
        members: [ownerId, reporterId, subjectId, adminCandidateId],
        admins: [ownerId],
      });
      await group.save({ session });
      const foundation = await reconcileNormalizedGroupState({ groupId, session });
      conversationId = foundation.conversation._id;
      const [message] = await Message.create([{
        sender: subjectId,
        group: groupId,
        conversation: conversationId,
        sequence: 1,
        content: encrypt('confidential integration message'),
        encrypted: true,
        type: 'text',
      }], { session });
      messageId = message._id;
      await Conversation.updateOne(
        { _id: conversationId },
        { $set: { lastSequence: 1 } },
        { session }
      );
    });

    const promoted = await assignAdminTemplate({
      groupId,
      actorUserId: ownerId,
      targetUserId: adminCandidateId,
      templateKey: 'moderator',
      expectedPermissionVersion: 0,
    });
    assert.equal(promoted.role, 'admin');

    const restricted = await restrictMember({
      groupId,
      actorUserId: ownerId,
      targetUserId: subjectId,
      actions: ['sendMessages'],
      durationSeconds: 60,
      reason: 'Confidential integration restriction reason',
      expectedModerationVersion: 0,
    });
    assert.equal(restricted.moderationVersion, 1);

    const memberEvents = await listServiceEvents({
      groupId,
      userId: reporterId,
    });
    assert.ok(memberEvents.some(event => event.type === 'admin_promoted'));
    assert.equal(memberEvents.some(event => event.type === 'member_restricted'), false);
    const adminEvents = await listServiceEvents({
      groupId,
      userId: ownerId,
    });
    assert.ok(adminEvents.some(event => event.type === 'member_restricted'));
    assert.equal(
      adminEvents.some(event => JSON.stringify(event).includes('Confidential integration')),
      false
    );

    const actions = await listAdminActions({
      groupId,
      reviewerUserId: ownerId,
    });
    const restrictionAction = actions.find(action => action.type === 'member_restricted');
    assert.equal(
      restrictionAction.privateReason,
      'Confidential integration restriction reason'
    );
    const rawRestrictionAction = await GroupAdminAction.findById(restrictionAction._id)
      .select('+privateReasonEncrypted')
      .lean();
    assert.notEqual(
      rawRestrictionAction.privateReasonEncrypted,
      'Confidential integration restriction reason'
    );

    const report = await submitGroupReport({
      groupId,
      reporterUserId: reporterId,
      subjectType: 'message',
      subjectId: messageId,
      category: 'harassment',
      details: 'Confidential report details',
    });
    assert.equal(report.status, 'open');
    await assert.rejects(
      () => submitGroupReport({
        groupId,
        reporterUserId: reporterId,
        subjectType: 'message',
        subjectId: messageId,
        category: 'harassment',
        details: 'Duplicate report',
      }),
      error => error.code === 'DUPLICATE_REPORT'
    );
    const rawReport = await GroupContentReport.findById(report._id)
      .select('+detailsEncrypted')
      .lean();
    assert.notEqual(rawReport.detailsEncrypted, 'Confidential report details');
    assert.equal(
      JSON.stringify(rawReport.evidence).includes('confidential integration message'),
      false
    );

    const reportQueue = await listGroupReports({
      groupId,
      reviewerUserId: ownerId,
      status: 'open',
    });
    const listedReport = reportQueue.find(item => String(item._id) === String(report._id));
    assert.equal(listedReport.details, 'Confidential report details');
    await assert.rejects(
      () => listGroupReports({
        groupId,
        reviewerUserId: reporterId,
        status: 'open',
      }),
      error => error.code === 'PERMISSION_DENIED'
    );

    const reviewing = await reviewGroupReport({
      groupId,
      reviewerUserId: ownerId,
      reportId: report._id,
      status: 'reviewing',
      expectedVersion: 0,
    });
    assert.equal(reviewing.status, 'reviewing');
    const resolved = await reviewGroupReport({
      groupId,
      reviewerUserId: ownerId,
      reportId: report._id,
      status: 'resolved',
      reason: 'Confidential resolution',
      expectedVersion: 1,
    });
    assert.equal(resolved.status, 'resolved');
    assert.equal(resolved.version, 2);

    const withdrawable = await submitGroupReport({
      groupId,
      reporterUserId: reporterId,
      subjectType: 'group',
      category: 'spam',
      details: 'Withdrawable synthetic report',
    });
    const withdrawn = await withdrawGroupReport({
      reportId: withdrawable._id,
      reporterUserId: reporterId,
      expectedVersion: 0,
    });
    assert.equal(withdrawn.status, 'withdrawn');

    const note = await addModeratorNote({
      groupId,
      authorUserId: ownerId,
      subjectUserId: subjectId,
      body: 'Confidential moderator note',
    });
    const rawNote = await GroupModeratorNote.findById(note._id)
      .select('+bodyEncrypted')
      .lean();
    assert.notEqual(rawNote.bodyEncrypted, 'Confidential moderator note');
    const notes = await listModeratorNotes({
      groupId,
      reviewerUserId: ownerId,
      subjectUserId: subjectId,
    });
    assert.equal(notes[0].body, 'Confidential moderator note');
    await assert.rejects(
      () => listModeratorNotes({
        groupId,
        reviewerUserId: reporterId,
        subjectUserId: subjectId,
      }),
      error => error.code === 'PERMISSION_DENIED'
    );

    let rollbackActionId = null;
    await assert.rejects(
      () => runGroupMembershipTransaction(async session => {
        const recorded = await recordGroupAction({
          conversationId,
          groupId,
          type: 'member_removed',
          actorUserId: ownerId,
          targetUserId: reporterId,
          session,
        });
        rollbackActionId = recorded.action.actionId;
        throw new Error('intentional audit rollback');
      }),
      /intentional audit rollback/
    );
    assert.ok(rollbackActionId);
    assert.equal(await GroupAdminAction.exists({ actionId: rollbackActionId }), null);

    console.log('group audit integration smoke ok');
  } finally {
    await mongoose.connection.transaction(async session => {
      const conversationIds = conversationId ? [conversationId] : (
        await Conversation.find({ legacyGroup: groupId }).select('_id').session(session).lean()
      ).map(item => item._id);
      await Promise.all([
        GroupServiceEvent.deleteMany({
          conversation: { $in: conversationIds },
        }).session(session),
        GroupAdminAction.deleteMany({
          conversation: { $in: conversationIds },
        }).session(session),
        GroupContentReport.deleteMany({
          conversation: { $in: conversationIds },
        }).session(session),
        GroupModeratorNote.deleteMany({
          conversation: { $in: conversationIds },
        }).session(session),
        Message.deleteMany({ group: groupId }).session(session),
        ConversationMember.deleteMany({
          conversation: { $in: conversationIds },
        }).session(session),
        ReadCursor.deleteMany({
          conversation: { $in: conversationIds },
        }).session(session),
        Conversation.deleteMany({ legacyGroup: groupId }).session(session),
        Group.deleteMany({ _id: groupId }).session(session),
      ]);
    }).catch(() => {});

    const leftovers = await Promise.all([
      Group.exists({ _id: groupId }),
      Conversation.exists({ legacyGroup: groupId }),
      GroupAdminAction.exists({ conversation: conversationId }),
      GroupContentReport.exists({ conversation: conversationId }),
      GroupModeratorNote.exists({ conversation: conversationId }),
      GroupServiceEvent.exists({ conversation: conversationId }),
    ]);
    assert.deepEqual(
      leftovers,
      [null, null, null, null, null, null],
      'audit integration records must be removed'
    );
    await mongoose.disconnect().catch(() => {});
  }
};

run().catch(error => {
  console.error(`[group-audit-integration] ${error.stack || error.message}`);
  process.exitCode = 1;
});
