#!/usr/bin/env node

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, 'migrateLegacyMessageMutations.js'), 'utf8');
assert.match(source, /const execute = args\.has\('--execute'\)/);
assert.match(source, /--confirm-message-mutation-backfill/);
assert.match(source, /--confirm-rollback-message-mutations/);
assert.match(source, /--after-id/);
assert.match(source, /Rollback requires a scoped --conversation-id/);
assert.match(source, /sort\(\{ _id: 1 \}\)/);
assert.match(source, /migratedFromLegacy: true/);
assert.match(source, /const rollbackFilter = \{[\s\S]*?version: 0,/);
assert.match(source, /deleteMany\(rollbackFilter\)/);
assert.match(source, /legacy embedded data was retained for compatibility reads/);
assert.match(source, /Production mutation requires explicit --allow-production/);
assert.doesNotMatch(source, /dropCollection|dropDatabase|Message\.deleteMany/);

console.log('message mutation migration guards smoke ok');
