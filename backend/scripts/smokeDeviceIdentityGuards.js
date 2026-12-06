#!/usr/bin/env node

const assert = require('assert/strict');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });
const { hashDeviceId, normalizeDeviceId } = require('../utils/deviceIdentity');

assert.equal(normalizeDeviceId('device:test-1'), 'device:test-1');
assert.throws(() => normalizeDeviceId(''), /Invalid/);
assert.throws(() => normalizeDeviceId('device with spaces'), /Invalid/);
const hashed = hashDeviceId('device:test-1');
assert.match(hashed, /^[a-f0-9]{64}$/);
assert.equal(hashed.includes('device:test-1'), false);
assert.equal(hashDeviceId('device:test-1'), hashed);

console.log('device identity guards smoke ok');
