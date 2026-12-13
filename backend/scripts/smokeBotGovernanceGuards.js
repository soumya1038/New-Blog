#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const read = relative => fs.readFileSync(
  path.resolve(__dirname, '..', relative),
  'utf8'
);

const account = read('models/BotAccount.js');
const grant = read('models/BotSandboxGrant.js');
const report = read('models/BotReport.js');
const quota = read('services/botQuotaService.js');
const governance = read('services/botGovernanceService.js');
const auth = read('middleware/botAuth.js');
const apiRoutes = read('routes/botApiV1Routes.js');
const developerRoutes = read('routes/botDeveloperRoutes.js');
const flags = read('utils/chatFeatureFlags.js');
const env = read('utils/envValidation.js');
const example = read('.env.example');
const indexes = read('createIndexes.js');
const cleanup = read('utils/accountCleanup.js');
const cache = read('utils/cacheStore.js');

assert.match(account, /reviewStatus/);
assert.match(account, /\['none', 'owner', 'policy'\]/);
assert.match(account, /bot_account_review_queue_idx/);
assert.match(grant, /bot_sandbox_user_grant_unique/);
assert.match(grant, /bot_sandbox_conversation_grant_unique/);
assert.match(report, /bot_report_window_dedupe_unique/);
assert.match(report, /detailsEncrypted/);
assert.match(quota, /incrementCacheCounter/);
assert.match(quota, /BOT_QUOTA_UNAVAILABLE/);
assert.match(quota, /process\.env\.NODE_ENV === 'production'/);
assert.match(quota, /quotaType: 'requests'/);
assert.match(quota, /method: safeMethod/);
assert.match(cache, /redisClient\.eval/);
assert.match(cache, /local count = redis\.call\('INCR'/);
assert.match(cache, /redis\.call\('EXPIRE'/);
assert.match(auth, /requireBotQuota/);
assert.match(apiRoutes, /quota\('send_message', 'messages'\)/);
assert.match(apiRoutes, /quota\('get_updates', 'updates'\)/);
assert.match(governance, /BOT_SANDBOX_TARGET_REQUIRED/);
assert.match(governance, /BOT_REVIEW_REQUIRED/);
assert.match(governance, /detailsEncrypted: encrypt/);
assert.match(governance, /idempotent_replay: true/);
assert.match(governance, /REPORT_BOT_ACTIONS/);
assert.match(governance, /report\.version === version \+ 1/);
assert.match(governance, /suspensionSource: botAction === 'suspend'/);
assert.match(report, /botAction/);
assert.match(
  read('services/botFoundationService.js'),
  /BOT_POLICY_SUSPENSION_LOCKED/
);
assert.doesNotMatch(
  governance,
  /countDocuments[\s\S]{0,200}status:\s*'suspended'/
);
assert.match(developerRoutes, /'\/admin\/reports'/);
assert.match(developerRoutes, /'\/:botId\/sandbox-grants'/);
assert.match(developerRoutes, /'\/:botId\/review\/submit'/);
assert.match(flags, /botGovernance/);
assert.match(
  env,
  /CHAT_PHASE7_BOT_FOUNDATION_ENABLED requires CHAT_PHASE7_BOT_GOVERNANCE_ENABLED=true in production/
);
assert.match(example, /CHAT_PHASE7_BOT_GOVERNANCE_ENABLED=false/);
assert.match(indexes, /bot_report_review_queue_idx/);
assert.match(indexes, /bot_sandbox_grant_bot_list_idx/);
assert.match(cleanup, /removeUserBotGovernanceData/);

console.log('distributed aggregate/method bot quota, production fail-closed, explicit test sandbox, production review, encrypted deduplicated report queue, manual admin action, cleanup, routes, flags and indexes guards smoke ok');
