#!/usr/bin/env node

const assert = require('assert/strict');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const { buildRetentionDueQuery, buildRetentionClaimQuery, cleanupClaimedMessage, runCleanup } = require('../jobs/cleanupExpiredMessages');
const Message = require('../models/Message');
const ChatMediaAsset = require('../models/ChatMediaAsset');
const { cleanupTombstoneMedia, tombstoneMediaDue, pendingTombstoneMedia } = require('../services/messageMediaCleanupService');
const { sanitizeMessageMediaForDelivery } = require('../utils/messageMediaAccess');
const { messageRetentionIndexes, assertMessageRetentionIndexes } = require('../utils/messageRetentionIndexes');
const cloudinary = require('../utils/cloudinary');
const { deleteCloudinaryPublicIdAcrossResourceTypes } = require('../utils/cloudinaryCleanup');
const { getMessageExpiry } = require('../services/orderedMessageCommandService');
const fs = require('fs');

const now = new Date('2026-07-19T00:00:00.000Z');
const cutoff = new Date('2026-06-19T00:00:00.000Z');
const query = buildRetentionDueQuery(now, cutoff);
assert.deepEqual(query.$or[0], {
  conversation: { $type: 'objectId' },
  expiresAt: { $type: 'date', $lte: now },
});
assert.deepEqual(query.$or[1].$and[0], {
  $or: [{ conversation: null }, { conversation: { $exists: false } }],
});
assert.deepEqual(query.$or[1].$and[1], { createdAt: { $lte: cutoff } });
const staleLockCutoff = new Date(now.getTime() - 7200000);
assert.deepEqual(buildRetentionClaimQuery(now, cutoff, staleLockCutoff), {
  $and: [query, { $or: [{ cleanupStartedAt: null }, { cleanupStartedAt: { $lte: staleLockCutoff } }] }],
});

