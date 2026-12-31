// Render staging only. Run in a separate process before loading the API or
// worker. Never load dotenv, initialize jobs, change indexes or log data.
const { existsSync } = require('node:fs');
const { installedIssues } = require('./checkMarketplaceDeployment');
const { stagingIssues } = require('./checkMarketplaceStaging');

function startupIssues(env, role) {
  const sha = env.STAGING_EXPECTED_SHA;
  const issues = stagingIssues(env, role, sha, 'staging-' + sha, env.STAGING_API_ORIGIN,
    env.STAGING_MONGO_TARGET, env.STAGING_REDIS_TARGET);
  const api = role === 'server';
  if (env.RENDER_SERVICE_TYPE !== (api ? 'web' : 'worker') ||
      env.RENDER_SERVICE_NAME !== (api ? 'lekhon-staging-api' : 'lekhon-staging-worker') ||
      (api && env.RENDER_EXTERNAL_URL !== env.STAGING_API_ORIGIN)) issues.push('service');
  if (!/^https:\/\/[a-z0-9.-]+$/.test(env.STAGING_SITE_ORIGIN || '') ||
      env.FRONTEND_URL !== env.STAGING_SITE_ORIGIN || env.PUBLIC_SITE_URL !== env.STAGING_SITE_ORIGIN ||
      env.FRONTEND_URL_PROD || env.CORS_ALLOWED_ORIGINS) issues.push('site-origin');
  if (env.RAZORPAYX_ACCOUNT_NUMBER || env.SHIPROCKET_EMAIL || env.SHIPROCKET_PASSWORD ||
      env.MODERATION_REGISTRAR_URI || env.CATALOG_SHIPROCKET_SANDBOX_ENABLED === 'true') {
    issues.push('extra-provider');
  }
  if (env.NODE_TLS_REJECT_UNAUTHORIZED === '0') issues.push('tls');
  if (env.OFFER_RECONCILIATION_ALERTS !== 'true' || env.SENTRY_ENVIRONMENT !== 'staging') {
    issues.push('alert-settings');
  }
  if (api && !env.GROQ_API_KEY?.trim()) issues.push('api-config');
  try {
    const mongo = new URL(env.MONGODB_URI);
    const redis = new URL(env.REDIS_URL);
    if (!mongo.username || !mongo.password || !redis.password) issues.push('storage-auth');
    // Reject driver overrides, alternate paths and ambiguous duplicate settings.
    const options = new Set();
    for (const [key, value] of mongo.searchParams) {
      if (options.has(key) || !(
        (key === 'tls' && value === 'true') || (key === 'retryWrites' && value === 'true') ||
        (key === 'w' && value === 'majority') || (key === 'authSource' && value === 'admin') ||
        (['appName', 'replicaSet'].includes(key) && /^[\w.-]+$/.test(value))
      )) issues.push('mongo-options');
      options.add(key);
    }
    if (mongo.href !== env.MONGODB_URI || redis.href !== env.REDIS_URL) issues.push('storage-url');
  } catch { issues.push('storage-url'); }
  return [...new Set(issues)];
}

async function checkMongo(mongoose, dbName) {
  const db = mongoose.connection.db;
  if (db.databaseName !== dbName) return ['mongo-database'];
  const hello = await db.command({ hello: 1 }, { maxTimeMS: 3000 });
  if (!hello.setName || !hello.isWritablePrimary || !hello.logicalSessionTimeoutMinutes) {
    return ['mongo-primary'];
  }
  await require('../utils/mongoStartup').verifyFulfillmentIndexes();
  const indexes = await db.collection('messages').indexes({ maxTimeMS: 3000 });
  require('../utils/messageRetentionIndexes').assertMessageRetentionIndexes(indexes);
  return [];
}

function redisIssues(info) {
  const fields = new Set(info.split(/\r?\n/));
  const issues = [];
  if (!fields.has('role:master') || !fields.has('loading:0')) issues.push('redis-primary');
  if (!fields.has('maxmemory_policy:noeviction')) issues.push('redis-eviction');
  if (!fields.has('aof_enabled:1') || !fields.has('aof_last_write_status:ok')) issues.push('redis-persistence');
  return issues;
}

async function checkStorage(env) {
  const mongoose = require('mongoose');
  const Redis = require('ioredis');
  const redis = new Redis(env.REDIS_URL, {
    lazyConnect: true, connectTimeout: 5000, commandTimeout: 5000, retryStrategy: () => null,
    maxRetriesPerRequest: 0, enableOfflineQueue: false, enableReadyCheck: false,
  });
  redis.on('error', () => {}); // Report connection failures using fixed codes below.
  const issues = [];
  try {
    try {
      await mongoose.connect(env.MONGODB_URI, { autoIndex: false, autoCreate: false, maxPoolSize: 1,
        serverSelectionTimeoutMS: 5000, connectTimeoutMS: 5000, socketTimeoutMS: 5000 });
      issues.push(...await checkMongo(mongoose, new URL(env.MONGODB_URI).pathname.slice(1)));
    } catch { issues.push('mongo-or-indexes'); }
    try {
      await redis.connect();
      issues.push(...redisIssues(await redis.info()));
    } catch { issues.push('redis-unavailable'); }
    return issues;
  } finally {
    redis.disconnect();
    await mongoose.disconnect();
  }
}

module.exports = { startupIssues, checkMongo, redisIssues, checkStorage };

if (require.main === module) {
  const finish = issues => {
    console.log(JSON.stringify({ check: 'staging-startup', issues }));
    process.exitCode = issues.length ? 1 : 0;
  };
  const deadline = setTimeout(() => {
    finish(['deadline']);
    process.exit(1);
  }, 30000);
  (async () => {
    const issues = [...installedIssues(), ...startupIssues(process.env, process.argv[2])];
    if (existsSync('.env') || process.argv.length !== 3) issues.push('startup-input');
    finish(issues.length ? issues : await checkStorage(process.env));
  })().catch(() => finish(['startup-failed'])).finally(() => clearTimeout(deadline));
}
