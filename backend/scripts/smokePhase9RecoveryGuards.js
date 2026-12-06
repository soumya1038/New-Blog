#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('node:child_process');
const { mongo: { BSON } } = require('mongoose');
const ChatSequenceCounter = require('../models/ChatSequenceCounter');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const DeviceSession = require('../models/DeviceSession');
const SyncEvent = require('../models/SyncEvent');
const { auditRestoredChatCursors } = require('./auditChatRestoreCursors');
const { digest } = require('./drillChatBackupRestore');

const source = fs.readFileSync(
  path.resolve(__dirname, 'drillChatBackupRestore.js'),
  'utf8'
);

assert.match(source, /Synthetic backup\/restore drill is disabled in production/);
assert.match(source, /deleteMany\(entry\.filter\)/);
assert.doesNotMatch(source, /dropDatabase|dropCollection/);
assert.match(source, /insertMany\(documents, \{ ordered: true \}\)/);
assert.match(source, /bson_type_preserving_digest_verified: true/);
assert.match(source, /promoteValues: false/);
assert.match(source, /relationship_counts_verified: true/);
assert.match(source, /provider_backup_restore: false/);
assert.match(source, /external_media_bytes_verified: false/);
assert.match(source, /production_rpo_evidence: false/);
assert.match(source, /production_rto_evidence: false/);
assert.match(source, /snapshot_elapsed_ms/);
assert.match(source, /restore_elapsed_ms/);
assert.match(source, /verification_elapsed_ms/);
assert.match(source, /destructive_gap_elapsed_ms/);

const date = new Date('2020-01-01T00:00:00.000Z');
assert.notEqual(digest([{ _id: 1, value: date }]), digest([{ _id: 1, value: date.toISOString() }]));
assert.notEqual(digest([{ _id: 1, value: new BSON.Int32(9) }]), digest([{ _id: 1, value: BSON.Long.fromNumber(9) }]));
assert.equal(digest([{ _id: 2 }, { _id: 1 }]), digest([{ _id: 1 }, { _id: 2 }]));

const exerciseCursorAudit = async () => {
  const query = (read, method) => {
    const chain = {
      select: fields => { assert.equal(fields, 'value -_id'); return chain; },
      read: preference => { assert.equal(preference, 'primary'); return chain; },
      lean: () => chain,
      maxTimeMS: async budget => { assert.equal(budget, 5000); calls.push(method); return read(); },
    };
    return chain;
  };
  const calls = [];
  let state;
  const reset = overrides => {
    state = { allocator: [120, 120], personal: 120, shared: 119, device: 118, ...overrides };
    calls.length = 0;
  };
  const mocks = [
    [ChatSequenceCounter, 'findOne', filter => query(() => {
      assert.deepEqual(filter, { key: 'account-sync-global' });
      return { value: state.allocator.shift() };
    }, 'allocator')],
    [SyncEvent, 'exists', filter => query(() => {
      if (state.timeout) throw new Error('Synthetic read deadline');
      return state.personal > filter.cursor.$gt ? { _id: 'unreported id' } : null;
    }, 'personal')],
    [ChatOutboxEvent, 'exists', filter => query(() => {
      assert.equal(filter.audienceType, 'active_conversation_members');
      assert.equal(filter.status, 'published');
      assert.equal(filter.syncCursor.$type, 'number');
      return state.shared > filter.syncCursor.$gt ? { _id: 'unreported id' } : null;
    }, 'shared')],
    [DeviceSession, 'exists', filter => query(() => (
      state.device > filter.syncCursor.$gt ? { _id: 'unreported id' } : null
    ), 'acknowledgement')],
  ];
  const originals = mocks.map(([model, method, mock]) => {
    const original = model[method];
    model[method] = mock;
    return () => { model[method] = original; };
  });
  try {
    reset();
    assert.deepEqual(await auditRestoredChatCursors(120), { ready: true, failures: [] });
    assert.deepEqual(calls, ['allocator', 'personal', 'shared', 'acknowledgement', 'allocator']);
    reset({ allocator: [115, 115] });
    assert.deepEqual(await auditRestoredChatCursors(120), {
      ready: false, failures: [
        'allocator_behind_independent_floor', 'allocator_behind_personal_replay',
        'allocator_behind_shared_replay', 'allocator_behind_device_acknowledgement',
      ],
    });
    reset({ personal: 70, shared: 80, device: 90 });
    assert.deepEqual(await auditRestoredChatCursors(130), { ready: false, failures: ['allocator_behind_independent_floor'] });
    reset({ allocator: [120, 121] });
    assert.deepEqual(await auditRestoredChatCursors(120), { ready: false, failures: ['allocator_changed_during_audit'] });
    for (const invalid of [undefined, -1, '120', Number.MAX_SAFE_INTEGER]) {
      reset({ allocator: [invalid] });
      assert.deepEqual(await auditRestoredChatCursors(120), { ready: false, failures: ['allocator_missing_invalid_or_exhausted'] });
      assert.deepEqual(calls, ['allocator']);
    }
    reset();
    await assert.rejects(auditRestoredChatCursors(undefined), /independently recorded/);
    assert.deepEqual(calls, []);
    reset({ timeout: true });
    await assert.rejects(auditRestoredChatCursors(120), /Synthetic read deadline/);
  } finally {
    originals.forEach(restore => restore());
  }

  const auditScript = path.join(__dirname, 'auditChatRestoreCursors.js');
  const invoke = (...args) => spawnSync(process.execPath, [auditScript, ...args], {
    env: { ...process.env, NODE_ENV: 'test', CHAT_RESTORE_AUDIT_MONGODB_URI: '', MONGODB_URI: 'mongodb://127.0.0.1:1/not-used' },
    encoding: 'utf8', timeout: 10000,
  });
  const unconfirmed = invoke('--minimum-cursor=120');
  assert.equal(unconfirmed.status, 1);
  assert.match(unconfirmed.stderr, /confirm-isolated/);
  const unsetUri = invoke('--confirm-isolated', '--minimum-cursor=120');
  assert.equal(unsetUri.status, 1);
  assert.match(unsetUri.stderr, /CHAT_RESTORE_AUDIT_MONGODB_URI/);
  const noFixtureUri = spawnSync(process.execPath, [path.join(__dirname, 'drillChatBackupRestore.js'), '--confirm-isolated'], {
    env: { ...process.env, NODE_ENV: 'test', CHAT_RESTORE_DRILL_MONGODB_URI: '', MONGODB_URI: 'mongodb://127.0.0.1:1/not-used' },
    encoding: 'utf8', timeout: 10000,
  });
  assert.equal(noFixtureUri.status, 1);
  assert.match(noFixtureUri.stderr, /CHAT_RESTORE_DRILL_MONGODB_URI/);
  console.log('phase9 synthetic restore guards and read-only replay cursor audit verified with model fixtures; no restore or database connection performed');
};

exerciseCursorAudit().catch(error => { console.error(error); process.exitCode = 1; });
