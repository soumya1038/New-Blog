#!/usr/bin/env node
process.env.CHAT_PHASE5_DIRECT_CALL_SAFETY_ENABLED = 'true';

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const DirectCallDiagnosticSubmission = require('../models/DirectCallDiagnosticSubmission');
const DirectCallReport = require('../models/DirectCallReport');

const read = relativePath => fs.readFileSync(
  path.resolve(__dirname, '..', relativePath),
  'utf8'
);
const indexByName = (model, name) => model.schema.indexes()
  .find(([, options]) => options?.name === name);

for (const [model, names] of [
  [DirectCallReport, [
    'direct_call_report_id_unique',
    'direct_call_report_client_id_unique',
    'direct_call_reporter_session_unique',
    'direct_call_report_review_queue_idx',
    'direct_call_report_retention_idx',
  ]],
  [DirectCallDiagnosticSubmission, [
    'direct_call_diagnostic_id_unique',
    'direct_call_diagnostic_client_id_unique',
    'direct_call_diagnostic_participant_unique',
    'direct_call_diagnostic_timeline_idx',
    'direct_call_diagnostic_retention_idx',
  ]],
]) {
  names.forEach(name => assert.ok(indexByName(model, name), name));
  assert.equal(
    model.schema.indexes().some(([, options]) => options?.expireAfterSeconds !== undefined),
    false
  );
}

for (const [model, fields] of [
  [DirectCallReport, [
    'payloadHash',
    'reporter',
    'reportedUser',
    'detailsEncrypted',
    'reviewer',
    'resolutionEncrypted',
  ]],
  [DirectCallDiagnosticSubmission, [
    'payloadHash',
    'submittedBy',
    'diagnosticNoteEncrypted',
  ]],
]) {
  fields.forEach(field => assert.equal(model.schema.path(field)?.options?.select, false));
}

for (const forbidden of [
  'candidate',
  'candidatePair',
  'localAddress',
  'remoteAddress',
  'localIp',
  'remoteIp',
  'sdp',
  'userAgent',
  'deviceModel',
  'networkName',
  'ssid',
]) {
  assert.equal(DirectCallDiagnosticSubmission.schema.path(forbidden), undefined);
}

const service = read('services/directCallSafetyService.js');
const routes = read('routes/callRoutes.js');
const environment = read('utils/envValidation.js');
const indexes = read('createIndexes.js');
const accountCleanup = read('services/directCallSessionService.js');

assert.match(service, /Explicit diagnostic consent is required/);
assert.match(service, /DIAGNOSTIC_FIELD_FORBIDDEN/);
assert.match(service, /PLATFORM_ADMIN_REQUIRED/);
assert.match(service, /smallGroupsSuppressed: true/);
assert.match(service, /submittedBy: submitter/);
assert.match(service, /detailsEncrypted: encrypt/);
assert.match(service, /diagnosticNoteEncrypted: encrypt/);
assert.match(service, /deletedBy: \{ \$ne: user \}/);
assert.match(routes, /\/v2\/sessions\/:callId\/reports/);
assert.match(routes, /\/v2\/sessions\/:callId\/diagnostics/);
assert.match(routes, /\/v2\/moderation\/reports', adminAuth/);
assert.match(routes, /\/v2\/diagnostics\/aggregate', adminAuth/);
assert.match(environment, /CHAT_PHASE5_DIRECT_CALL_SAFETY_ENABLED requires CHAT_PHASE5_DIRECT_CALL_FOUNDATION_ENABLED=true/);
assert.match(indexes, /direct_call_diagnostic_participant_unique/);
assert.match(accountCleanup, /DirectCallReport\.deleteMany/);
assert.match(accountCleanup, /DirectCallDiagnosticSubmission\.deleteMany/);

console.log('participant history, confidential call reports, platform review, explicit-consent bounded diagnostics, small-sample aggregate privacy, retention review and account cleanup guards smoke ok');
