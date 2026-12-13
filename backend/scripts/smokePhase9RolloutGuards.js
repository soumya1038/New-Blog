#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const read = relative => fs.readFileSync(
  path.resolve(__dirname, '..', relative),
  'utf8'
);

const rollout = read('utils/chatRolloutPolicy.js');
const env = read('utils/envValidation.js');
const example = read('.env.example');
const monitoring = read('middleware/monitoring.js');

assert.match(rollout, /featureEnabled !== true/);
assert.match(rollout, /emergency_paused/);
assert.match(rollout, /capacity_gate_closed/);
assert.match(rollout, /createHmac\('sha256'/);
assert.match(rollout, /lekhon-chat-rollout:v1/);
assert.match(rollout, /subjectPercentageBucket/);
assert.match(rollout, /trusted_subject_count/);
assert.match(rollout, /feature_flag_required: true/);
assert.doesNotMatch(rollout, /Math\.random/);
assert.doesNotMatch(rollout, /req\.|res\./);
assert.match(
  env,
  /CHAT_PHASE9_STAGED_ROLLOUT_ENABLED requires CHAT_ROLLOUT_HASH_SECRET/
);
assert.match(example, /CHAT_PHASE9_STAGED_ROLLOUT_ENABLED=false/);
assert.match(example, /CHAT_ROLLOUT_EMERGENCY_PAUSED=true/);
assert.match(monitoring, /chatRollout: getChatRolloutConfiguration\(\)/);

console.log('phase9 default-off deterministic staff/trusted/percentage/full rollout, independent feature/capacity gates, emergency pause, HMAC cohort privacy and env guards smoke ok');
