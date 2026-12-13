#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED = 'true';
process.env.CHAT_GROUP_CALL_PROVIDER_COMMAND_MAX_ATTEMPTS = '3';
process.env.CHAT_GROUP_CALL_PROVIDER_COMMAND_LEASE_MS = '5000';

const assert = require('assert/strict');
const mongoose = require('mongoose');
const { TrackSource } = require('livekit-server-sdk');
const GroupCallProviderCommand = require('../models/GroupCallProviderCommand');
const {
  executeGroupCallProviderCommand,
  processGroupCallProviderCommandBatch,
} = require('../jobs/groupCallProviderCommandWorker');
const {
  enqueueGroupCallProviderCommand,
} = require('../services/groupCallProviderCommandService');

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });

  const callRoom = new mongoose.Types.ObjectId();
  const participant = new mongoose.Types.ObjectId();
  const providerRoomName = `lk_group_${'2'.repeat(32)}`;
  const providerIdentity = `lkp_${'3'.repeat(32)}`;

  try {
    const update = await enqueueGroupCallProviderCommand({
      type: 'update_permissions',
      callRoom,
      participant,
      providerRoomName,
      providerIdentity,
      permissions: {
        canPublishAudio: true,
        canPublishVideo: false,
        canPublishScreen: true,
      },
      version: 7,
    });
    const replay = await enqueueGroupCallProviderCommand({
      type: 'update_permissions',
      callRoom,
      participant,
      providerRoomName,
      providerIdentity,
      permissions: {
        canPublishAudio: true,
        canPublishVideo: false,
        canPublishScreen: true,
      },
      version: 7,
    });
    assert.equal(String(update._id), String(replay._id));
    assert.equal(await GroupCallProviderCommand.countDocuments({ callRoom }), 1);

    let permissionCall = null;
    await executeGroupCallProviderCommand(
      await GroupCallProviderCommand.findById(update._id)
        .select('+providerRoomName +providerIdentity'),
      {
        updateParticipant: async (...args) => {
          permissionCall = args;
        },
      }
    );
    assert.equal(permissionCall[0], providerRoomName);
    assert.equal(permissionCall[1], providerIdentity);
    assert.deepEqual(
      new Set(permissionCall[2].permission.canPublishSources),
      new Set([
        TrackSource.MICROPHONE,
        TrackSource.SCREEN_SHARE,
        TrackSource.SCREEN_SHARE_AUDIO,
      ])
    );
    assert.equal(permissionCall[2].permission.canPublishData, false);

    const firstAttempt = await processGroupCallProviderCommandBatch({
      limit: 1,
      execute: async () => {
        throw Object.assign(new Error('temporary provider failure'), {
          code: 'PROVIDER_TEMPORARY',
        });
      },
    });
    assert.equal(firstAttempt.retried, 1);
    let persisted = await GroupCallProviderCommand.findById(update._id).lean();
    assert.equal(persisted.status, 'retry');
    assert.equal(persisted.attempts, 1);
    assert.equal(persisted.lastErrorCode, 'PROVIDER_TEMPORARY');
    await GroupCallProviderCommand.updateOne(
      { _id: update._id },
      { $set: { nextAttemptAt: new Date(0) } }
    );
    const secondAttempt = await processGroupCallProviderCommandBatch({
      limit: 1,
      execute: async () => {},
    });
    assert.equal(secondAttempt.completed, 1);
    persisted = await GroupCallProviderCommand.findById(update._id).lean();
    assert.equal(persisted.status, 'completed');
    assert.equal(persisted.attempts, 2);
    assert.ok(persisted.completedAt);

    const remove = await enqueueGroupCallProviderCommand({
      type: 'remove_participant',
      callRoom,
      participant,
      providerRoomName,
      providerIdentity,
      version: 8,
    });
    let concurrentExecutions = 0;
    const executeOnce = async () => {
      concurrentExecutions += 1;
      await new Promise(resolve => setTimeout(resolve, 25));
    };
    await Promise.all([
      processGroupCallProviderCommandBatch({ limit: 1, execute: executeOnce }),
      processGroupCallProviderCommandBatch({ limit: 1, execute: executeOnce }),
    ]);
    assert.equal(concurrentExecutions, 1);
    assert.equal(
      (await GroupCallProviderCommand.findById(remove._id).lean()).status,
      'completed'
    );

    const end = await enqueueGroupCallProviderCommand({
      type: 'end_room',
      callRoom,
      providerRoomName,
      version: 9,
    });
    const notFoundIsIdempotent = await processGroupCallProviderCommandBatch({
      limit: 1,
      execute: async () => {
        throw Object.assign(new Error('already gone'), { statusCode: 404 });
      },
    });
    assert.equal(notFoundIsIdempotent.completed, 1);
    assert.equal(
      (await GroupCallProviderCommand.findById(end._id).lean()).status,
      'completed'
    );
    assert.equal(
      (await GroupCallProviderCommand.findById(end._id).lean()).completionReason,
      'provider_not_found'
    );

    const stale = await enqueueGroupCallProviderCommand({
      type: 'update_permissions',
      callRoom,
      participant,
      providerRoomName,
      providerIdentity,
      permissions: { canPublishAudio: true },
      version: 10,
    });
    const current = await enqueueGroupCallProviderCommand({
      type: 'update_permissions',
      callRoom,
      participant,
      providerRoomName,
      providerIdentity,
      permissions: { canPublishAudio: false },
      version: 11,
    });
    let supersessionExecutions = 0;
    const supersession = await processGroupCallProviderCommandBatch({
      limit: 2,
      execute: async () => {
        supersessionExecutions += 1;
      },
    });
    assert.equal(supersession.completed, 2);
    assert.equal(supersessionExecutions, 1);
    assert.equal(
      (await GroupCallProviderCommand.findById(stale._id).lean()).completionReason,
      'superseded'
    );
    assert.equal(
      (await GroupCallProviderCommand.findById(current._id).lean()).completionReason,
      'applied'
    );

    console.log('provider-command durable dedupe, hidden targets, least-privilege projection, retry, atomic multi-worker claim, stale supersession and idempotent not-found integration smoke ok');
  } finally {
    await GroupCallProviderCommand.deleteMany({ callRoom });
  }
};

run()
  .catch(error => {
    console.error(`[group-call-provider-command-smoke] ${error.stack || error.message}`);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect().catch(() => {}));
