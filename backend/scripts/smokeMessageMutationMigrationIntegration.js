#!/usr/bin/env node

const assert = require('assert/strict');
const crypto = require('crypto');
const path = require('path');
const { execFileSync } = require('child_process');
const mongoose = require('mongoose');

process.env.CHAT_NORMALIZED_MUTATIONS_DUAL_WRITE = 'true';

const User = require('../models/User');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Message = require('../models/Message');
const MessageReaction = require('../models/MessageReaction');
const ConversationPin = require('../models/ConversationPin');
const { encrypt } = require('../utils/encryption');
const { addReaction, pinMessage } = require('../controllers/messageController');

const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
const scope = { users: [], conversation: null };
const fixtureUri = 'mongodb://127.0.0.1:27017/lekhon_ci?replicaSet=lekhon_ci_rs&directConnection=true';

const migration = (args, withEvidence = false) => execFileSync(
  process.execPath,
  withEvidence
    ? [path.join(__dirname, 'runChatMigrationWithEvidence.js'), '--script=migrateLegacyMessageMutations.js', '--allow-execute', '--confirm-chat-migration-runner', ...args]
    : [path.join(__dirname, 'migrateLegacyMessageMutations.js'), ...args],
  { cwd: path.resolve(__dirname, '..'), env: { ...process.env, DOTENV_CONFIG_QUIET: 'true' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000 }
);

const cleanup = async () => {
  if (scope.conversation) {
    await Promise.all([
      MessageReaction.deleteMany({ conversation: scope.conversation }),
      ConversationPin.deleteMany({ conversation: scope.conversation }),
    ]);
    await Message.deleteMany({ conversation: scope.conversation });
    await ConversationMember.deleteMany({ conversation: scope.conversation });
    await Conversation.deleteOne({ _id: scope.conversation });
  }
  if (scope.users.length) await User.deleteMany({ _id: { $in: scope.users }, username: /^qa_mutmig_/ });
};

const run = async () => {
  assert.ok(process.env.NODE_ENV === 'test' && process.env.MONGODB_URI === fixtureUri,
    'Use only the isolated loopback CI replica-set fixture');
  await mongoose.connect(fixtureUri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000 });
  const hello = await mongoose.connection.db.command({ hello: 1 });
  assert.ok(hello.setName === 'lekhon_ci_rs' && hello.isWritablePrimary);
  const users = await User.create([
    { username: `qa_mutmig_${runId}_a`, password: `Strong-${runId}-Password!A1` },
    { username: `qa_mutmig_${runId}_b`, password: `Strong-${runId}-Password!B2` },
  ]);
  scope.users = users.map(user => user._id);
  const conversation = await Conversation.create({
    type: 'direct', createdBy: users[0]._id, directKey: `qa-mutation-migration:${runId}`, lastSequence: 3,
  });
  scope.conversation = conversation._id;
  await ConversationMember.create([
    { conversation: conversation._id, user: users[0]._id, role: 'owner' },
    { conversation: conversation._id, user: users[1]._id },
  ]);
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
  const [untouched, edited, unknownVersion] = await Message.create([1, 2, 3].map(sequence => ({
    conversation: conversation._id, sequence, clientMessageId: `legacy-mutation:${runId}:${sequence}`,
    sender: users[0]._id, receiver: users[1]._id, type: 'text', content: encrypt('Legacy mutation source'), encrypted: true,
    reactions: [{ user: users[1]._id, emoji: '👍', createdAt: new Date() }],
    pinnedBy: [{ user: users[0]._id, expiresAt }],
  })));

  const conversationArg = `--conversation-id=${conversation._id}`;
  const backfill = () => migration(['--execute', '--confirm-message-mutation-backfill', conversationArg]);
  const executeOutput = backfill();
  assert.match(executeOutput, /Reaction upserts planned: 3/);
  assert.match(executeOutput, /Pin upserts planned: 3/);
  const readNormalized = message => Promise.all([MessageReaction, ConversationPin].map(model => (
    model.findOne({ message: message._id }).select('+migratedFromLegacy').lean()
  )));
  const fresh = await readNormalized(edited);
  assert.ok(fresh.every(row => row.migratedFromLegacy && row.version === 0));
  const invoke = async (handler, user, body) => {
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(result) { return result; } };
    const result = await handler({ user, body, params: { messageId: String(edited._id) } }, res);
    assert.equal(res.statusCode, 200, JSON.stringify(result));
  };
  await invoke(addReaction, users[1], { emoji: '❤️' });
  await invoke(pinMessage, users[0], { duration: 2 });
  const editedRows = await readNormalized(edited);
  assert.equal(editedRows[0].emoji, '❤️');
  assert.ok(editedRows[1].expiresAt > fresh[1].expiresAt);
  assert.ok(editedRows.every(row => row.migratedFromLegacy && row.version === 1));
  backfill();
  assert.deepEqual(await readNormalized(edited), editedRows, 'Repeat backfill must not rewrite user edits or timestamps');
  await Promise.all([MessageReaction, ConversationPin].map(model => (
    model.collection.updateOne({ message: unknownVersion._id }, { $unset: { version: '' } })
  )));
  const unknownRows = await readNormalized(unknownVersion);
  assert.ok(unknownRows.every(row => row.migratedFromLegacy && row.version === undefined));

  const rollback = () => migration(['--rollback', '--confirm-rollback-message-mutations', conversationArg], true);
  const rollbackOutput = rollback();
  assert.match(rollbackOutput, /Rolled back 1 reactions and 1 pins/);
  assert.equal(JSON.parse(rollbackOutput.trim().split(/\r?\n/).at(-1)).mode, 'rollback');
  assert.deepEqual(await readNormalized(untouched), [null, null]);
  assert.deepEqual(await readNormalized(edited), editedRows);
  assert.deepEqual(await readNormalized(unknownVersion), unknownRows);
  assert.match(rollback(), /Rolled back 0 reactions and 0 pins/);
  const legacy = await Message.findById(untouched._id).select('reactions pinnedBy').lean();
  assert.equal(legacy.reactions.length, 1);
  assert.equal(legacy.pinnedBy.length, 1);
  console.log('Reaction and pin rollback removed only untouched copies; live edits, unknown versions and embedded source data survived.');
};

run()
  .catch(error => {
    console.error('[message-mutation-migration-integration] Failed:', error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await cleanup().catch(error => {
      console.error('[message-mutation-migration-integration] Cleanup failed:', error.message);
      process.exitCode = 1;
    });
    await mongoose.disconnect().catch(() => {});
  });