assert.equal(getMessageExpiry({ retention: { mode: 'keep', seconds: null } }), null);
assert.equal(getMessageExpiry({ retention: { mode: 'inherit', seconds: null } }), null);
const before = Date.now();
const expiry = getMessageExpiry({ retention: { mode: 'auto_delete', seconds: 60 } });
assert.ok(expiry instanceof Date);
assert.ok(expiry.getTime() >= before + 59000);
const cleanupSource = fs.readFileSync(require.resolve('../jobs/cleanupExpiredMessages'), 'utf8');
assert.match(cleanupSource, /ChatMediaAsset\.findById/);
assert.match(cleanupSource, /deleteCloudinaryPublicIdAcrossResourceTypes\(claimed\.cloudinaryPublicId, \{ requireConfirmation: true \}\)/);
assert.match(cleanupSource, /ChatMediaAsset\.deleteOne/);
assert.match(cleanupSource, /Message\.find\(tombstoneMediaDue\(\)\)/);
assert.match(cleanupSource, /Message\.find\(buildRetentionClaimQuery\(now, cutoff, staleLockCutoff\)\)/);
assert.match(cleanupSource, /Message\.deleteOne\(\{\s*_id: claimed\._id,\s*cleanupStartedAt: claimTime,\s*\.\.\.buildRetentionDueQuery\(now, cutoff\)/);
assert.doesNotMatch(cleanupSource, /\.\s*(?:createIndex|dropIndex|syncIndexes)\s*\(/);
assert.equal(Message.schema.indexes().some(([keys]) => 'cleanupStartedAt' in keys), false);
assert.equal(tombstoneMediaDue(now).$and[0], pendingTombstoneMedia);
assert.deepEqual(sanitizeMessageMediaForDelivery({ deletedForEveryone: true, mediaAsset: 'private-asset', cloudinaryPublicId: 'private-key' }), {
  deletedForEveryone: true, mediaAsset: null,
});

const usableIndexes = messageRetentionIndexes.map(({ key, options }, index) => ({
  key,
  ...options,
  name: `equivalent-index-${index}`,
}));
assert.doesNotThrow(() => assertMessageRetentionIndexes(usableIndexes));
assert.throws(() => assertMessageRetentionIndexes([
  ...usableIndexes, { key: { expiresAt: 1 }, expireAfterSeconds: 0 },
]), /TTL index bypasses retention policy/);
assert.throws(() => assertMessageRetentionIndexes([
  usableIndexes[0], { ...usableIndexes[1], hidden: true },
]), /prerequisites are missing/);
assert.throws(() => assertMessageRetentionIndexes([
  usableIndexes[0], { ...usableIndexes[1], partialFilterExpression: { expiresAt: { $exists: true } } },
]), /prerequisites are missing/);

const run = async () => {
  process.env.MESSAGE_RETENTION_CLEANUP_ENABLED = 'false';
  assert.deepEqual(await runCleanup(), { skipped: true, cleaned: 0, failed: 0 });

  process.env.MESSAGE_RETENTION_CLEANUP_ENABLED = 'true';
  const listIndexes = Message.collection.indexes;
  const find = Message.find;
  let selectionAttempted = false;
  try {
    Message.collection.indexes = async () => [usableIndexes[0]];
    Message.find = () => {
      selectionAttempted = true;
      throw new Error('Message selection should not run with unusable indexes');
    };
    assert.deepEqual(await runCleanup(), { skipped: false, cleaned: 0, failed: 1 });
    assert.equal(selectionAttempted, false);
  } finally {
    Message.collection.indexes = listIndexes;
    Message.find = find;
  }

  const destroy = cloudinary.uploader.destroy;
  const claim = Message.findOneAndUpdate;
  const update = Message.updateOne;
  const findAsset = ChatMediaAsset.findById;
  const deleteAsset = ChatMediaAsset.deleteOne;
  const confirm = () => deleteCloudinaryPublicIdAcrossResourceTypes('qa/retention-fixture', { requireConfirmation: true });
  try {
    cloudinary.uploader.destroy = async (_id, options) => {
      if (options.resource_type === 'video' && options.type === 'authenticated') throw new Error('Simulated provider outage');
      return { result: 'not found' };
    };
    await assert.rejects(confirm, { code: 'MEDIA_DELETION_UNCONFIRMED' });
    let released = false;
    Message.findOneAndUpdate = () => ({
      select() { return this; },
      async maxTimeMS() { return { _id: 'fixture', cloudinaryPublicId: 'qa/retention-fixture' }; },
    });
    Message.updateOne = (filter, change) => ({
      async maxTimeMS() {
        assert.equal(filter._id, 'fixture');
        assert.ok(filter.cleanupStartedAt instanceof Date);
        assert.deepEqual(change, { $set: { cleanupStartedAt: null } });
        released = true;
      },
    });
    await assert.rejects(
      () => cleanupClaimedMessage({ _id: 'fixture' }, now, cutoff, staleLockCutoff),
      { code: 'MEDIA_DELETION_UNCONFIRMED' }
    );
    assert.equal(released, true);
    cloudinary.uploader.destroy = async () => ({ result: 'unconfirmed' });
    await assert.rejects(confirm, { code: 'MEDIA_DELETION_UNCONFIRMED' });
    cloudinary.uploader.destroy = async (_id, options) => ({
      result: options.resource_type === 'video' && options.type === 'authenticated' ? 'ok' : 'not found',
    });
    assert.equal(await confirm(), true);
    cloudinary.uploader.destroy = async () => ({ result: 'not found' });
    assert.equal(await confirm(), true);

    let lease;
    const fixture = { _id: 'fixture', cloudinaryPublicId: 'qa/fixture-old', mediaAsset: 'fixture-asset' };
    const asset = { _id: 'fixture-asset', storageKey: 'qa/fixture-new', storageProvider: 'cloudinary', message: 'fixture' };
    let assetPresent = true;
    const mockedQuery = handler => ({ select() { return this; }, maxTimeMS() { return this; }, async lean() { return handler(); } });
    Message.findOneAndUpdate = (filter, change) => mockedQuery(() => {
      assert.equal(filter._id, fixture._id);
      assert.equal(filter.$and[0], pendingTombstoneMedia);
      if (lease || (!fixture.mediaAsset && !fixture.cloudinaryPublicId)) return null;
      lease = change.$set.cleanupStartedAt;
      return { ...fixture };
    });
    Message.updateOne = (filter, change) => ({ async maxTimeMS() {
      assert.equal(filter.cleanupStartedAt, lease);
      assert.equal(filter.deletedForEveryone, true);
      Object.assign(fixture, change.$set);
      lease = fixture.cleanupStartedAt;
      return { modifiedCount: 1 };
    } });
    ChatMediaAsset.findById = id => mockedQuery(() => {
      assert.equal(id, asset._id);
      return assetPresent ? { ...asset } : null;
    });
    ChatMediaAsset.deleteOne = filter => ({ async maxTimeMS() {
      assert.deepEqual(filter, { _id: asset._id, message: fixture._id, storageKey: asset.storageKey });
      assetPresent = false;
      return { deletedCount: 1 };
    } });
    const calls = [];
    cloudinary.uploader.destroy = async (id, options) => {
      calls.push(id);
      if (id === asset.storageKey && options.type === 'authenticated') throw new Error('Simulated provider outage');
      return { result: 'not found' };
    };
    await assert.rejects(() => cleanupTombstoneMedia(fixture._id), { code: 'MEDIA_DELETION_UNCONFIRMED' });
    assert.equal(fixture.mediaAsset, asset._id);
    assert.equal(fixture.cloudinaryPublicId, 'qa/fixture-old');
    assert.equal(assetPresent, true);
    assert.equal(lease, null);
    assert.equal(calls.length, 18);

    calls.length = 0;
    asset.message = 'another-message';
    cloudinary.uploader.destroy = async id => { calls.push(id); return { result: 'not found' }; };
    await assert.rejects(() => cleanupTombstoneMedia(fixture._id), /does not belong/);
    assert.ok(calls.every(id => id === fixture.cloudinaryPublicId));
    assert.equal(assetPresent, true);
    asset.message = fixture._id;
    calls.length = 0;
    await Promise.all([cleanupTombstoneMedia(fixture._id), cleanupTombstoneMedia(fixture._id)]);
    await cleanupTombstoneMedia(fixture._id);
    assert.equal(calls.length, 18);
    assert.equal(fixture.cloudinaryPublicId, null);
    assert.equal(fixture.mediaAsset, null);
    assert.equal(assetPresent, false);
    assert.equal(lease, null);
  } finally {
    cloudinary.uploader.destroy = destroy;
    Message.findOneAndUpdate = claim;
    Message.updateOne = update;
    ChatMediaAsset.findById = findAsset;
    ChatMediaAsset.deleteOne = deleteAsset;
  }
  console.log('chat retention guards passed for expiry, tombstone retries and ownership, leases, and provider confirmation');
};

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
