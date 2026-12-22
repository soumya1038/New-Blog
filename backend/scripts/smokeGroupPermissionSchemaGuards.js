#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
const ConversationAdminTemplate = require('../models/ConversationAdminTemplate');
const ConversationMember = require('../models/ConversationMember');
const Group = require('../models/Group');
const {
  GROUP_PERMISSION_KEYS,
  GROUP_PERMISSION_TEMPLATE_KEYS,
  normalizePermissionOverrides,
  resolveGroupPermissions,
} = require('../utils/groupPermissionTemplates');

const objectId = () => new mongoose.Types.ObjectId();
const indexByName = (model, name) => model.schema.indexes()
  .find(([, options]) => options?.name === name);

assert.ok(GROUP_PERMISSION_KEYS.includes('banMembers'));
assert.ok(GROUP_PERMISSION_KEYS.includes('manageTopics'));
assert.ok(GROUP_PERMISSION_KEYS.includes('postStories'));
assert.ok(GROUP_PERMISSION_TEMPLATE_KEYS.includes('custom'));

const memberPermissions = resolveGroupPermissions({ template: 'member' });
assert.equal(memberPermissions.sendMessages, true);
assert.equal(memberPermissions.banMembers, false);

const moderatorPermissions = resolveGroupPermissions({ template: 'moderator' });
assert.equal(moderatorPermissions.restrictMembers, true);
assert.equal(moderatorPermissions.manageConversation, false);

const ownerPermissions = resolveGroupPermissions({ template: 'owner' });
assert.equal(
  GROUP_PERMISSION_KEYS.every(key => ownerPermissions[key] === true),
  true
);
assert.deepEqual(
  normalizePermissionOverrides({
    banMembers: true,
    manageConversation: false,
    injectedPermission: true,
  }),
  { banMembers: true, manageConversation: false }
);

async function main() {
  const member = new ConversationMember({
    conversation: objectId(),
    user: objectId(),
    permissionTemplate: 'moderator',
    permissions: moderatorPermissions,
  });
  await member.validate();
  assert.equal(member.permissions.banMembers, true);
  assert.equal(member.moderationVersion, 0);
  assert.ok(ConversationMember.schema.path('banUntil'));
  assert.ok(ConversationMember.schema.path('restrictedBy'));
  assert.ok(ConversationMember.schema.path('mutedBy'));

  const template = new ConversationAdminTemplate({
    conversation: objectId(),
    key: 'night_moderator',
    name: 'Night moderator',
    permissions: moderatorPermissions,
    createdBy: objectId(),
    updatedBy: objectId(),
  });
  await template.validate();
  assert.ok(indexByName(ConversationAdminTemplate, 'conversation_admin_template_unique'));

  const invalidTemplate = new ConversationAdminTemplate({
    conversation: objectId(),
    key: 'not allowed!',
    name: 'Invalid template',
    permissions: moderatorPermissions,
    createdBy: objectId(),
    updatedBy: objectId(),
  });
  await assert.rejects(invalidTemplate.validate(), error => Boolean(error.errors?.key));

  assert.ok(Group.schema.path('owner'));
  assert.ok(Conversation.schema.path('owner'));

  const flags = fs.readFileSync(
    path.resolve(__dirname, '..', 'utils', 'chatFeatureFlags.js'),
    'utf8'
  );
  const environment = fs.readFileSync(
    path.resolve(__dirname, '..', 'utils', 'envValidation.js'),
    'utf8'
  );
  assert.match(flags, /groupPermissions: 'CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED'/);
  assert.match(
    environment,
    /CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED requires CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED=true/
  );

  console.log('group permission schema and flag guards smoke ok');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
