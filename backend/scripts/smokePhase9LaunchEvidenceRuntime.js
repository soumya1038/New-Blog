#!/usr/bin/env node
const assert = require('assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  LAUNCH_EVIDENCE_SCHEMA,
  REQUIRED_APPROVAL_ROLES,
  REQUIRED_EXERCISES,
  REQUIRED_SLO_JOURNEYS,
  validateChatLaunchEvidence,
} = require('../utils/chatLaunchEvidence');

const now = '2026-07-28T18:00:00.000Z';
const referenceFor = name => `evidence/phase9/${name}.json`;
const measurementsAtTarget = {
  message_acceptance: { sampleCount: 1000, p95Ms: 500, p99Ms: 1500 },
  online_delivery: { sampleCount: 1000, p95Ms: 1000, p99Ms: 3000 },
  reconnect_catchup: { sampleCount: 1000, p95Ms: 5000 },
  recent_history: { sampleCount: 1000, p95Ms: 1500 },
  search: { sampleCount: 1000, p95Ms: 2000 },
  push_handoff: { sampleCount: 1000, p95Ms: 5000 },
  direct_call_setup: { sampleCount: 1000, p95Ms: 5000 },
  group_call_join: { sampleCount: 1000, p95Ms: 8000 },
  messaging_availability: { eligibleCount: 2000, successCount: 1999 },
  history_availability: { eligibleCount: 1000, successCount: 999 },
  acknowledged_durability: { acknowledgedCount: 1000, lostCount: 0 },
};
const validEvidence = {
  schema: LAUNCH_EVIDENCE_SCHEMA,
  commitSha: 'a'.repeat(40),
  generatedAt: now,
  environment: {
    productionShaped: true,
    applicationInstances: 3,
    realRedis: true,
    providerBackupRestore: true,
    externalMediaVerified: true,
    region: 'ap-south',
  },
  approvals: REQUIRED_APPROVAL_ROLES.map(role => ({
    role,
    approver: `${role}-owner`,
    status: 'approved',
    approvedAt: now,
    evidenceRef: referenceFor(`approval-${role}`),
  })),
  exercises: REQUIRED_EXERCISES.map(name => ({
    name,
    status: 'passed',
    completedAt: now,
    evidenceRef: referenceFor(`exercise-${name}`),
  })),
  slos: REQUIRED_SLO_JOURNEYS.map(journey => ({
    journey,
    status: 'passed',
    completedAt: now,
    evidenceRef: referenceFor(`slo-${journey}`),
    measurements: measurementsAtTarget[journey],
  })),
  supportedLimits: [{
    name: 'concurrent sockets',
    measuredValue: 5000,
    unit: 'connections',
    evidenceRef: referenceFor('limit-concurrent-sockets'),
  }],
  exceptions: [],
};

const expectedCommit = 'a'.repeat(40);
assert.deepEqual(validateChatLaunchEvidence(validEvidence, expectedCommit), {
  valid: true,
  errors: [],
  summary: {
    approvals: REQUIRED_APPROVAL_ROLES.length,
    exercises: REQUIRED_EXERCISES.length,
    slos: REQUIRED_SLO_JOURNEYS.length,
    supportedLimits: 1,
    exceptions: 0,
  },
});

const incomplete = structuredClone(validEvidence);
incomplete.environment.providerBackupRestore = false;
incomplete.approvals[0].approver = 'TBD';
incomplete.exercises = incomplete.exercises.filter(
  exercise => exercise.name !== 'failover'
);
incomplete.slos[0].status = 'pending';
incomplete.supportedLimits[0].evidenceRef =
  'https://user:secret@example.test/evidence';
const rejected = validateChatLaunchEvidence(incomplete, expectedCommit);
assert.equal(rejected.valid, false);
assert.ok(rejected.errors.includes(
  'provider backup/restore evidence is required'
));
assert.ok(rejected.errors.includes(
  'approval product needs a named approver'
));
assert.ok(rejected.errors.includes('exercise failover is required'));
assert.ok(rejected.errors.includes(
  'slo message_acceptance has not passed'
));
assert.ok(rejected.errors.includes(
  'each supported limit needs name, value, unit and evidenceRef'
));

assert.ok(validateChatLaunchEvidence(validEvidence).errors.includes('a full expected release commit SHA is required'));
assert.ok(validateChatLaunchEvidence(validEvidence, 'b'.repeat(40)).errors.includes('commitSha does not match the expected release commit'));

