const crypto = require('crypto');
const dns = require('dns').promises;
const https = require('https');
const net = require('net');

const webhookSecurityError = (statusCode, message, code) => Object.assign(
  new Error(message),
  { statusCode, code }
);
const expandIpv6 = value => {
  let address = String(value || '').toLowerCase();
  const zoneIndex = address.indexOf('%');
  if (zoneIndex >= 0) address = address.slice(0, zoneIndex);
  const sides = address.split('::');
  if (sides.length > 2) return null;
  const parseSide = side => {
    if (!side) return [];
    const groups = side.split(':');
    const last = groups[groups.length - 1];
    if (last?.includes('.')) {
      if (net.isIP(last) !== 4) return null;
      const octets = last.split('.').map(Number);
      groups.splice(
        groups.length - 1,
        1,
        ((octets[0] << 8) | octets[1]).toString(16),
        ((octets[2] << 8) | octets[3]).toString(16)
      );
    }
    const parsed = groups.map(group => (
      /^[a-f0-9]{1,4}$/.test(group) ? Number.parseInt(group, 16) : NaN
    ));
    return parsed.every(Number.isInteger) ? parsed : null;
  };
  const left = parseSide(sides[0]);
  const right = parseSide(sides[1] || '');
  if (!left || !right) return null;
  const missing = 8 - left.length - right.length;
  if (
    (sides.length === 1 && missing !== 0)
    || (sides.length === 2 && missing < 1)
  ) {
    return null;
  }
  return [...left, ...Array(Math.max(0, missing)).fill(0), ...right];
};
const isPublicWebhookAddress = address => {
  const family = net.isIP(address);
  if (!family) return false;
  if (family === 4) {
    const [a, b, c] = address.split('.').map(Number);
    return !(
      a === 0
      || a === 10
      || a === 127
      || (a === 100 && b >= 64 && b <= 127)
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 0 && c === 0)
      || (a === 192 && b === 0 && c === 2)
      || (a === 192 && b === 88 && c === 99)
      || (a === 192 && b === 168)
      || (a === 198 && (b === 18 || b === 19))
      || (a === 198 && b === 51 && c === 100)
      || (a === 203 && b === 0 && c === 113)
      || a >= 224
    );
  }
  const groups = expandIpv6(address);
  if (!groups) return false;
  if (
    groups.slice(0, 5).every(group => group === 0)
    && groups[5] === 0xffff
  ) {
    const mapped = [
      groups[6] >> 8,
      groups[6] & 255,
      groups[7] >> 8,
      groups[7] & 255,
    ].join('.');
    return isPublicWebhookAddress(mapped);
  }
  const globallyRoutable = groups[0] >= 0x2000 && groups[0] <= 0x3fff;
  if (!globallyRoutable) return false;
  if (groups[0] === 0x2002) return false;
  if (groups[0] === 0x2001) {
    if ([0x0000, 0x0002, 0x0db8].includes(groups[1])) return false;
    if ((groups[1] & 0xfff0) === 0x0010) return false;
    if ((groups[1] & 0xfff0) === 0x0020) return false;
  }
  return true;
};
const normalizeBotWebhookUrl = value => {
  let parsed;
  try {
    parsed = new URL(String(value || '').trim());
  } catch (error) {
    throw webhookSecurityError(
      400,
      'Invalid webhook URL',
      'BOT_WEBHOOK_URL_INVALID'
    );
  }
  const normalizedHostname = parsed.hostname
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
    .toLowerCase();
  parsed.hostname = normalizedHostname;
  if (
    parsed.protocol !== 'https:'
    || parsed.username
    || parsed.password
    || (parsed.port && parsed.port !== '443')
    || parsed.search
    || parsed.hash
    || parsed.href.length > 2048
    || !parsed.hostname
    || net.isIP(parsed.hostname)
    || normalizedHostname === 'localhost'
    || normalizedHostname.endsWith('.localhost')
    || normalizedHostname.endsWith('.local')
  ) {
    throw webhookSecurityError(
      400,
      'Webhook must be a standard public HTTPS URL without credentials, query, fragment, IP literal, or private hostname',
      'BOT_WEBHOOK_URL_INVALID'
    );
  }
  parsed.port = '';
  return parsed;
};
const resolvePublicWebhookTarget = async (
  parsedUrl,
  resolver = dns.lookup
) => {
  let addresses;
  try {
    addresses = await resolver(parsedUrl.hostname, {
      all: true,
      verbatim: true,
    });
  } catch (error) {
    throw webhookSecurityError(
      422,
      'Webhook hostname could not be resolved',
      'BOT_WEBHOOK_DNS_FAILED'
    );
  }
  if (
    !Array.isArray(addresses)
    || !addresses.length
    || addresses.some(item => !isPublicWebhookAddress(item.address))
  ) {
    throw webhookSecurityError(
      400,
      'Webhook host is not publicly routable',
      'BOT_WEBHOOK_HOST_NOT_PUBLIC'
    );
  }
  return addresses[0];
};
const assertSafeBotWebhookUrl = async (value, resolver) => {
  const parsed = normalizeBotWebhookUrl(value);
  await resolvePublicWebhookTarget(parsed, resolver);
  return parsed;
};
const buildWebhookSignature = ({ body, secret, timestamp }) => (
  `v1=${crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${body}`, 'utf8')
    .digest('hex')}`
);
const deliverSignedBotWebhook = async ({
  url,
  secret,
  webhookId,
  updateId,
  body,
  resolver,
  requestFactory = https.request,
}) => {
  const parsed = normalizeBotWebhookUrl(url);
  const pinned = await resolvePublicWebhookTarget(parsed, resolver);
  const timeoutMs = Math.max(
    1000,
    Math.min(
      30000,
      Number(process.env.CHAT_BOT_WEBHOOK_TIMEOUT_MS) || 8000
    )
  );
  const maxResponseBytes = Math.max(
    1024,
    Math.min(
      65536,
      Number(process.env.CHAT_BOT_WEBHOOK_MAX_RESPONSE_BYTES) || 16384
    )
  );
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = buildWebhookSignature({ body, secret, timestamp });
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    const request = requestFactory({
      protocol: 'https:',
      hostname: parsed.hostname,
      port: 443,
      path: parsed.pathname,
      method: 'POST',
      servername: parsed.hostname,
      lookup: (_hostname, _options, callback) => (
        callback(null, pinned.address, pinned.family)
      ),
      headers: {
        Host: parsed.host,
        'User-Agent': 'Lekhon-Bot-Webhook/1.0',
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        'X-Lekhon-Bot-Webhook-Id': webhookId,
        'X-Lekhon-Bot-Update-Id': updateId,
        'X-Lekhon-Bot-Timestamp': timestamp,
        'X-Lekhon-Bot-Signature': signature,
      },
      timeout: timeoutMs,
    }, response => {
      let responseBytes = 0;
      response.on('data', chunk => {
        responseBytes += chunk.length;
        if (responseBytes > maxResponseBytes) {
          request.destroy(Object.assign(
            new Error('Webhook response exceeded the allowed size'),
            { code: 'BOT_WEBHOOK_RESPONSE_TOO_LARGE' }
          ));
        }
      });
      response.on('end', () => resolve({
        statusCode: Number(response.statusCode || 0),
        durationMs: Date.now() - startedAt,
      }));
    });
    request.on('timeout', () => request.destroy(Object.assign(
      new Error('Webhook delivery timed out'),
      { code: 'BOT_WEBHOOK_TIMEOUT' }
    )));
    request.on('error', error => reject(Object.assign(error, {
      code: String(error?.code || 'BOT_WEBHOOK_NETWORK_ERROR').slice(0, 100),
    })));
    request.end(body);
  });
};

module.exports = {
  normalizeBotWebhookUrl,
  isPublicWebhookAddress,
  resolvePublicWebhookTarget,
  assertSafeBotWebhookUrl,
  buildWebhookSignature,
  deliverSignedBotWebhook,
};
