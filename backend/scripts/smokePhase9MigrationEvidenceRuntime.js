#!/usr/bin/env node
const assert = require('assert/strict');
const { EventEmitter } = require('events');

process.env.CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED = 'true';

const {
  getChatOperationalSnapshot,
  resetChatOperationalTelemetryForTests,
} = require('../utils/chatOperationalTelemetry');
const {
  EVIDENCE_SCHEMA,
  buildMigrationCommand,
  runMigrationWithEvidence,
} = require('./runChatMigrationWithEvidence');

resetChatOperationalTelemetryForTests();

assert.throws(
  () => buildMigrationCommand({ args: ['--script=../server.js'] }),
  /basename matching migrate/
);
assert.throws(
  () => buildMigrationCommand({
    args: [
      '--script=migrateConversationFoundation.js',
      '--execute',
    ],
  }),
  /requires --allow-execute/
);
assert.throws(
  () => buildMigrationCommand({
    args: [
      '--script=migrateConversationFoundation.js',
      '--execute',
      '--allow-execute',
      '--confirm-chat-migration-runner',
    ],
    environment: { NODE_ENV: 'production' },
  }),
  /requires --confirm-production-shaped-migration/
);
const rollbackArgs = ['--script=migrateLegacyMessageMutations.js', '--rollback', '--confirm-rollback-message-mutations'];
const writeFlags = ['--allow-execute', '--confirm-chat-migration-runner'];
assert.throws(() => buildMigrationCommand({ args: rollbackArgs }), /requires --allow-execute/);
assert.throws(() => buildMigrationCommand({ args: [...rollbackArgs, ...writeFlags], environment: { NODE_ENV: 'production' } }),
  /requires --confirm-production-shaped-migration/);
assert.throws(() => buildMigrationCommand({ args: [...rollbackArgs, '--execute', ...writeFlags] }), /Choose either/);
const rollbackCommand = buildMigrationCommand({ args: [...rollbackArgs, ...writeFlags, '--confirm-production-shaped-migration'], environment: { NODE_ENV: 'production' } });
assert.equal(rollbackCommand.mode, 'rollback');
assert.deepEqual(rollbackCommand.forwardedArgs, rollbackArgs.slice(1));

const command = buildMigrationCommand({
  args: [
    '--script=migrateConversationFoundation.js',
    '--limit=25',
  ],
});
let spawned = null;
const spawnImpl = (executable, args, options) => {
  spawned = { executable, args, options };
  const child = new EventEmitter();
  process.nextTick(() => child.emit('exit', 0, null));
  return child;
};
const times = [
  new Date('2026-07-28T12:00:00.000Z'),
  new Date('2026-07-28T12:00:02.500Z'),
];

Promise.resolve()
  .then(async () => {
    const evidence = await runMigrationWithEvidence({
      command,
      spawnImpl,
      now: () => times.shift(),
      output: () => {},
    });
    assert.equal(evidence.schema, EVIDENCE_SCHEMA);
    assert.equal(evidence.mode, 'dry-run');
    assert.equal(evidence.duration_ms, 2500);
    assert.equal(evidence.exit_code, 0);
    assert.equal(evidence.contains_domain_data, false);
    assert.equal(evidence.production_slo_evidence, false);
    assert.equal(spawned.options.shell, false);
    assert.equal(spawned.options.stdio, 'inherit');
    assert.deepEqual(spawned.args.slice(1), ['--limit=25']);
    const metric = getChatOperationalSnapshot().records.find(record => (
      record.service === 'migrations'
      && record.operation === 'migration_run'
    ));
    assert.equal(metric.total, 1);
    assert.equal(metric.outcomes.success, 1);
    assert.equal(
      JSON.stringify(evidence).includes('MONGODB_URI'),
      false
    );
    console.log('phase9 no-shell migration dry-run/execute/rollback gates, content-free elapsed evidence and semantic outcome runtime smoke ok');
  })
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
