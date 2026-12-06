#!/usr/bin/env node

const mongoose = require('mongoose');
const ChatSequenceCounter = require('../models/ChatSequenceCounter');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const DeviceSession = require('../models/DeviceSession');
const SyncEvent = require('../models/SyncEvent');

const queryMaxTimeMs = 5000;
const allocatorKey = 'account-sync-global';
const validCursor = value => Number.isSafeInteger(value) && value >= 0;
const readAllocator = () => ChatSequenceCounter.findOne({ key: allocatorKey })
  .select('value -_id').read('primary').lean().maxTimeMS(queryMaxTimeMs);
const existsOnPrimary = (model, predicate) => model.exists(predicate).read('primary').maxTimeMS(queryMaxTimeMs);

const auditRestoredChatCursors = async minimumCursor => {
  if (!validCursor(minimumCursor)) throw new Error('An independently recorded minimum replay cursor is required');
  const before = await readAllocator();
  const value = before?.value;
  if (!validCursor(value) || value === Number.MAX_SAFE_INTEGER) {
    return { ready: false, failures: ['allocator_missing_invalid_or_exhausted'] };
  }

  const [personal, shared, acknowledged] = await Promise.all([
    existsOnPrimary(SyncEvent, { cursor: { $gt: value } }),
    existsOnPrimary(ChatOutboxEvent, {
      audienceType: 'active_conversation_members', status: 'published', syncCursor: { $type: 'number', $gt: value },
    }),
    existsOnPrimary(DeviceSession, { syncCursor: { $gt: value } }),
  ]);
  const after = await readAllocator();
  const failures = [];
  if (value < minimumCursor) failures.push('allocator_behind_independent_floor');
  if (personal) failures.push('allocator_behind_personal_replay');
  if (shared) failures.push('allocator_behind_shared_replay');
  if (acknowledged) failures.push('allocator_behind_device_acknowledgement');
  if (after?.value !== value) failures.push('allocator_changed_during_audit');
  return { ready: failures.length === 0, failures };
};

const run = async () => {
  const floorArguments = process.argv.filter(argument => argument.startsWith('--minimum-cursor='));
  const rawFloor = floorArguments[0]?.slice('--minimum-cursor='.length);
  const uri = process.env.CHAT_RESTORE_AUDIT_MONGODB_URI;
  if (process.env.NODE_ENV === 'production' || !process.argv.includes('--confirm-isolated')) {
    console.error('Use only a quiescent isolated restore with read-only credentials and pass --confirm-isolated');
    process.exitCode = 1;
    return;
  }
  if (!uri || floorArguments.length !== 1 || !/^\d{1,16}$/.test(rawFloor) || !validCursor(Number(rawFloor))) {
    console.error('Set CHAT_RESTORE_AUDIT_MONGODB_URI and pass --minimum-cursor=<independent pre-restore cursor>');
    process.exitCode = 1;
    return;
  }

  try {
    await mongoose.connect(uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000, socketTimeoutMS: 8000 });
    const result = await auditRestoredChatCursors(Number(rawFloor));
    console.log(JSON.stringify({
      result: result.ready ? 'restore cursor floor checks passed' : 'restore cursor safety hold',
      failures: result.failures,
      readOnly: true,
      productionDurabilityEvidence: false,
    }));
    if (!result.ready) process.exitCode = 1;
  } catch {
    console.error('Restore cursor checks could not complete; keep the restore on hold');
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect().catch(() => { process.exitCode = 1; });
  }
};

if (require.main === module) run();

module.exports = { auditRestoredChatCursors };
