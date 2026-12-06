#!/usr/bin/env node

const assert = require('assert/strict');
const { validateEnvironment } = require('../utils/envValidation');

const secret = 'x'.repeat(40);

const baseProductionEnv = {
  NODE_ENV: 'production',
  PORT: '5000',
  MONGODB_URI: 'mongodb+srv://cluster.example.com/app',
  JWT_SECRET: secret,
  JWT_EXPIRE: '7d',
  ENCRYPTION_KEY: secret,
  API_KEY_HASH_SECRET: secret,
  VERIFICATION_CODE_PEPPER: secret,
  TWO_FACTOR_SECRET: secret,
  TEMPORARY_STATE_SECRET: secret,
  CONTENT_VIEW_HASH_SECRET: secret,
  FRONTEND_URL: 'https://app.example.com',
  PUBLIC_SITE_URL: 'https://www.example.com',
  BACKEND_PUBLIC_URL: 'https://api.example.com',
  BREVO_API_KEY: 'brevo-key',
  BREVO_FROM_EMAIL: 'no-reply@example.com',
  CLOUDINARY_CLOUD_NAME: 'cloud',
  CLOUDINARY_API_KEY: 'cloud-key',
  CLOUDINARY_API_SECRET: 'cloud-secret',
  LIVEKIT_API_KEY: 'livekit-key',
  LIVEKIT_API_SECRET: 'livekit-secret',
  LIVEKIT_WS_URL: 'wss://livekit.example.com',
  RAZORPAY_KEY_ID: 'rzp_key',
  RAZORPAY_KEY_SECRET: 'rzp_secret',
  RAZORPAY_WEBHOOK_SECRET: secret,
  REDIS_URL: 'rediss://redis.example.com:6379',
};

const expectValid = (env, label) => {
  const result = validateEnvironment({ profile: 'server', env });
  assert.equal(result.ok, true, `${label}: ${result.errors.join('; ')}`);
};

const expectError = (env, expectedMessage, label) => {
  const result = validateEnvironment({ profile: 'server', env });
  assert.equal(result.ok, false, `${label}: validation should fail`);
  assert.ok(
    result.errors.includes(expectedMessage),
    `${label}: expected "${expectedMessage}", got ${JSON.stringify(result.errors)}`
  );
};

expectError(
  { ...baseProductionEnv, CHAT_PHASE2_SAVED_MEDIA_FORWARD_ENABLED: 'true' },
  'CHAT_PHASE2_SAVED_MEDIA_FORWARD_ENABLED requires CHAT_PHASE2_MEDIA_PIPELINE_ENABLED=true',
  'attachment forwarding cannot bypass scanner-backed media',
);
expectError(
  { ...baseProductionEnv, CHAT_PHASE2_DIRECT_MEDIA_FORWARD_ENABLED: 'true' },
  'CHAT_PHASE2_DIRECT_MEDIA_FORWARD_ENABLED requires CHAT_PHASE2_CHAT_ORGANIZATION_ENABLED=true',
  'direct attachment forwarding requires private Saved staging',
);
expectError(
  { ...baseProductionEnv, CHAT_PHASE3_GROUP_MEDIA_FORWARD_ENABLED: 'true', CHAT_OUTBOX_ENABLED: 'false' },
  'CHAT_PHASE3_GROUP_MEDIA_FORWARD_ENABLED requires the chat outbox',
  'group attachment forwarding requires durable delivery',
);
expectError(
  { ...baseProductionEnv, CHAT_PHASE3_GROUP_MEDIA_FORWARD_ENABLED: 'true' },
  'CHAT_PHASE3_GROUP_MEDIA_FORWARD_ENABLED requires CHAT_PHASE3_GROUP_ANTI_ABUSE_ENABLED=true',
  'group attachment forwarding must not bypass posting policy',
);
expectError(
  { ...baseProductionEnv, CHAT_PHASE3_TOPIC_MEDIA_FORWARD_ENABLED: 'true' },
  'CHAT_PHASE3_TOPIC_MEDIA_FORWARD_ENABLED requires CHAT_PHASE3_FORUM_TOPICS_ENABLED=true',
  'topic attachment forwarding needs forum ordering and visibility',
);

expectValid(
  {
    ...baseProductionEnv,
    CSP_CONNECT_SRC: 'https://api2.example.com,wss://events.example.com',
    CSP_SCRIPT_SRC: "https://cdn.example.com,'sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='",
  },
  'specific HTTPS/WSS CSP sources are accepted'
);

expectError(
  { ...baseProductionEnv, CSP_CONNECT_SRC: '*' },
  'CSP_CONNECT_SRC source "*" must not use wildcard sources in production',
  'wildcard CSP source is rejected'
);

