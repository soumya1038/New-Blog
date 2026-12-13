#!/usr/bin/env node

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { createECDH, randomBytes } = require('node:crypto');
const { EventEmitter } = require('node:events');
const webpush = require('web-push');
const { sendWebPushRequest } = require('../services/chatWebPushTransport');

const read = relative => fs.readFileSync(path.join(__dirname, '..', relative), 'utf8');
const service = read('services/chatPushService.js');
const controller = read('controllers/chatPushController.js');
const device = read('models/DeviceSession.js');
const delivery = read('models/ChatPushDelivery.js');
const env = read('utils/envValidation.js');

assert.match(service, /event\.payload\?\.silent === true/);
assert.match(service, /id !== String\(event\.payload\?\.senderId/);
assert.match(service, /notificationLevel !== 'mentions' \|\| mentioned\.has/);
assert.match(service, /notificationLevel === 'muted'/);
assert.match(service, /title: 'New message'/);
assert.match(service, /body: 'Open Lekhon to view it'/);
assert.doesNotMatch(service, /payload\?\.(content|senderName|senderUsername)/);
assert.match(service, /permanentProviderError/);
assert.match(controller, /encrypt\(serialized\)/);
assert.match(controller, /tokenHash\(serialized\)/);
assert.match(controller, /membership\.notification_changed/);
assert.match(device, /pushTokenEncrypted:[\s\S]*select: false/);
assert.match(device, /device_push_token_unique/);
assert.match(delivery, /chat_push_delivery_unique/);
assert.match(delivery, /payload:[\s\S]*select: false/);
assert.match(env, /WEB_PUSH_VAPID_PRIVATE_KEY/);

const verifyTransport = async () => {
  const keys = webpush.generateVAPIDKeys();
  webpush.setVapidDetails('mailto:push@example.test', keys.publicKey, keys.privateKey);
  const subscription = {
    endpoint: 'https://push.example.test/opaque?fixture=1',
    keys: { p256dh: createECDH('prime256v1').generateKeys().toString('base64url'), auth: randomBytes(16).toString('base64url') },
  };
  const signal = new AbortController().signal;
  const options = { TTL: 60, urgency: 'high', topic: 'fixture' };
  let requests = 0;
  let statusCode = 201;
  let closed = 0;
  const request = (requestOptions, respond) => {
    requests += 1;
    assert.equal(requestOptions.servername, 'push.example.test');
    assert.equal(requestOptions.path, '/opaque?fixture=1');
    assert.equal(requestOptions.signal, signal);
    assert.equal(requestOptions.agent, false);
    requestOptions.lookup('push.example.test', {}, (error, address, family) => {
      assert.equal(error, null);
      assert.deepEqual([address, family], ['93.184.216.34', 4]);
    });
    const outgoing = new EventEmitter();
    outgoing.end = body => {
      assert.ok(Buffer.isBuffer(body));
      assert.equal(requestOptions.headers['Content-Encoding'], 'aes128gcm');
      respond({ statusCode, headers: {}, destroy: () => { closed += 1; } });
    };
    return outgoing;
  };
  const send = resolveAddresses => sendWebPushRequest(subscription, 'synthetic generic push', options, signal, { resolveAddresses, request });
  await assert.rejects(() => send(async () => [{ address: '127.0.0.1', family: 4 }]), { code: 'PUSH_ENDPOINT_UNSAFE' });
  assert.equal(requests, 0);
  const publicAddresses = async () => [{ address: '93.184.216.34', family: 4 }];
  assert.equal((await send(publicAddresses)).statusCode, 201);
  statusCode = 302;
  await assert.rejects(() => send(publicAddresses), { statusCode: 302 });
  assert.equal(requests, 2, 'Transport must not follow a redirect');
  assert.equal(closed, 2);
};

verifyTransport().then(() => console.log('chat push privacy, guarded Web Push transport and delivery guards ok')).catch(error => {
  console.error('[smoke-chat-push-guards] Failed:', error.message);
  process.exitCode = 1;
});
