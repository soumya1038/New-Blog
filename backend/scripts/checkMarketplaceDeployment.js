// Offline, read-only checks for an isolated Render rehearsal. Never read
// .env or echo supplied values. Health and storage still need separate probes.
const { validateEnvironment } = require('../utils/envValidation');
const lock = require('../package-lock.json').packages;

function installedIssues(read = name => require(name + '/package.json').version) {
  const issues = [];
  if (process.versions.node.split('.')[0] !== '24') issues.push('node-version');
  for (const name of ['axios', 'bullmq', 'express', 'ioredis', 'mongoose', 'multer', 'razorpay', 'socket.io']) {
    const version = lock['node_modules/' + name]?.version;
    try {
      if (!version || read(name) !== version) issues.push('dependency-' + name);
    } catch { issues.push('dependency-' + name); }
  }
  return issues;
}

function profileIssues(env, profile, expectedCommit, expectedScope) {
  const issues = [];
  if (!['server', 'worker'].includes(profile)) return ['profile'];
  if (!/^[a-f0-9]{40}$/.test(expectedCommit || '') || env.RENDER_GIT_COMMIT !== expectedCommit ||
      env.RENDER_GIT_BRANCH !== 'development') issues.push('revision');
  if (!expectedScope || env.FINANCIAL_MONITOR_SCOPE !== expectedScope) issues.push('worker-scope');
  if (env.NODE_ENV !== 'production' || env.LOCAL_MARKETPLACE_SERVICES === 'true') issues.push('runtime');
  if (!validateEnvironment({ profile, env }).ok) issues.push('environment');
  if (env.MONGODB_SCHEMA_MODE !== 'provisioned') issues.push('schema-mode');
  if (env.QUEUE_ENABLED !== 'true' || env.QUEUE_START_WORKERS_IN_API !== 'false') issues.push('queue');
  if (env.FINANCIAL_MONITOR_ENABLED !== 'true' || env.FINANCIAL_RECOVERY_ENABLED !== 'true' ||
      env.OFFER_RECONCILIATION_ENABLED !== 'true') issues.push('monitoring');
  if (env.OFFER_CAMPAIGNS_ENABLED !== 'false' || env.RAZORPAYX_AUTO_PAYOUTS !== 'false') issues.push('billing');
  if (!/^rzp_test_[a-zA-Z0-9]+$/.test(env.RAZORPAY_KEY_ID || '') ||
      !['test', 'off'].includes(env.OFFER_PROVIDER_CHECKS)) issues.push('provider-mode');
  return issues;
}

module.exports = { installedIssues, profileIssues };

if (require.main === module) {
  const [target, profile, commit, scope, ...extra] = process.argv.slice(2);
  try {
    const issues = installedIssues();
    if (target === '--render' && !extra.length) issues.push(...profileIssues(process.env, profile, commit, scope));
    else if (target !== '--installed' || process.argv.length !== 3) issues.push('arguments');
    console.log(JSON.stringify({ check: target === '--installed' ? 'dependencies' : 'rehearsal', issues }));
    if (issues.length) process.exitCode = 1;
  } catch {
    console.error('Unable to validate candidate configuration');
    process.exitCode = 1;
  }
}