expectError(
  { ...baseProductionEnv, CSP_SCRIPT_SRC: "'unsafe-inline'" },
  'CSP_SCRIPT_SRC source "\'unsafe-inline\'" must not use \'unsafe-inline\' in production',
  'unsafe inline script CSP source is rejected'
);

expectError(
  { ...baseProductionEnv, CSP_CONNECT_SRC: 'http://api.example.com' },
  'CSP_CONNECT_SRC source "http://api.example.com" must use https:// or wss:// in production',
  'plaintext HTTP CSP source is rejected'
);

expectError(
  { ...baseProductionEnv, CSP_CONNECT_SRC: 'ws://events.example.com' },
  'CSP_CONNECT_SRC source "ws://events.example.com" must use https:// or wss:// in production',
  'plaintext WebSocket CSP source is rejected'
);

expectError(
  { ...baseProductionEnv, CSP_IMG_SRC: 'data:' },
  'CSP_IMG_SRC source "data:" must not use broad or plaintext scheme sources in production',
  'broad data CSP source is rejected'
);

expectError(
  { ...baseProductionEnv, CSP_SCRIPT_SRC: 'wss://scripts.example.com' },
  'CSP_SCRIPT_SRC source "wss://scripts.example.com" must use https:// in production',
  'WSS is rejected outside connect-src'
);

expectError(
  { ...baseProductionEnv, CSP_FRAME_SRC: 'https://localhost' },
  'CSP_FRAME_SRC source "https://localhost" must not point to localhost in production',
  'localhost CSP source is rejected'
);

expectError(
  { ...baseProductionEnv, QUEUE_ENABLED: 'false' },
  'QUEUE_ENABLED must not be false in production',
  'production queues cannot silently use local fallback mode'
);

expectError(
  {
    ...baseProductionEnv,
    CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED: 'true',
    CHAT_ORDERED_COMMANDS_ENABLED: 'false',
  },
  'CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED requires CHAT_ORDERED_COMMANDS_ENABLED=true',
  'normalized group cursors require ordered group sequences'
);

expectValid(
  {
    ...baseProductionEnv,
    CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED: 'true',
    CHAT_ORDERED_COMMANDS_ENABLED: 'true',
  },
  'normalized groups accept the ordered message prerequisite'
);

expectError(
  {
    ...baseProductionEnv,
    CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED: 'true',
    CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED: 'false',
    CHAT_ORDERED_COMMANDS_ENABLED: 'true',
  },
  'CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED requires CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED=true',
  'group permission controls require normalized memberships'
);

expectError(
  {
    ...baseProductionEnv,
    CHAT_PHASE3_GROUP_INVITES_ENABLED: 'true',
    CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED: 'false',
    CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED: 'true',
    CHAT_ORDERED_COMMANDS_ENABLED: 'true',
  },
  'CHAT_PHASE3_GROUP_INVITES_ENABLED requires CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED=true',
  'multiple invite links require normalized granular permissions'
);

expectError(
  {
    ...baseProductionEnv,
    CHAT_PHASE3_GROUP_DISCOVERY_ENABLED: 'true',
    CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED: 'false',
    CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED: 'true',
    CHAT_ORDERED_COMMANDS_ENABLED: 'true',
  },
  'CHAT_PHASE3_GROUP_DISCOVERY_ENABLED requires CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED=true',
  'public discovery requires normalized granular permissions'
);

expectError(
  {
    ...baseProductionEnv,
    CHAT_PHASE3_GROUP_AUDIT_ENABLED: 'true',
    CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED: 'false',
    CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED: 'true',
    CHAT_ORDERED_COMMANDS_ENABLED: 'true',
  },
  'CHAT_PHASE3_GROUP_AUDIT_ENABLED requires CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED=true',
  'group audit and reporting require normalized granular permissions'
);

expectError(
  {
    ...baseProductionEnv,
    CHAT_PHASE3_GROUP_EXPERIENCE_ENABLED: 'true',
    CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED: 'false',
    CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED: 'true',
    CHAT_ORDERED_COMMANDS_ENABLED: 'true',
  },
  'CHAT_PHASE3_GROUP_EXPERIENCE_ENABLED requires CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED=true',
  'group experience features require normalized granular permissions'
);

expectError(
  {
    ...baseProductionEnv,
    CHAT_PHASE3_GROUP_ANTI_ABUSE_ENABLED: 'true',
    CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED: 'false',
    CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED: 'true',
    CHAT_ORDERED_COMMANDS_ENABLED: 'true',
    CHAT_GROUP_POLICY_HMAC_SECRET: secret,
  },
  'CHAT_PHASE3_GROUP_ANTI_ABUSE_ENABLED requires CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED=true',
  'group anti-abuse policy requires normalized granular permissions'
);

