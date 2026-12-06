const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { isPublicAddress, normalizePreviewUrl } = require('../services/linkPreviewResolver');

for (const address of ['127.0.0.1', '10.0.0.1', '169.254.169.254', '192.168.1.2', '::1', 'fc00::1', 'fe80::1', 'ff02::1', '2001:db8::1']) {
  assert.strictEqual(isPublicAddress(address), false, `${address} must be rejected`);
}
for (const address of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) {
  assert.strictEqual(isPublicAddress(address), true, `${address} must be accepted`);
}
for (const url of ['http://example.com', 'https://user:pass@example.com', 'https://example.com:8443']) {
  assert.throws(() => normalizePreviewUrl(url));
}
assert.strictEqual(normalizePreviewUrl('https://example.com/path#fragment').href, 'https://example.com/path');

const resolverSource = fs.readFileSync(path.join(__dirname, '../services/linkPreviewResolver.js'), 'utf8');
assert.match(resolverSource, /lookup\(url\.hostname, \{ all: true/);
assert.match(resolverSource, /addresses\.some\(item => !isPublicAddress/);
assert.match(resolverSource, /lookup: \(_hostname, _options, callback\)/);
assert.match(resolverSource, /redirect <= 3/);
assert.match(resolverSource, /bytes > maxBytes/);
assert.doesNotMatch(resolverSource, /og:image/);

const socketSource = fs.readFileSync(path.join(__dirname, '../socket/chatSocket.js'), 'utf8');
assert.match(socketSource, /resolveLinkPreview\(linkPreviewUrl\)/);
assert.match(socketSource, /linkPreview,/);

console.log('Link preview SSRF guards passed');
