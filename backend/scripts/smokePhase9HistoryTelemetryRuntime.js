#!/usr/bin/env node
const assert = require('assert/strict');

process.env.CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED = 'true';
process.env.CHAT_PHASE2_CHAT_ORGANIZATION_ENABLED = 'true';
process.env.ENCRYPTION_KEY = 'phase9-history-test-encryption-key-'.padEnd(
  48,
  'x'
);

const {
  getChatOperationalSnapshot,
  resetChatOperationalTelemetryForTests,
} = require('../utils/chatOperationalTelemetry');
const {
  getGroupMessages,
  getMessages,
  getSavedMessages,
} = require('../controllers/messageController');

const response = () => ({
  statusCode: 200,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});
const baseRequest = {
  user: { _id: '507f1f77bcf86cd799439011' },
  get() {
    return null;
  },
  operationalContext: {
    requestId: '9e1f1f4a-f466-4bea-b28f-1f0ca353afbd',
  },
};

resetChatOperationalTelemetryForTests();

Promise.resolve()
  .then(async () => {
    const directResponse = response();
    await getMessages({
      ...baseRequest,
      params: { userId: 'invalid' },
      query: {},
    }, directResponse);
    assert.equal(directResponse.statusCode, 400);

    const groupResponse = response();
    await getGroupMessages({
      ...baseRequest,
      params: { groupId: 'invalid' },
      query: { cursor: 'continuation-private' },
    }, groupResponse);
    assert.equal(groupResponse.statusCode, 400);

    const savedResponse = response();
    await getSavedMessages({
      ...baseRequest,
      params: {},
      query: { cursor: 'continuation-private' },
    }, savedResponse);
    assert.equal(savedResponse.statusCode, 400);

    const snapshot = getChatOperationalSnapshot();
    const firstPage = snapshot.records.find(record => (
      record.operation === 'history_first_page'
    ));
    const continuation = snapshot.records.find(record => (
      record.operation === 'history_continuation_page'
    ));
    assert.equal(firstPage.total, 1);
    assert.equal(firstPage.outcomes.client_error, 1);
    assert.equal(firstPage.eligible_availability_percent, null);
    assert.equal(continuation.total, 2);
    assert.equal(continuation.outcomes.client_error, 2);
    assert.equal(continuation.eligible_availability_percent, null);
    const serialized = JSON.stringify(snapshot);
    assert.doesNotMatch(serialized, /continuation-private/);
    assert.doesNotMatch(serialized, /507f1f77bcf86cd799439011/);
    console.log('phase9 direct/group/saved semantic first/continuation history operations, handled-client-error exclusion and identifier-free runtime smoke ok');
  })
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
