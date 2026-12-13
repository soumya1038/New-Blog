const https = require('node:https');
const { Resolver } = require('node:dns').promises;
const { isIP } = require('node:net');
const webpush = require('web-push');
const { isPublicWebhookAddress } = require('./botWebhookSecurityService');

const unsafeEndpoint = () => Object.assign(new Error('Web Push endpoint is not public HTTPS'), {
  code: 'PUSH_ENDPOINT_UNSAFE', permanent: true,
});

const resolvePushAddresses = async (hostname, signal) => {
  const resolver = new Resolver();
  const cancel = () => resolver.cancel();
  const resolveFamily = async (method, family) => {
    try { return (await resolver[method](hostname)).map(address => ({ address, family })); }
    catch (error) {
      if (['ENODATA', 'ENOTFOUND'].includes(error.code)) return [];
      throw Object.assign(new Error('Web Push DNS lookup failed'), { code: 'PUSH_DNS_UNAVAILABLE' });
    }
  };
  signal.throwIfAborted();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const addresses = await Promise.all([resolveFamily('resolve4', 4), resolveFamily('resolve6', 6)]);
    return addresses.flat();
  } finally {
    resolver.cancel();
    signal.removeEventListener('abort', cancel);
  }
};

const sendWebPushRequest = async (subscription, payload, options, signal, {
  resolveAddresses = resolvePushAddresses, request = https.request,
} = {}) => {
  let url;
  try { url = new URL(subscription?.endpoint); } catch { throw unsafeEndpoint(); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash
    || url.href.length > 4096 || isIP(url.hostname.replace(/^\[|\]$/g, ''))) throw unsafeEndpoint();
  const addresses = await resolveAddresses(url.hostname, signal);
  signal.throwIfAborted();
  if (!addresses.length) throw Object.assign(new Error('Web Push DNS lookup failed'), { code: 'PUSH_DNS_UNAVAILABLE' });
  if (addresses.some(({ address }) => !isPublicWebhookAddress(address))) throw unsafeEndpoint();
  const pinned = addresses[0];
  const details = webpush.generateRequestDetails({ ...subscription, endpoint: url.href }, payload, options);
  return new Promise((resolve, reject) => {
    const outgoing = request({
      protocol: 'https:', hostname: url.hostname, servername: url.hostname, port: 443,
      path: `${url.pathname}${url.search}`, method: details.method, headers: details.headers,
      signal, agent: false, autoSelectFamily: false,
      lookup: (_host, _options, callback) => callback(null, pinned.address, pinned.family),
    }, response => {
      const { statusCode, headers } = response;
      response.destroy();
      if (statusCode >= 200 && statusCode < 300) resolve({ statusCode, headers });
      else reject(Object.assign(new Error('Web Push provider rejected the request'), { statusCode }));
    });
    outgoing.once('error', reject);
    outgoing.end(details.body);
  });
};

module.exports = { sendWebPushRequest };