expectError(
  {
    ...baseProductionEnv,
    CHAT_PHASE3_FORUM_TOPICS_ENABLED: 'true',
    CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED: 'true',
    CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED: 'true',
    CHAT_ORDERED_COMMANDS_ENABLED: 'true',
    CHAT_PHASE2_SEARCH_ENABLED: 'false',
    CHAT_SEARCH_HMAC_SECRET: secret,
  },
  'CHAT_PHASE3_FORUM_TOPICS_ENABLED requires CHAT_PHASE2_SEARCH_ENABLED=true',
  'forum topics require topic-aware server search'
);

expectError(
  {
    ...baseProductionEnv,
    CHAT_PHASE3_FORUM_TOPICS_ENABLED: 'true',
    CHAT_PHASE3_GROUP_EXPERIENCE_ENABLED: 'false',
    CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED: 'true',
    CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED: 'true',
    CHAT_ORDERED_COMMANDS_ENABLED: 'true',
    CHAT_PHASE2_SEARCH_ENABLED: 'true',
    CHAT_SEARCH_HMAC_SECRET: secret,
  },
  'CHAT_PHASE3_FORUM_TOPICS_ENABLED requires CHAT_PHASE3_GROUP_EXPERIENCE_ENABLED=true',
  'forum topics require transactional pin and attention cleanup'
);

expectError(
  {
    ...baseProductionEnv,
    CHAT_PHASE3_GROUP_SCALE_ENABLED: 'true',
    CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED: 'false',
    CHAT_ORDERED_COMMANDS_ENABLED: 'true',
  },
  'CHAT_PHASE3_GROUP_SCALE_ENABLED requires CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED=true',
  'large group fan-out requires normalized active membership'
);

const withoutRedis = { ...baseProductionEnv };
delete withoutRedis.REDIS_URL;
expectError(
  withoutRedis,
  'REDIS_URL is required in production',
  'production queue requires Redis'
);

expectError(
  {
    ...baseProductionEnv,
    CHAT_PHASE7_BOT_FOUNDATION_ENABLED: 'true',
    CHAT_PHASE7_BOT_GOVERNANCE_ENABLED: 'false',
    CHAT_BOT_TOKEN_PEPPER: secret,
  },
  'CHAT_PHASE7_BOT_FOUNDATION_ENABLED requires CHAT_PHASE7_BOT_GOVERNANCE_ENABLED=true in production',
  'public bot foundation requires governance controls'
);

expectError(
  {
    ...baseProductionEnv,
    CHAT_PHASE7_BOT_FOUNDATION_ENABLED: 'false',
    CHAT_PHASE7_BOT_GOVERNANCE_ENABLED: 'true',
    CHAT_BOT_TOKEN_PEPPER: secret,
  },
  'CHAT_PHASE7_BOT_GOVERNANCE_ENABLED requires CHAT_PHASE7_BOT_FOUNDATION_ENABLED=true',
  'bot governance cannot run without bot identity foundation'
);

expectValid(
  {
    ...baseProductionEnv,
    CHAT_PHASE7_BOT_FOUNDATION_ENABLED: 'true',
    CHAT_PHASE7_BOT_GOVERNANCE_ENABLED: 'true',
    CHAT_BOT_TOKEN_PEPPER: secret,
  },
  'production bot foundation accepts governance and distributed Redis prerequisites'
);

expectError(
  {
    ...baseProductionEnv,
    CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED: 'sometimes',
  },
  'CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED must be true or false',
  'operational telemetry has an explicit boolean release switch'
);

expectValid(
  {
    ...baseProductionEnv,
    CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED: 'true',
    CHAT_OPERATIONAL_SAMPLE_LIMIT: '1000',
    CHAT_OPERATIONAL_LOG_SLOW_MS: '1200',
    CHAT_SOCKET_RECEIPT_ACK_ENABLED: 'true',
    CHAT_SOCKET_RECEIPT_ACK_TIMEOUT_MS: '5000',
    CHAT_PHASE9_BACKLOG_PROBE_ENABLED: 'true',
    CHAT_OPERATIONAL_BACKLOG_PROBE_INTERVAL_MS: '60000',
    CHAT_OPERATIONAL_OUTBOX_BACKLOG_WARN: '100',
    CHAT_OPERATIONAL_OUTBOX_OLDEST_WARN_MS: '60000',
    CHAT_PHASE9_SYNC_COMPLETION_EVIDENCE_ENABLED: 'true',
    CHAT_SYNC_EVIDENCE_MAX_RUN_MS: '300000',
  },
  'bounded local operational telemetry accepts explicit production configuration without claiming distributed evidence'
);

