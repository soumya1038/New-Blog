// Preload only in the local rehearsal children. Refuse external TCP
// destinations even if an unrelated background job tries to contact one.
const net = require('node:net');
const assert = require('node:assert/strict');
assert.equal(process.env.NODE_ENV, 'development');
assert.equal(process.env.BACKEND_BIND_HOST, '127.0.0.1');
assert.equal(process.env.OFFER_CAMPAIGNS_ENABLED, 'false');
assert.equal(process.env.RAZORPAYX_AUTO_PAYOUTS, 'false');
assert.equal(process.env.OFFER_PROVIDER_CHECKS, 'off');
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof options === 'object' ? options?.host : args[1];
  if (host !== '127.0.0.1') throw Error('External connection disabled in release rehearsal');
  return connect.apply(this, args);
};
