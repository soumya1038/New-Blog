#!/usr/bin/env node
process.env.CHAT_PHASE4_CHANNEL_MODERATION_ENABLED = 'true';

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const ChannelModerationAction = require('../models/ChannelModerationAction');
const ChannelModerationAppeal = require('../models/ChannelModerationAppeal');
const ChannelModerationCase = require('../models/ChannelModerationCase');

const read = relativePath => fs.readFileSync(
  path.resolve(__dirname, '..', relativePath),
  'utf8'
);
const indexByName = (model, name) => model.schema.indexes()
  .find(([, options]) => options?.name === name);

assert.ok(indexByName(ChannelModerationCase, 'channel_moderation_case_key_unique'));
assert.ok(indexByName(ChannelModerationCase, 'channel_moderation_case_dedupe_unique'));
assert.ok(indexByName(ChannelModerationCase, 'channel_moderation_case_review_queue_idx'));
assert.ok(indexByName(ChannelModerationCase, 'channel_moderation_case_retention_idx'));
assert.ok(indexByName(ChannelModerationAction, 'channel_moderation_action_id_unique'));
assert.ok(indexByName(ChannelModerationAction, 'channel_moderation_action_case_timeline_idx'));
assert.ok(indexByName(ChannelModerationAppeal, 'channel_moderation_appeal_key_unique'));
assert.ok(indexByName(ChannelModerationAppeal, 'channel_moderation_active_appeal_unique'));
assert.ok(indexByName(ChannelModerationAppeal, 'channel_moderation_appeal_retention_idx'));

for (const [model, fields] of [
  [ChannelModerationCase, [
    'submitter',
    'detailsEncrypted',
    'contactEncrypted',
    'rightsStatementEncrypted',
    'counterNoticeEncrypted',
    'decisionReasonEncrypted',
    'legalHoldReasonEncrypted',
  ]],
  [ChannelModerationAction, ['actor', 'reasonEncrypted']],
  [ChannelModerationAppeal, [
    'submittedBy',
    'groundsEncrypted',
    'decisionReasonEncrypted',
  ]],
]) {
  fields.forEach(field => {
    assert.equal(model.schema.path(field)?.options?.select, false);
  });
}

const service = read('services/channelModerationService.js');
const routes = read('routes/channelRoutes.js');
const environment = read('utils/envValidation.js');
const indexes = read('createIndexes.js');
const accountCleanup = read('utils/accountCleanup.js');
const retention = read('jobs/cleanupExpiredMessages.js');

assert.match(service, /role: 'admin'/);
assert.match(service, /PLATFORM_ADMIN_REQUIRED/);
assert.match(service, /COPYRIGHT_DECLARATION_REQUIRED/);
assert.match(service, /counter_notice_submitted/);
assert.match(service, /post_removed/);
assert.match(service, /channel_restricted/);
assert.match(service, /post_restored/);
assert.match(service, /channel_restored/);
const appealReview = service.slice(service.indexOf('const reviewChannelModerationAppeal ='), service.indexOf('const setChannelModerationLegalHold ='));
assert.match(appealReview, /const moderationCase = await ChannelModerationCase\.findById/);
assert.match(appealReview, /const action = await ChannelModerationAction\.findById/);
assert.doesNotMatch(appealReview, /Promise\.(all|allSettled|race)\(/);
assert.match(service, /legal_hold_set/);
assert.match(service, /active appeal already exists/i);
assert.match(service, /audienceType: 'active_conversation_members'/);
assert.doesNotMatch(service, /memberIds:/);
assert.match(routes, /\/:channelKey\/reports/);
assert.match(routes, /\/:channelKey\/copyright-claims/);
assert.match(routes, /\/:channelKey\/appeals/);
assert.match(routes, /\/moderation\/cases/);
assert.match(routes, /\/moderation\/appeals/);
assert.match(routes, /\/moderation\/legal-hold/);
assert.match(
  environment,
  /CHAT_PHASE4_CHANNEL_MODERATION_ENABLED requires \$\{dependency\}=true/
);
assert.match(indexes, /channel_moderation_case_review_queue_idx/);
assert.match(accountCleanup, /removeUserChannelModerationData/);
assert.match(retention, /getChannelModerationEvidenceHoldUntil/);
assert.match(retention, /cleanupStartedAt: evidenceHoldUntil/);

console.log('channel confidential reports, platform authority, copyright/counter-notice, reversible enforcement, appeals, legal holds, evidence retention, cleanup, and indexes guards smoke ok');
