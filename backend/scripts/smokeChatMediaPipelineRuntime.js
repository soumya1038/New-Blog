#!/usr/bin/env node

const assert = require('assert/strict');
const { derivativePlan } = require('../jobs/chatMediaScanner');
const { dueFilter } = require('../jobs/cleanupChatMediaAssets');
const { getMediaGrant } = require('../services/chatMediaReadService');

assert.deepEqual(derivativePlan('image'), { preview: { format: 'webp', transformation: [{ width: 1280, height: 1280, crop: 'limit', quality: 'auto:good' }] } });
assert.equal(derivativePlan('video').playback.format, 'mp4');
assert.equal(derivativePlan('video').playback.transformation[0].video_codec, 'h264');
assert.equal(derivativePlan('audio').playback.format, 'mp3');
assert.deepEqual(derivativePlan('document'), {});

const filter = dueFilter(new Date('2026-07-23T00:00:00.000Z'));
const serialized = JSON.stringify(filter);
assert.match(serialized, /quarantined/);
assert.match(serialized, /preservationHoldUntil/);
assert.match(serialized, /pending_upload/);
assert.ok(filter.$or.some(rule => rule.status === 'deleting'), 'interrupted deletions must remain eligible for retry');

assert.deepEqual(getMediaGrant({ now: 1100, expiresAt: new Date(3100), maxSeconds: 300 }), { expiresAt: 3, expiresIn: 2 });
assert.deepEqual(getMediaGrant({ now: 1100, expiresAt: new Date(3100), maxSeconds: 1 }), { expiresAt: 2, expiresIn: 1 });
assert.equal(getMediaGrant({ now: 1100, expiresAt: new Date(1800), maxSeconds: 300 }), null);

console.log('chat media derivative and cleanup runtime guards ok');
