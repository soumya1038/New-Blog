#!/usr/bin/env node
process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_ANTI_ABUSE_ENABLED = 'true';
process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';
process.env.CHAT_GROUP_POLICY_HMAC_SECRET = 'g'.repeat(40);

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const ConversationGroupPolicy = require('../models/ConversationGroupPolicy');
const GroupContentPolicyRule = require('../models/GroupContentPolicyRule');
const GroupMemberSendState = require('../models/GroupMemberSendState');
const GroupPolicyIncident = require('../models/GroupPolicyIncident');
const {
  GROUP_ADMIN_ACTION_TYPES,
  GROUP_SERVICE_EVENT_TYPES,
} = require('../utils/groupAuditTypes');
const {
  hashPolicyValue,
  normalizeDomain,
  normalizeKeyword,
} = require('../services/groupAntiAbuseService');

const objectId = () => new mongoose.Types.ObjectId();
const indexByName = (model, name) => model.schema.indexes()
  .find(([, options]) => options?.name === name);

async function main() {
  const policy = new ConversationGroupPolicy({
    conversation: objectId(),
    legacyGroup: objectId(),
  });
  await policy.validate();
  assert.equal(policy.slowModeSeconds, 0);
  assert.equal(policy.floodMaxMessages, 0);
  assert.equal(policy.linkMode, 'allow');
  assert.ok(indexByName(ConversationGroupPolicy, 'conversation_group_policy_unique'));
  assert.ok(indexByName(GroupContentPolicyRule, 'group_content_policy_rule_active_unique'));
  assert.ok(indexByName(GroupMemberSendState, 'group_member_send_state_unique'));
  assert.ok(indexByName(GroupPolicyIncident, 'group_policy_incident_message_unique'));
  assert.equal(GroupContentPolicyRule.schema.path('valueHash').options.select, false);
  assert.equal(GroupContentPolicyRule.schema.path('valueEncrypted').options.select, false);
  assert.equal(GroupPolicyIncident.schema.path('resolutionReasonEncrypted').options.select, false);
  assert.equal(normalizeKeyword('  Scam Offer  '), 'scam offer');
  assert.equal(normalizeDomain('WWW.Example.com'), 'example.com');
  assert.equal(hashPolicyValue('example.com').length, 64);
  assert.ok(GROUP_ADMIN_ACTION_TYPES.includes('policy_incident_reviewed'));
  assert.ok(GROUP_SERVICE_EVENT_TYPES.includes('anti_abuse_updated'));

  const service = fs.readFileSync(
    path.resolve(__dirname, '..', 'services', 'groupAntiAbuseService.js'),
    'utf8'
  );
  const routes = fs.readFileSync(
    path.resolve(__dirname, '..', 'routes', 'groupAntiAbuseRoutes.js'),
    'utf8'
  );
  const commands = fs.readFileSync(
    path.resolve(__dirname, '..', 'services', 'orderedMessageCommandService.js'),
    'utf8'
  );
  const membership = fs.readFileSync(
    path.resolve(__dirname, '..', 'services', 'groupMembershipFoundationService.js'),
    'utf8'
  );
  const voiceRoutes = fs.readFileSync(
    path.resolve(__dirname, '..', 'routes', 'voiceRoutes.js'),
    'utf8'
  );
  const flags = fs.readFileSync(
    path.resolve(__dirname, '..', 'utils', 'chatFeatureFlags.js'),
    'utf8'
  );
  const environment = fs.readFileSync(
    path.resolve(__dirname, '..', 'utils', 'envValidation.js'),
    'utf8'
  );

  assert.match(flags, /groupAntiAbuse: 'CHAT_PHASE3_GROUP_ANTI_ABUSE_ENABLED'/);
  assert.match(
    environment,
    /CHAT_PHASE3_GROUP_ANTI_ABUSE_ENABLED requires CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED=true/
  );
  assert.match(environment, /required\.add\('CHAT_GROUP_POLICY_HMAC_SECRET'\)/);
  assert.match(service, /createHmac\('sha256'/);
  assert.match(service, /normalize\('NFKC'\)/);
  assert.match(service, /words\.length > 4/);
  assert.match(service, /hostnames\.slice|matches\.slice\(0, 20\)/);
  assert.match(service, /SLOW_MODE_ACTIVE/);
  assert.match(service, /FLOOD_CONTROL_ACTIVE/);
  assert.match(service, /NEW_MEMBER_LINK_RESTRICTED/);
  assert.match(service, /VERIFIED_ACCOUNT_REQUIRED/);
  assert.match(service, /reviewUnverifiedLinks/);
  assert.match(service, /GroupMemberSendState\.updateOne/);
  assert.match(service, /version: state\.version/);
  assert.match(service, /resolutionReasonEncrypted: safeReason \? encryptValue/);
  assert.doesNotMatch(service, /riskScore|suspicionScore/);
  assert.match(commands, /enforceGroupSendPolicy/);
  assert.match(commands, /writeGroupPolicyIncident/);
  assert.match(commands, /sendGroupVoiceCommand/);
  assert.match(commands, /contentKind: 'media'/);
  assert.match(membership, /ConversationGroupPolicy\.findOneAndUpdate/);
  assert.match(membership, /GroupMemberSendState\.bulkWrite/);
  assert.match(routes, /anti-abuse-settings', protect/);
  assert.match(routes, /policy-rules', protect/);
  assert.match(routes, /policy-incidents', protect/);
  assert.match(voiceRoutes, /groupAntiAbuseEnabled\(\)/);
  assert.match(voiceRoutes, /sendGroupVoiceCommand/);

  console.log('group slow mode, flood, policy, and objective account guards smoke ok');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
