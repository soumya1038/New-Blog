#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const read = relative => fs.readFileSync(
  path.resolve(__dirname, '..', relative),
  'utf8'
);

const installation = read('models/BotInstallation.js');
const types = read('utils/botPlatformTypes.js');
const commandSet = read('models/BotCommandSet.js');
const installationService = read('services/botInstallationService.js');
const commandService = read('services/botCommandService.js');
const projection = read('services/botEventProjectionService.js');
const ordered = read('services/orderedMessageCommandService.js');
const apiRoutes = read('routes/botApiV1Routes.js');
const groupRoutes = read('routes/botInstallationRoutes.js');
const server = read('server.js');
const auditTypes = read('utils/groupAuditTypes.js');
const cleanup = read('utils/accountCleanup.js');
const env = read('utils/envValidation.js');
const example = read('.env.example');
const indexes = read('createIndexes.js');

assert.match(installation, /bot_installation_conversation_unique/);
assert.match(installation, /privacyMode/);
assert.match(types, /readAllMessages/);
assert.match(commandSet, /bot_command_set_scope_unique/);
assert.match(commandSet, /values\.length <= 100/);
assert.match(installationService, /permission: 'manageConversation'/);
assert.match(installationService, /Only the group owner can grant expanded bot access/);
assert.match(installationService, /Read-all permission requires disabled privacy mode/);
assert.match(installationService, /BOT_GROUP_WRITE_SCOPE_REQUIRED/);
assert.match(installationService, /enqueueBotUpdateInTransaction/);
assert.match(commandService, /topic:/);
assert.match(commandService, /conversation:/);
assert.match(commandService, /all_group_chats/);
assert.match(commandService, /commands_changed/);
assert.match(projection, /targeted_command/);
assert.match(projection, /privacyMode === 'disabled'/);
assert.match(projection, /installation\.permissions\.readAllMessages/);
assert.match(projection, /resolveBotCommand/);
assert.match(ordered, /projectGroupTextMessageToBots/);
assert.match(ordered, /botProjectionMs/);
assert.match(apiRoutes, /requireBotScopes\('commands:manage'\)/);
assert.match(groupRoutes, /\/:groupId\/bots/);
assert.match(server, /botInstallationRoutes/);
assert.match(auditTypes, /bot_installed/);
assert.match(auditTypes, /bot_removed/);
assert.match(cleanup, /removeUserBotInstallationData/);
assert.match(env, /CHAT_PHASE7_BOT_INTERACTIONS_ENABLED requires CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED/);
assert.match(example, /CHAT_PHASE7_BOT_INTERACTIONS_ENABLED=false/);
assert.match(indexes, /bot_installation_conversation_unique/);
assert.match(indexes, /bot_command_set_scope_unique/);

console.log('bot group installation, owner-only elevated access, privacy mode, command scopes, targeted/mention/read-all projection, atomic update, audit, routes, cleanup and indexes guards smoke ok');
