#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateGroupAntiAbuseFoundation.js'),
  'utf8'
);

assert.match(source, /--confirm-group-anti-abuse-foundation/);
assert.match(
  source,
  /Disable CHAT_PHASE3_GROUP_ANTI_ABUSE_ENABLED before migration execution/
);
assert.match(
  source,
  /Execution blocked: resolve group anti-abuse structural inconsistencies/
);
assert.match(source, /groupsMissingPolicy/);
assert.match(source, /activeMembershipsMissingSendState/);
assert.match(source, /duplicateSendStates/);
assert.match(source, /policyProjectionMismatches/);
assert.match(source, /duplicateActiveRules/);
assert.match(source, /nonCurrentRuleValues/);
assert.match(source, /forbiddenRulePlaintextFields/);
assert.match(source, /forbiddenIncidentContentFields/);
assert.match(source, /incidentsDueRetentionReview/);
assert.match(source, /policyRulesInferred: 0/);
assert.match(source, /incidentDecisionsInferred: 0/);
assert.match(source, /recordsDeleted: 0/);
assert.doesNotMatch(
  source,
  /GroupContentPolicyRule\.deleteMany|GroupPolicyIncident\.deleteMany/
);

console.log('group anti-abuse migration guards smoke ok');
