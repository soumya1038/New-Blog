#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const {
  recordChatOperation,
} = require('../utils/chatOperationalTelemetry');

const EVIDENCE_SCHEMA = 'lekhon.chat.migration-run.v1';
const SCRIPT_PATTERN = /^migrate[A-Za-z0-9]+\.js$/;
const WRAPPER_FLAGS = new Set([
  '--allow-execute',
  '--confirm-chat-migration-runner',
  '--confirm-production-shaped-migration',
]);

const argumentValue = (args, name) => {
  const inline = args.find(argument => argument.startsWith(`${name}=`));
  return inline ? inline.slice(name.length + 1) : '';
};

const buildMigrationCommand = ({
  args = process.argv.slice(2),
  environment = process.env,
} = {}) => {
  const scriptName = argumentValue(args, '--script');
  if (!SCRIPT_PATTERN.test(scriptName)) {
    throw new Error('A basename matching migrate*.js is required');
  }
  const scriptsDirectory = path.resolve(__dirname);
  const scriptPath = path.resolve(scriptsDirectory, scriptName);
  if (
    path.dirname(scriptPath) !== scriptsDirectory
    || !fs.existsSync(scriptPath)
  ) {
    throw new Error('Migration script is not an allowed local migration');
  }

  const forwardedArgs = args.filter(argument => (
    !argument.startsWith('--script=')
    && !WRAPPER_FLAGS.has(argument)
  ));
  const execute = forwardedArgs.includes('--execute');
  const rollback = forwardedArgs.includes('--rollback');
  if (execute && rollback) throw new Error('Choose either --execute or --rollback');
  const writes = execute || rollback;
  if (
    writes
    && (
      !args.includes('--allow-execute')
      || !args.includes('--confirm-chat-migration-runner')
    )
  ) {
    throw new Error(
      'Write mode requires --allow-execute and --confirm-chat-migration-runner'
    );
  }
  if (
    writes
    && environment.NODE_ENV === 'production'
    && !args.includes('--confirm-production-shaped-migration')
  ) {
    throw new Error(
      'Production write mode requires --confirm-production-shaped-migration'
    );
  }

  return {
    scriptName,
    scriptPath,
    forwardedArgs,
    mode: rollback ? 'rollback' : execute ? 'execute' : 'dry-run',
  };
};

const buildEvidence = ({
  command,
  startedAt,
  endedAt,
  exitCode,
  signal = null,
} = {}) => ({
  schema: EVIDENCE_SCHEMA,
  migration: command.scriptName.replace(/\.js$/, ''),
  mode: command.mode,
  started_at: startedAt.toISOString(),
  ended_at: endedAt.toISOString(),
  duration_ms: Math.max(0, endedAt.getTime() - startedAt.getTime()),
  exit_code: Number.isSafeInteger(exitCode) ? exitCode : 1,
  signal: signal || null,
  output_capture: 'inherited_not_embedded',
  contains_domain_data: false,
  production_slo_evidence: false,
});

const runMigrationWithEvidence = ({
  command,
  spawnImpl = spawn,
  now = () => new Date(),
  output = value => console.log(JSON.stringify(value)),
} = {}) => new Promise((resolve, reject) => {
  const startedAt = now();
  const startedHr = process.hrtime.bigint();
  const child = spawnImpl(
    process.execPath,
    [command.scriptPath, ...command.forwardedArgs],
    {
      cwd: path.resolve(__dirname, '..'),
      env: process.env,
      shell: false,
      stdio: 'inherit',
    }
  );
  child.once('error', reject);
  child.once('exit', (code, signal) => {
    const endedAt = now();
    const exitCode = Number.isSafeInteger(code) ? code : 1;
    const evidence = buildEvidence({
      command,
      startedAt,
      endedAt,
      exitCode,
      signal,
    });
    recordChatOperation({
      service: 'migrations',
      operation: 'migration_run',
      outcome: exitCode === 0 ? 'success' : 'server_error',
      durationMs: Number(process.hrtime.bigint() - startedHr) / 1e6,
      emitLog: true,
    });
    output(evidence);
    resolve(evidence);
  });
});

const main = async () => {
  const command = buildMigrationCommand();
  const evidence = await runMigrationWithEvidence({ command });
  process.exitCode = evidence.exit_code;
};

if (require.main === module) {
  main().catch(error => {
    console.error('[chat-migration-evidence] Runner failed:', error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  EVIDENCE_SCHEMA,
  buildEvidence,
  buildMigrationCommand,
  runMigrationWithEvidence,
};
