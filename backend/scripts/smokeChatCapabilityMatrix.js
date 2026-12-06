#!/usr/bin/env node
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const { mkdtemp, rmdir } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const mongoose = require('mongoose');
const Message = require('../models/Message');
const { messageRetentionIndexes, assertMessageRetentionIndexes } = require('../utils/messageRetentionIndexes');

const fixtureUri = 'mongodb://127.0.0.1:27017/lekhon_ci?replicaSet=lekhon_ci_rs&directConnection=true';
const checks = [
  ['retention and media access', 'smokeChatRetentionIntegration.js'],
  ['media cancellation and cleanup races', 'drillChatMediaCleanup.js'],
  ['owner-only Saved Messages attachments', 'smokeSavedMediaIntegration.js'],
  ['policy-aware text forwarding to Saved Messages', 'smokeSavedForwardIntegration.js'],
  ['independent attachment forwarding to Saved Messages, direct chats, groups, and topics', 'smokeSavedMediaCopyIntegration.js'],
  ['group topics', 'smokeGroupTopicIntegration.js'],
  ['forum topic delivery visibility', 'smokeForumTopicVisibilityIntegration.js'],
  ['forum media and pin visibility', 'smokeForumMediaViewsIntegration.js'],
  ['channel discussions', 'smokeChannelDiscussionIntegration.js'],
  ['direct-call state', 'smokeDirectCallFoundationIntegration.js'],
  ['group-call command recovery', 'smokeGroupCallProviderCommandIntegration.js'],
  ['bot actions', 'smokeBotActionIntegration.js'],
];
const extraModels = [
  'ConversationAttention', 'ConversationTopic', 'ConversationTopicDraft', 'ConversationTopicPin', 'ConversationTopicPreference',
  'ConversationGroupPolicy', 'Group', 'GroupAdminAction', 'GroupContentPolicyRule', 'GroupMemberSendState', 'GroupPolicyIncident',
  'GroupServiceEvent', 'ReadCursor', 'MessageRevision', 'Channel', 'ChannelAdministrator', 'ChannelAnalyticsDailyBucket',
  'ChannelDiscussionComment', 'ChannelDiscussionCommentRevision', 'ChannelDiscussionLink', 'ChannelPostDiscussionThread', 'ChannelPostMetric',
  'CallLog', 'DirectCallLeg', 'DirectCallParticipantLease', 'DirectCallSession', 'DirectCallTransition', 'GroupCallProviderCommand',
  'BotAccount', 'BotApiIdempotencyRecord', 'BotAuditEvent', 'BotInstallation', 'BotTeamMember', 'BotTokenCredential', 'BotUpdate', 'BotUpdateSequenceCounter',
];

const run = async () => {
  assert.ok(process.env.NODE_ENV === 'test' && process.env.MONGODB_URI === fixtureUri,
    'Use only the isolated loopback CI replica-set fixture');
  try {
    await mongoose.connect(fixtureUri, { autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 5000 });
    const hello = await mongoose.connection.db.command({ hello: 1 });
    assert.ok(hello.setName === 'lekhon_ci_rs' && hello.isWritablePrimary);
    await Promise.all(extraModels.map(name => require(`../models/${name}`).createIndexes()));
    for (const { key, options } of messageRetentionIndexes) await Message.collection.createIndex(key, options);
    assertMessageRetentionIndexes(await Message.collection.indexes());
  } finally {
    await mongoose.disconnect();
  }

  const cwd = await mkdtemp(path.join(os.tmpdir(), 'lekhon-chat-capabilities-'));
  const env = {
    SystemRoot: process.env.SystemRoot, NODE_ENV: 'test', MONGODB_URI: fixtureUri, DOTENV_CONFIG_QUIET: 'true',
    ENCRYPTION_KEY: randomBytes(32).toString('hex'), JWT_SECRET: randomBytes(32).toString('hex'), JWT_EXPIRE: '1h',
    DEVICE_ID_HASH_SECRET: randomBytes(32).toString('hex'), CHAT_PHASE2_PUSH_ENABLED: 'false', EMAIL_NOTIFY_NEW_MESSAGES: 'false',
  };
  const results = [];
  try {
    for (const [capability, filename] of checks) {
      const started = performance.now();
      const child = spawn(process.execPath, [path.join(__dirname, filename)], {
        cwd, env, windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'], timeout: 90000,
      });
      const [code] = await once(child, 'exit');
      results.push({ capability, passed: code === 0, elapsedMs: Math.round(performance.now() - started) });
      if (code !== 0) break;
    }
  } finally {
    await rmdir(cwd);
  }
  console.log(JSON.stringify({ scope: 'isolated MongoDB, no external delivery', checks: results }));
  if (results.length !== checks.length || results.some(row => !row.passed)) process.exitCode = 1;
};

run().catch(error => {
  console.error('[chat-capability-matrix] Failed:', error.message);
  process.exitCode = 1;
});
