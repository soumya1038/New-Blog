#!/usr/bin/env node
process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_AUDIT_ENABLED = 'true';
process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const GroupAdminAction = require('../models/GroupAdminAction');
const GroupContentReport = require('../models/GroupContentReport');
const GroupModeratorNote = require('../models/GroupModeratorNote');
const GroupServiceEvent = require('../models/GroupServiceEvent');
const {
  GROUP_ADMIN_ACTION_TYPES,
  GROUP_REPORT_CATEGORIES,
  GROUP_SERVICE_EVENT_TYPES,
} = require('../utils/groupAuditTypes');

const objectId = () => new mongoose.Types.ObjectId();
const indexByName = (model, name) => model.schema.indexes()
  .find(([, options]) => options?.name === name);

assert.ok(GROUP_ADMIN_ACTION_TYPES.includes('member_banned'));
assert.ok(GROUP_ADMIN_ACTION_TYPES.includes('report_reviewed'));
assert.ok(GROUP_SERVICE_EVENT_TYPES.includes('member_joined'));
assert.ok(GROUP_REPORT_CATEGORIES.includes('child_safety'));

async function main() {
  const action = new GroupAdminAction({
    actionId: 'audit-static-action',
    conversation: objectId(),
    legacyGroup: objectId(),
    type: 'member_restricted',
    actor: objectId(),
    retentionReviewAt: new Date(Date.now() + 60_000),
  });
  await action.validate();
  assert.equal(GroupAdminAction.schema.path('privateReasonEncrypted').options.select, false);
  assert.ok(indexByName(GroupAdminAction, 'group_admin_action_id_unique'));
  assert.ok(indexByName(GroupAdminAction, 'group_admin_action_timeline_idx'));

  const event = new GroupServiceEvent({
    eventId: 'audit-static-event',
    conversation: action.conversation,
    legacyGroup: action.legacyGroup,
    sourceAction: action._id,
    type: 'member_restricted',
    actor: action.actor,
  });
  await event.validate();
  assert.equal(GroupServiceEvent.schema.path('privateReasonEncrypted'), undefined);
  assert.ok(indexByName(GroupServiceEvent, 'group_service_event_action_unique'));

  assert.equal(GroupContentReport.schema.path('detailsEncrypted').options.select, false);
  assert.equal(
    GroupContentReport.schema.path('resolutionReasonEncrypted').options.select,
    false
  );
  assert.ok(indexByName(GroupContentReport, 'group_report_window_dedupe_unique'));
  assert.ok(indexByName(GroupContentReport, 'group_report_review_queue_idx'));
  assert.equal(GroupModeratorNote.schema.path('bodyEncrypted').options.select, false);
  assert.ok(indexByName(GroupModeratorNote, 'group_moderator_note_subject_timeline_idx'));

  const recorder = fs.readFileSync(
    path.resolve(__dirname, '..', 'services', 'groupActionRecorder.js'),
    'utf8'
  );
  const service = fs.readFileSync(
    path.resolve(__dirname, '..', 'services', 'groupAuditService.js'),
    'utf8'
  );
  const routes = fs.readFileSync(
    path.resolve(__dirname, '..', 'routes', 'groupAuditRoutes.js'),
    'utf8'
  );
  const moderation = fs.readFileSync(
    path.resolve(__dirname, '..', 'services', 'groupModerationService.js'),
    'utf8'
  );
  const invites = fs.readFileSync(
    path.resolve(__dirname, '..', 'services', 'groupInviteService.js'),
    'utf8'
  );
  const discovery = fs.readFileSync(
    path.resolve(__dirname, '..', 'services', 'groupDiscoveryService.js'),
    'utf8'
  );
  const legacyRoutes = fs.readFileSync(
    path.resolve(__dirname, '..', 'routes', 'groupRoutes.js'),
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

  assert.match(flags, /groupAudit: 'CHAT_PHASE3_GROUP_AUDIT_ENABLED'/);
  assert.match(
    environment,
    /CHAT_PHASE3_GROUP_AUDIT_ENABLED requires CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED=true/
  );
  assert.match(recorder, /crypto\.randomUUID\(\)/);
  assert.match(recorder, /privateReasonEncrypted: privateReason \? encrypt/);
  assert.match(recorder, /const safeData = normalizeActionData\(data\)/);
  assert.match(recorder, /GroupServiceEvent\.create/);
  assert.doesNotMatch(recorder, /tokenHash|detailsEncrypted|bodyEncrypted/);
  assert.match(service, /Message\.findOne\(\{[\s\S]+deletedForEveryone/);
  assert.match(service, /\.select\('_id sender type createdAt'\)/);
  assert.match(service, /GroupContentReport\.exists\(\{[\s\S]+dedupeKey/);
  assert.match(service, /permission: 'manageMessages'/);
  assert.match(service, /permission: 'manageMembers'/);
  assert.match(service, /encrypt\(normalizeText\(details, 1000\)\)/);
  assert.match(service, /encrypt\(normalizedBody\)/);
  assert.match(routes, /router\.post\('\/:groupId\/reports', protect/);
  assert.match(routes, /router\.put\('\/:groupId\/reports\/:reportId', protect/);
  assert.match(routes, /router\.delete\('\/reports\/:reportId', protect/);
  assert.match(routes, /moderator-notes', protect/);
  assert.match(routes, /admin-actions', protect/);
  assert.match(routes, /service-events', protect/);
  assert.match(moderation, /recordGroupAction/);
  assert.match(invites, /recordGroupAction/);
  assert.match(discovery, /recordGroupAction/);
  assert.match(legacyRoutes, /recordGroupAction/);

  console.log('group audit, report privacy, notes, routes, and flag guards smoke ok');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
