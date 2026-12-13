#!/usr/bin/env node
const assert = require('assert/strict');
const {
  redactOperationalText,
  sanitizeOperationalValue,
  sanitizeSentryCaptureContext,
  sanitizeSentryEvent,
} = require('../utils/operationalPrivacy');

const objectId = '507f1f77bcf86cd799439011';
const uuid = '05d35e8e-91fb-43f3-a0bd-9a901fc5cff8';
const email = 'person@example.com';
const jwt =
  'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJwcml2YXRlIn0.signaturevalue';

const redacted = redactOperationalText(
  `failure ${objectId} ${uuid} ${email} Bearer ${jwt}`
);
assert.doesNotMatch(redacted, new RegExp(objectId));
assert.doesNotMatch(redacted, new RegExp(uuid));
assert.doesNotMatch(redacted, /person@example\.com/);
assert.doesNotMatch(redacted, /signaturevalue/);

const sanitizedValue = sanitizeOperationalValue({
  service: 'messaging',
  operation: 'message_acceptance',
  token: 'secret-token',
  message: 'private chat content',
  nested: {
    conversationId: objectId,
    error_code: 'PROVIDER_TIMEOUT',
    detail: 'private chat content under a generic key',
  },
});
assert.equal(sanitizedValue.service, 'messaging');
assert.equal(sanitizedValue.operation, 'message_acceptance');
assert.equal(sanitizedValue.token, undefined);
assert.equal(sanitizedValue.message, undefined);
assert.equal(sanitizedValue.nested.conversationId, undefined);
assert.equal(sanitizedValue.nested.error_code, 'PROVIDER_TIMEOUT');
assert.equal(sanitizedValue.nested.detail, '[redacted-text]');

const event = sanitizeSentryEvent({
  message: `Invalid message content for ${email}`,
  transaction: `/api/messages/${objectId}?token=secret`,
  user: { id: objectId, email },
  request: {
    method: 'POST',
    url: `/api/messages/${objectId}?token=secret`,
    headers: { authorization: `Bearer ${jwt}` },
    data: { content: 'private chat content' },
    cookies: { session: 'secret' },
  },
  tags: {
    service: 'messaging',
    user_id: objectId,
  },
  extra: {
    operation: 'message_acceptance',
    requestBody: 'private chat content',
  },
  breadcrumbs: [{
    category: 'http',
    level: 'error',
    message: 'private chat content',
    data: { url: `/api/messages/${objectId}` },
  }],
  exception: {
    values: [{
      type: 'ValidationError',
      value: `private chat content ${email}`,
    }],
  },
});

const serializedEvent = JSON.stringify(event);
assert.equal(event.user, undefined);
assert.deepEqual(event.request, { method: 'POST' });
assert.equal(event.message, '[redacted-error-message]');
assert.equal(event.tags.service, 'messaging');
assert.equal(event.tags.user_id, undefined);
assert.equal(event.extra.requestBody, undefined);
assert.equal(event.breadcrumbs[0].message, undefined);
assert.equal(
  event.exception.values[0].value,
  '[redacted-error-message]'
);
assert.doesNotMatch(serializedEvent, /private chat content/);
assert.doesNotMatch(serializedEvent, /person@example\.com/);
assert.doesNotMatch(serializedEvent, new RegExp(objectId));
assert.doesNotMatch(serializedEvent, /signaturevalue/);
assert.doesNotMatch(serializedEvent, /token=secret/);

const captureContext = sanitizeSentryCaptureContext({
  tags: { service: 'bots', userId: objectId },
  extras: { operation: 'bot_update_delivery', body: 'private' },
  user: { id: objectId },
  level: 'warning',
});
assert.deepEqual(captureContext, {
  tags: { service: 'bots' },
  extras: { operation: 'bot_update_delivery' },
  level: 'warning',
});

console.log('phase9 Sentry request, identity, content, credential and diagnostic context redaction runtime smoke ok');
