#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const {
  validateChatLaunchEvidence,
} = require('../utils/chatLaunchEvidence');

const fileArgument = process.argv.find(argument =>
  argument.startsWith('--file=')
);
const requestedPath = fileArgument
  ? fileArgument.slice('--file='.length)
  : process.env.CHAT_PHASE9_LAUNCH_EVIDENCE_FILE;
if (!requestedPath) {
  throw new Error(
    'Provide --file=<launch-evidence.json> or CHAT_PHASE9_LAUNCH_EVIDENCE_FILE'
  );
}
const expectedCommit = process.argv.find(argument => argument.startsWith('--expected-commit='))
  ?.slice('--expected-commit='.length);
if (!expectedCommit) {
  console.error('Provide --expected-commit=<full deployed build Git SHA from the deployment record>');
  process.exit(1);
}
const evidencePath = path.resolve(process.cwd(), requestedPath);
if (!fs.existsSync(evidencePath)) {
  throw new Error('Launch evidence file does not exist');
}

let evidence;
try {
  evidence = JSON.parse(fs.readFileSync(evidencePath, 'utf8'));
} catch {
  console.error('Launch evidence could not be read as JSON');
  process.exit(1);
}
const result = validateChatLaunchEvidence(evidence, expectedCommit);
if (!result.valid) {
  console.error(JSON.stringify({
    result: 'chat launch evidence rejected',
    errors: result.errors,
    summary: result.summary,
  }, null, 2));
  process.exitCode = 1;
} else {
  console.log(JSON.stringify({
    result: 'chat launch evidence manifest checks passed',
    commitSha: evidence.commitSha,
    generatedAt: evidence.generatedAt,
    summary: result.summary,
  }, null, 2));
}
