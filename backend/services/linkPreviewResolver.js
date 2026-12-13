const dns = require('dns').promises;
const https = require('https');
const net = require('net');

const maxBytes = Math.max(16384, Number(process.env.CHAT_LINK_PREVIEW_MAX_BYTES) || 262144);
const timeoutMs = Math.max(1000, Number(process.env.CHAT_LINK_PREVIEW_TIMEOUT_MS) || 5000);

const isPublicAddress = address => {
  if (!net.isIP(address)) return false;
  const normalized = address.toLowerCase();
  if (normalized === '::' || normalized === '::1') return false;
  if (normalized.startsWith('::ffff:')) return isPublicAddress(normalized.slice(7));
  if (net.isIPv6(normalized)) return !/^(fc|fd|fe[89a-f]|ff|2001:db8:)/.test(normalized.replace(/^\[/, ''));
  const [a, b] = normalized.split('.').map(Number);
  return !(a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224);
};

const normalizePreviewUrl = value => {
  let parsed;
  try { parsed = new URL(String(value || '').trim()); } catch (_) { throw Object.assign(new Error('Invalid preview URL'), { statusCode: 400 }); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port && parsed.port !== '443') throw Object.assign(new Error('Only standard HTTPS links can be previewed'), { statusCode: 400 });
  parsed.hash = '';
  if (parsed.href.length > 2048) throw Object.assign(new Error('Preview URL is too long'), { statusCode: 400 });
  return parsed;
};

const decodeHtml = value => String(value || '').replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/\s+/g, ' ').trim();
const extractMeta = (html, property) => {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const patterns = [new RegExp(`<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']*)["'][^>]*>`, 'i'), new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${escaped}["'][^>]*>`, 'i')];
  return decodeHtml(patterns.map(pattern => html.match(pattern)?.[1]).find(Boolean) || '');
};

const requestPinned = async url => {
  const addresses = await dns.lookup(url.hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(item => !isPublicAddress(item.address))) throw Object.assign(new Error('Preview host is not publicly routable'), { statusCode: 400 });
  const pinned = addresses[0];
  return new Promise((resolve, reject) => {
    const request = https.request({ protocol: 'https:', hostname: url.hostname, path: `${url.pathname}${url.search}`, method: 'GET', servername: url.hostname, lookup: (_hostname, _options, callback) => callback(null, pinned.address, pinned.family), headers: { Host: url.host, 'User-Agent': 'Lekhon-LinkPreview/1.0', Accept: 'text/html,application/xhtml+xml;q=0.9' }, timeout: timeoutMs }, response => {
      const chunks = []; let bytes = 0;
      response.on('data', chunk => { bytes += chunk.length; if (bytes > maxBytes) request.destroy(new Error('Preview response is too large')); else chunks.push(chunk); });
      response.on('end', () => resolve({ status: response.statusCode || 0, headers: response.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    request.on('timeout', () => request.destroy(new Error('Preview request timed out')));
    request.on('error', reject); request.end();
  });
};

const resolveLinkPreview = async value => {
  let url = normalizePreviewUrl(value);
  for (let redirect = 0; redirect <= 3; redirect += 1) {
    const response = await requestPinned(url);
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      if (!response.headers.location || redirect === 3) throw Object.assign(new Error('Preview redirect limit exceeded'), { statusCode: 400 });
      url = normalizePreviewUrl(new URL(response.headers.location, url).href);
      continue;
    }
    if (response.status < 200 || response.status >= 300 || !String(response.headers['content-type'] || '').toLowerCase().includes('text/html')) throw Object.assign(new Error('Link preview is unavailable'), { statusCode: 422 });
    const title = (extractMeta(response.body, 'og:title') || decodeHtml(response.body.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1])).slice(0, 200);
    const description = (extractMeta(response.body, 'og:description') || extractMeta(response.body, 'description')).slice(0, 500);
    return { url: url.href, host: url.hostname, title, description };
  }
  throw Object.assign(new Error('Link preview is unavailable'), { statusCode: 422 });
};

module.exports = { isPublicAddress, normalizePreviewUrl, resolveLinkPreview };
