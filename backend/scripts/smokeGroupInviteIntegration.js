#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_INVITES_ENABLED = 'true';
process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';

const assert = require('assert/strict');
const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
const ConversationInviteLink = require('../models/ConversationInviteLink');
const ConversationMember = require('../models/ConversationMember');
const Group = require('../models/Group');
const GroupJoinRequest = require('../models/GroupJoinRequest');
const ReadCursor = require('../models/ReadCursor');
require('../models/User');
const {
  reconcileNormalizedGroupState,
  runGroupMembershipTransaction,
} = require('../services/groupMembershipFoundationService');
const { banMember } = require('../services/groupModerationService');
const {
  cancelJoinRequest,
  createInviteLink,
  decideJoinRequest,
  joinViaInviteLink,
  listInviteLinks,
  listJoinRequests,
  previewInviteLink,
  revokeInviteLink,
} = require('../services/groupInviteService');

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });

  const groupId = new mongoose.Types.ObjectId();
  const ownerId = new mongoose.Types.ObjectId();
  const bannedTargetId = new mongoose.Types.ObjectId();
  const directCandidateIds = [
    new mongoose.Types.ObjectId(),
    new mongoose.Types.ObjectId(),
  ];
  const approvalCandidateId = new mongoose.Types.ObjectId();
  const declinedCandidateId = new mongoose.Types.ObjectId();
  const cancelledCandidateId = new mongoose.Types.ObjectId();
  const revokedCandidateId = new mongoose.Types.ObjectId();
  let conversationId = null;

  try {
    await runGroupMembershipTransaction(async session => {
      const group = new Group({
        _id: groupId,
        name: 'Phase 3 invite integration smoke',
        createdBy: ownerId,
        owner: ownerId,
        members: [ownerId, bannedTargetId],
        admins: [ownerId],
      });
      await group.save({ session });
      const foundation = await reconcileNormalizedGroupState({ groupId, session });
      conversationId = foundation.conversation._id;
    });

    const direct = await createInviteLink({
      groupId,
      actorUserId: ownerId,
      name: 'One use concurrency link',
      maxUses: 1,
    });
    assert.match(direct.token, /^lkh_[A-Za-z0-9_-]{43}$/);
    assert.equal(direct.invite.useCount, 0);
    const storedDirect = await ConversationInviteLink.findById(direct.invite.id)
      .select('+tokenHash')
      .lean();
    assert.notEqual(storedDirect.tokenHash, direct.token);
    assert.equal(Object.prototype.hasOwnProperty.call(storedDirect, 'token'), false);

    const preview = await previewInviteLink({
      token: direct.token,
      userId: directCandidateIds[0],
    });
    assert.equal(String(preview.group.id), String(groupId));
    assert.equal(preview.group.alreadyMember, false);

    const concurrent = await Promise.allSettled(
      directCandidateIds.map(userId => joinViaInviteLink({
        token: direct.token,
        userId,
      }))
    );
    const joined = concurrent.filter(result => (
      result.status === 'fulfilled' && result.value.outcome === 'joined'
    ));
    const rejected = concurrent.filter(result => result.status === 'rejected');
    assert.equal(joined.length, 1, 'exactly one capped concurrent join must succeed');
    assert.equal(rejected.length, 1, 'exactly one capped concurrent join must fail');
    assert.ok(['INVITE_UNAVAILABLE', 'MEMBERSHIP_CONFLICT'].includes(rejected[0].reason.code));
    const directAfter = await ConversationInviteLink.findById(direct.invite.id).lean();
    assert.equal(directAfter.useCount, 1);
    const groupAfterDirect = await Group.findById(groupId).select('members').lean();
    assert.equal(
      directCandidateIds.filter(userId => (
        groupAfterDirect.members.some(memberId => String(memberId) === String(userId))
      )).length,
      1
    );

    const approval = await createInviteLink({
      groupId,
      actorUserId: ownerId,
      name: 'Approval queue',
      approvalRequired: true,
      maxUses: 3,
    });
    const pending = await joinViaInviteLink({
      token: approval.token,
      userId: approvalCandidateId,
      message: 'Please approve this synthetic request',
    });
    assert.equal(pending.outcome, 'pending');
    assert.equal(pending.idempotent, false);
    const pendingRetry = await joinViaInviteLink({
      token: approval.token,
      userId: approvalCandidateId,
      message: 'A retry must not replace the original request',
    });
    assert.equal(pendingRetry.outcome, 'pending');
    assert.equal(pendingRetry.idempotent, true);
    assert.equal(String(pendingRetry.request.id), String(pending.request.id));

    const queue = await listJoinRequests({
      groupId,
      actorUserId: ownerId,
      status: 'pending',
    });
    assert.ok(queue.some(request => String(request._id) === String(pending.request.id)));
    const approved = await decideJoinRequest({
      groupId,
      actorUserId: ownerId,
      requestId: pending.request.id,
      decision: 'approved',
      reason: 'Integration approval',
      expectedVersion: 0,
    });
    assert.equal(approved.request.status, 'approved');
    const approvedRetry = await decideJoinRequest({
      groupId,
      actorUserId: ownerId,
      requestId: pending.request.id,
      decision: 'approved',
      expectedVersion: 0,
    });
    assert.equal(approvedRetry.idempotent, true);
    assert.ok(await Group.exists({ _id: groupId, members: approvalCandidateId }));

    const declinedPending = await joinViaInviteLink({
      token: approval.token,
      userId: declinedCandidateId,
    });
    const declined = await decideJoinRequest({
      groupId,
      actorUserId: ownerId,
      requestId: declinedPending.request.id,
      decision: 'declined',
      reason: 'Integration decline',
      expectedVersion: 0,
    });
    assert.equal(declined.request.status, 'declined');
    assert.equal(await Group.exists({ _id: groupId, members: declinedCandidateId }), null);

    const cancelledPending = await joinViaInviteLink({
      token: approval.token,
      userId: cancelledCandidateId,
    });
    const cancelled = await cancelJoinRequest({
      requestId: cancelledPending.request.id,
      userId: cancelledCandidateId,
      expectedVersion: 0,
    });
    assert.equal(cancelled.status, 'cancelled');

    const revocable = await createInviteLink({
      groupId,
      actorUserId: ownerId,
      name: 'Revocation expires pending requests',
      approvalRequired: true,
    });
    const revokedPending = await joinViaInviteLink({
      token: revocable.token,
      userId: revokedCandidateId,
    });
    const revoked = await revokeInviteLink({
      groupId,
      actorUserId: ownerId,
      inviteLinkId: revocable.invite.id,
      expectedVersion: 0,
    });
    assert.equal(revoked.status, 'revoked');
    const expiredRequest = await GroupJoinRequest.findById(revokedPending.request.id).lean();
    assert.equal(expiredRequest.status, 'expired');
    await assert.rejects(
      () => joinViaInviteLink({ token: revocable.token, userId: revokedCandidateId }),
      error => error.code === 'INVITE_UNAVAILABLE'
    );

    const expiring = await createInviteLink({
      groupId,
      actorUserId: ownerId,
      name: 'Forced expiry validation',
    });
    await ConversationInviteLink.updateOne(
      { _id: expiring.invite.id },
      { $set: { expiresAt: new Date(Date.now() - 1_000) } }
    );
    await assert.rejects(
      () => previewInviteLink({ token: expiring.token, userId: revokedCandidateId }),
      error => error.code === 'INVITE_UNAVAILABLE'
    );

    const banned = await banMember({
      groupId,
      actorUserId: ownerId,
      targetUserId: bannedTargetId,
      durationSeconds: null,
      reason: 'Invite ban integration',
      expectedModerationVersion: 0,
    });
    assert.equal(banned.status, 'banned');
    const bannedLink = await createInviteLink({
      groupId,
      actorUserId: ownerId,
      name: 'Ban enforcement',
      maxUses: 2,
    });
    await assert.rejects(
      () => joinViaInviteLink({ token: bannedLink.token, userId: bannedTargetId }),
      error => error.code === 'GROUP_BANNED'
    );
    const bannedLinkAfter = await ConversationInviteLink.findById(bannedLink.invite.id).lean();
    assert.equal(bannedLinkAfter.useCount, 0);

    const inviteList = await listInviteLinks({
      groupId,
      actorUserId: ownerId,
      includeRevoked: true,
    });
    assert.ok(inviteList.length >= 5);
    assert.equal(inviteList.every(item => !item.token && !item.tokenHash), true);

    console.log('group invite integration smoke ok');
  } finally {
    await mongoose.connection.transaction(async session => {
      const conversationIds = conversationId ? [conversationId] : (
        await Conversation.find({ legacyGroup: groupId }).select('_id').session(session).lean()
      ).map(item => item._id);
      await Promise.all([
        GroupJoinRequest.deleteMany({
          conversation: { $in: conversationIds },
        }).session(session),
        ConversationInviteLink.deleteMany({
          conversation: { $in: conversationIds },
        }).session(session),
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
      ConversationInviteLink.exists({ conversation: conversationId }),
      GroupJoinRequest.exists({ conversation: conversationId }),
    ]);
    assert.deepEqual(leftovers, [null, null, null, null], 'invite integration records must be removed');
    await mongoose.disconnect().catch(() => {});
  }
};

run().catch(error => {
  console.error(`[group-invite-integration] ${error.stack || error.message}`);
  process.exitCode = 1;
});
