#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const read = relative => fs.readFileSync(
  path.resolve(__dirname, '..', relative),
  'utf8'
);

const account = read('models/BotAccount.js');
const team = read('models/BotTeamMember.js');
const types = read('utils/botPlatformTypes.js');
const token = read('models/BotTokenCredential.js');
const audit = read('models/BotAuditEvent.js');
const service = read('services/botFoundationService.js');
const middleware = read('middleware/botAuth.js');
const routes = read('routes/botDeveloperRoutes.js');
const server = read('server.js');
const cleanup = read('utils/accountCleanup.js');
const env = read('utils/envValidation.js');
const example = read('.env.example');
const indexes = read('createIndexes.js');

assert.match(account, /mongoose\.model\('BotAccount'/);
assert.match(account, /privacyMode/);
assert.match(account, /default: 'enabled'/);
assert.match(account, /verificationStatus/);
assert.match(account, /allowedScopes/);
assert.match(team, /bot_team_active_owner_unique/);
assert.match(types, /administrator/);
assert.match(types, /developer/);
assert.match(types, /auditor/);
assert.match(token, /tokenHash/);
assert.match(token, /select: false/);
assert.doesNotMatch(token, /\btoken:\s*\{/);
assert.match(token, /rotatedFrom/);
assert.match(token, /rotatedTo/);
assert.match(audit, /bot_audit_token_trace_idx/);
assert.match(service, /createHmac\('sha256', getTokenPepper\(\)\)/);
assert.match(service, /timingSafeEqual/);
assert.match(service, /lkn_bot_v1_/);
assert.match(service, /Only the bot owner can change scopes/);
assert.match(service, /BOT_OWNERSHIP_TRANSFER_REQUIRED/);
assert.match(service, /scope => !credential\.scopes\.includes/);
assert.match(middleware, /requireBotScopes/);
assert.match(routes, /\/:botId\/tokens\/:tokenId\/rotate/);
assert.match(routes, /\/:botId\/tokens\/:tokenId\/revoke/);
assert.match(routes, /admin\/:botId\/verification/);
assert.match(server, /app\.use\('\/api\/bots'/);
assert.match(cleanup, /assertUserOwnsNoBots/);
assert.match(cleanup, /removeUserBotData/);
assert.match(env, /CHAT_PHASE7_BOT_FOUNDATION_ENABLED/);
assert.match(env, /required\.add\('CHAT_BOT_TOKEN_PEPPER'\)/);
assert.match(example, /CHAT_PHASE7_BOT_FOUNDATION_ENABLED=false/);
assert.match(example, /CHAT_BOT_TOKEN_PEPPER=/);
assert.match(indexes, /bot_token_hash_unique/);
assert.match(indexes, /bot_team_active_owner_unique/);

console.log('bot identity, owner/team, privacy mode, scoped keyed-token hashing, rotation/revocation, audit, verification, cleanup, routes and indexes guards smoke ok');