expectError(
  {
    ...baseProductionEnv,
    CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED: 'false',
    CHAT_SOCKET_RECEIPT_ACK_ENABLED: 'true',
  },
  'CHAT_SOCKET_RECEIPT_ACK_ENABLED requires CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED=true',
  'socket receipt evidence cannot be enabled without operational telemetry'
);

expectError(
  {
    ...baseProductionEnv,
    CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED: 'false',
    CHAT_PHASE9_BACKLOG_PROBE_ENABLED: 'true',
  },
  'CHAT_PHASE9_BACKLOG_PROBE_ENABLED requires CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED=true',
  'backlog probes cannot be enabled without operational telemetry'
);

expectError(
  { ...baseProductionEnv, CHAT_PHASE9_PUSH_BACKLOG_PROBE_ENABLED: 'true' },
  'CHAT_PHASE9_PUSH_BACKLOG_PROBE_ENABLED requires CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED=true',
  'push backlog sampling requires telemetry'
);
expectError(
  { ...baseProductionEnv, CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED: 'true', CHAT_PHASE9_PUSH_BACKLOG_PROBE_ENABLED: 'true' },
  'CHAT_PHASE9_PUSH_BACKLOG_PROBE_ENABLED requires CHAT_PHASE2_PUSH_ENABLED=true',
  'push backlog sampling requires the push feature'
);

expectError(
  {
    ...baseProductionEnv,
    CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED: 'false',
    CHAT_PHASE9_SYNC_COMPLETION_EVIDENCE_ENABLED: 'true',
  },
  'CHAT_PHASE9_SYNC_COMPLETION_EVIDENCE_ENABLED requires CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED=true',
  'sync completion evidence cannot be enabled without operational telemetry'
);

expectError(
  {
    ...baseProductionEnv,
    CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED: 'true',
    CHAT_PHASE9_OPERATIONAL_EXPORT_ENABLED: 'true',
    CHAT_OPERATIONAL_EXPORT_URL: 'http://localhost:4318/v1/chat',
    CHAT_OPERATIONAL_EXPORT_BEARER_TOKEN: secret,
  },
  'CHAT_OPERATIONAL_EXPORT_URL must be a non-local HTTPS URL without credentials or fragment',
  'operational export rejects plaintext and local production collectors'
);

expectError(
  {
    ...baseProductionEnv,
    CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED: 'false',
    CHAT_PHASE9_OPERATIONAL_EXPORT_ENABLED: 'true',
    CHAT_OPERATIONAL_EXPORT_URL: 'https://telemetry.example.test/v1/chat',
    CHAT_OPERATIONAL_EXPORT_BEARER_TOKEN: secret,
  },
  'CHAT_PHASE9_OPERATIONAL_EXPORT_ENABLED requires CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED=true',
  'operational export cannot run while its source telemetry is disabled'
);

expectValid(
  {
    ...baseProductionEnv,
    CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED: 'true',
    CHAT_PHASE9_OPERATIONAL_EXPORT_ENABLED: 'true',
    CHAT_OPERATIONAL_EXPORT_URL: 'https://telemetry.example.test/v1/chat',
    CHAT_OPERATIONAL_EXPORT_BEARER_TOKEN: secret,
    CHAT_OPERATIONAL_EXPORT_INTERVAL_MS: '60000',
    CHAT_OPERATIONAL_EXPORT_TIMEOUT_MS: '5000',
    CHAT_OPERATIONAL_ALERT_MIN_SAMPLES: '50',
  },
  'operational export accepts an authenticated HTTPS collector with bounded intervals'
);

expectError(
  {
    ...baseProductionEnv,
    CHAT_PHASE9_STAGED_ROLLOUT_ENABLED: 'true',
    CHAT_ROLLOUT_STAGE: 'percentage',
    CHAT_ROLLOUT_PERCENT: '10',
    CHAT_ROLLOUT_EMERGENCY_PAUSED: 'false',
  },
  'CHAT_PHASE9_STAGED_ROLLOUT_ENABLED requires CHAT_ROLLOUT_HASH_SECRET',
  'staged percentage rollout requires a stable private cohort key'
);

expectValid(
  {
    ...baseProductionEnv,
    CHAT_PHASE9_STAGED_ROLLOUT_ENABLED: 'true',
    CHAT_ROLLOUT_STAGE: 'staff',
    CHAT_ROLLOUT_PERCENT: '0',
    CHAT_ROLLOUT_EMERGENCY_PAUSED: 'true',
    CHAT_ROLLOUT_HASH_SECRET: secret,
  },
  'staged rollout accepts a fail-closed staff configuration with emergency pause'
);

console.log('env validation CSP guard smoke ok');