const rejects = (change, expectedError) => {
  const invalid = structuredClone(validEvidence);
  change(invalid);
  const result = validateChatLaunchEvidence(invalid, expectedCommit);
  assert.equal(result.valid, false);
  assert.ok(result.errors.includes(expectedError), JSON.stringify(result.errors));
};
rejects(evidence => evidence.approvals.unshift({ ...evidence.approvals[0], status: 'pending' }), 'approval product is duplicated');
rejects(evidence => { evidence.exercises[0].status = 'approved'; }, 'exercise load has not passed');
rejects(evidence => { evidence.approvals[0].status = 'passed'; }, 'approval product has not been approved');
rejects(evidence => { evidence.approvals[0].completedAt = now; delete evidence.approvals[0].approvedAt; }, 'approval product needs an ISO timestamp');
rejects(evidence => { evidence.slos[0].completedAt = '2026-07-29T18:00:00.000Z'; }, 'slo message_acceptance is dated after the manifest');
rejects(evidence => { evidence.generatedAt = '9999-12-31T23:59:59.000Z'; }, 'generatedAt must not be in the future');
rejects(evidence => { evidence.generatedAt = { toString: null }; }, 'generatedAt must be an ISO timestamp');
rejects(evidence => { evidence.slos.push({ journey: 'fixture-private-value' }); }, 'slo contains an unknown record');
rejects(evidence => { evidence.exercises[0].evidenceRef = 'PENDING'; }, 'exercise load needs a safe evidenceRef');
for (const measuredValue of [null, '5000', 0, -1]) {
  rejects(evidence => { evidence.supportedLimits[0].measuredValue = measuredValue; }, 'each supported limit needs name, value, unit and evidenceRef');
}
rejects(evidence => { evidence.exceptions = {}; }, 'exceptions must be an array');
rejects(evidence => { evidence.schema = 'lekhon.chat.launch-evidence.v1'; }, 'schema must be lekhon.chat.launch-evidence.v2');
const slo = (evidence, journey) => evidence.slos.find(row => row.journey === journey);
rejects(evidence => { delete slo(evidence, 'message_acceptance').measurements; }, 'slo message_acceptance needs measurements');
for (const [journey, sample] of Object.entries(measurementsAtTarget)) {
  if (sample.p95Ms !== undefined) {
    rejects(evidence => { slo(evidence, journey).measurements.p95Ms += 1; }, `slo ${journey} measured p95 exceeds ${sample.p95Ms} ms`);
    if (sample.p99Ms !== undefined) {
      rejects(evidence => { slo(evidence, journey).measurements.p99Ms += 1; }, `slo ${journey} measured p99 exceeds ${sample.p99Ms} ms`);
    }
  }
  if (sample.eligibleCount) {
    rejects(evidence => { slo(evidence, journey).measurements.successCount -= 1; }, `slo ${journey} measured availability is below the target`);
  }
}
for (const fields of [{ sampleCount: 0 }, { p95Ms: '500' }, { p99Ms: 499 }, { p99Ms: null }]) {
  rejects(evidence => { Object.assign(slo(evidence, 'message_acceptance').measurements, fields); },
    'slo message_acceptance needs a positive sampleCount and valid latency percentiles in ms');
}
rejects(evidence => { slo(evidence, 'messaging_availability').measurements.eligibleCount = 0; }, 'slo messaging_availability needs valid eligibleCount and successCount');
rejects(evidence => { slo(evidence, 'history_availability').measurements.successCount = 1001; }, 'slo history_availability needs valid eligibleCount and successCount');
rejects(evidence => { slo(evidence, 'acknowledged_durability').measurements.lostCount = 1; }, 'slo acknowledged_durability recorded acknowledged loss');
rejects(evidence => { slo(evidence, 'acknowledged_durability').measurements.acknowledgedCount = 0; }, 'slo acknowledged_durability needs valid acknowledgedCount and lostCount');

const verifyScript = path.join(__dirname, 'verifyChatLaunchEvidence.js');
const template = path.join(__dirname, '..', '..', 'docs', 'telegram-chat-implementation', 'phase9-launch-evidence.template.json');
const verify = (...args) => spawnSync(process.execPath, [verifyScript, `--file=${template}`, ...args], { encoding: 'utf8', timeout: 5000 });
const missingExpectedCommit = verify();
assert.equal(missingExpectedCommit.status, 1);
assert.match(missingExpectedCommit.stderr, /--expected-commit=/);
const unfilledTemplate = verify(`--expected-commit=${expectedCommit}`);
assert.equal(unfilledTemplate.status, 1);
assert.ok(JSON.parse(unfilledTemplate.stderr).errors.includes('commitSha does not match the expected release commit'));
const fixtureDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'lekhon-launch-evidence-fixture-'));
const fixtureFile = path.join(fixtureDirectory, 'synthetic.json');
try {
  fs.writeFileSync(fixtureFile, JSON.stringify(validEvidence));
  const verified = spawnSync(process.execPath, [verifyScript, `--file=${fixtureFile}`, `--expected-commit=${expectedCommit}`], { encoding: 'utf8', timeout: 5000 });
  assert.equal(verified.status, 0, verified.stderr);
  assert.ok(!verified.stdout.includes('product-owner'));
} finally {
  if (fs.existsSync(fixtureFile)) fs.unlinkSync(fixtureFile);
  fs.rmdirSync(fixtureDirectory);
}

console.log('Phase 9 launch manifest enforces measured SLO limits, deployed commit, approval chronology and topology fields.');
