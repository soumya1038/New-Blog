const net = require('net');
const ChatMediaAsset = require('../models/ChatMediaAsset');
const cloudinary = require('../utils/cloudinary');
const { recordMediaScanResult, recordMediaDerivatives } = require('../services/chatMediaLifecycleService');
const { logError, logWarn } = require('../utils/safeErrorLog');
const { isChatPhase2FeatureEnabled } = require('../utils/chatFeatureFlags');
const {
  classifyOperationalErrorOutcome,
  recordChatOperation,
} = require('../utils/chatOperationalTelemetry');

const intervalMs = Math.max(1000, Number(process.env.CHAT_MEDIA_SCANNER_INTERVAL_MS) || 5000);
const claimMs = Math.max(30000, Number(process.env.CHAT_MEDIA_SCANNER_CLAIM_MS) || 5 * 60 * 1000);
const maxAttempts = Math.max(1, Number(process.env.CHAT_MEDIA_SCANNER_MAX_ATTEMPTS) || 3);
const maxBytes = Math.max(1, Number(process.env.CHAT_FILE_UPLOAD_MAX_MB) || 50) * 1024 * 1024;
let timer = null;
let working = false;

const derivativePlan = kind => {
  if (['image', 'gif', 'sticker'].includes(kind)) return { preview: { format: 'webp', transformation: [{ width: 1280, height: 1280, crop: 'limit', quality: 'auto:good' }] } };
  if (['video', 'video_note'].includes(kind)) return {
    preview: { format: 'jpg', transformation: [{ width: 640, height: 640, crop: 'limit', start_offset: '0' }] },
    playback: { format: 'mp4', transformation: [{ video_codec: 'h264', audio_codec: 'aac', quality: 'auto' }] },
  };
  if (['audio', 'voice'].includes(kind)) return { playback: { format: 'mp3', transformation: [{ audio_codec: 'mp3', bit_rate: '128k' }] } };
  return {};
};

const generateDerivatives = async asset => {
  const plan = derivativePlan(asset.kind);
  const eager = [plan.preview, plan.playback].filter(Boolean);
  if (eager.length) await cloudinary.uploader.explicit(asset.storageKey, { resource_type: asset.providerMetadata?.resourceType || (asset.kind === 'image' ? 'image' : 'video'), type: asset.providerMetadata?.deliveryType || 'authenticated', eager, eager_async: false });
  return recordMediaDerivatives({ assetId: asset._id, ...plan });
};

const writeSocket = (socket, data) => new Promise((resolve, reject) => {
  if (socket.write(data)) return resolve();
  socket.once('drain', resolve);
  socket.once('error', reject);
});

const scanResponseBody = async body => new Promise((resolve, reject) => {
  const socket = net.createConnection({ host: process.env.CLAMAV_HOST, port: Number(process.env.CLAMAV_PORT) || 3310 });
  let response = '';
  let settled = false;
  const finish = (error, value) => { if (settled) return; settled = true; socket.destroy(); error ? reject(error) : resolve(value); };
  socket.setTimeout(Math.max(5000, Number(process.env.CLAMAV_TIMEOUT_MS) || 120000), () => finish(new Error('ClamAV scan timed out')));
  socket.on('error', error => finish(error));
  socket.on('data', chunk => { response += chunk.toString('utf8'); if (response.includes('\0')) finish(null, response); });
  socket.on('connect', async () => {
    try {
      await writeSocket(socket, Buffer.from('zINSTREAM\0'));
      let bytes = 0;
      for await (const chunk of body) {
        bytes += chunk.length;
        if (bytes > maxBytes) throw new Error('Scanned media exceeds configured size limit');
        const size = Buffer.alloc(4); size.writeUInt32BE(chunk.length, 0);
        await writeSocket(socket, size); await writeSocket(socket, chunk);
      }
      await writeSocket(socket, Buffer.alloc(4));
    } catch (error) { finish(error); }
  });
}).then(response => {
  if (/\bOK\b/.test(response)) return 'clean';
  if (/\bFOUND\b/.test(response)) return 'malicious';
  throw new Error(`Unexpected ClamAV response: ${response.slice(0, 160)}`);
});

const claimNextAsset = () => ChatMediaAsset.findOneAndUpdate(
  { status: 'processing', message: null, $and: [
    { $or: [{ 'scan.verdict': 'pending' }, { 'scan.verdict': 'clean', 'derivatives.status': 'pending' }] },
    { $or: [{ 'scan.claimedAt': null }, { 'scan.claimedAt': { $lte: new Date(Date.now() - claimMs) } }] },
  ] },
  { $set: { 'scan.claimedAt': new Date() }, $inc: { 'scan.attempts': 1 } },
  { returnDocument: 'after', sort: { createdAt: 1 } }
).select('+storageKey +providerMetadata.resourceType +providerMetadata.deliveryType +providerMetadata.format +scan.claimedAt +scan.attempts');

const processNextChatMediaAsset = async () => {
  const asset = await claimNextAsset();
  if (!asset) return false;
  const startedAt = process.hrtime.bigint();
  const recordOutcome = outcome => recordChatOperation({
    service: 'media',
    operation: 'media_processing',
    outcome,
    durationMs: Number(process.hrtime.bigint() - startedAt) / 1e6,
  });
  try {
    if (asset.scan.verdict === 'clean' && asset.derivatives?.status === 'pending') {
      await generateDerivatives(asset);
      recordOutcome('success');
      return true;
    }
    if (asset.storageProvider !== 'cloudinary') throw new Error('Unsupported chat media storage provider');
    const url = cloudinary.utils.private_download_url(asset.storageKey, asset.providerMetadata?.format || 'bin', { expires_at: Math.floor(Date.now() / 1000) + 300, resource_type: asset.providerMetadata?.resourceType || 'raw', type: asset.providerMetadata?.deliveryType || 'authenticated' });
    const response = await fetch(url, { signal: AbortSignal.timeout(Math.max(5000, Number(process.env.CHAT_MEDIA_DOWNLOAD_TIMEOUT_MS) || 120000)) });
    if (!response.ok || !response.body) throw new Error(`Media download failed with ${response.status}`);
    const verdict = await scanResponseBody(response.body);
    const scanned = await recordMediaScanResult({ assetId: asset._id, verdict, engine: 'clamav' });
    if (verdict === 'clean' && scanned.status === 'processing') await generateDerivatives(asset);
    recordOutcome('success');
  } catch (error) {
    recordOutcome(classifyOperationalErrorOutcome(error));
    logError(`[chat-media-scanner] Asset ${asset._id} failed:`, error);
    if (asset.scan.verdict === 'clean' && asset.scan.attempts >= maxAttempts) await ChatMediaAsset.updateOne({ _id: asset._id, status: 'processing', 'scan.verdict': 'clean', 'derivatives.status': 'pending' }, { $set: { status: 'failed', 'derivatives.status': 'failed', failureCode: 'DERIVATIVE_GENERATION_FAILED', 'scan.claimedAt': null } }).catch(() => {});
    else if (asset.scan.attempts >= maxAttempts) await recordMediaScanResult({ assetId: asset._id, verdict: 'error', engine: 'clamav' }).catch(() => {});
    else await ChatMediaAsset.updateOne({ _id: asset._id, status: 'processing', 'scan.verdict': 'pending' }, { $set: { 'scan.claimedAt': null } }).catch(() => {});
  }
  return true;
};

const startChatMediaScanner = () => {
  if (!isChatPhase2FeatureEnabled('richMessages') || !isChatPhase2FeatureEnabled('mediaPipeline') || process.env.CHAT_MEDIA_SCANNER_ENABLED !== 'true') return false;
  if (!process.env.CLAMAV_HOST) { logWarn('[chat-media-scanner] CLAMAV_HOST is missing; scanner remains disabled and assets will not become ready.'); return false; }
  if (timer) return true;
  const tick = async () => { if (working) return; working = true; try { while (await processNextChatMediaAsset()) {} } finally { working = false; } };
  tick().catch(error => logError('[chat-media-scanner] Startup scan failed:', error));
  timer = setInterval(() => tick().catch(error => logError('[chat-media-scanner] Scan failed:', error)), intervalMs);
  timer.unref?.();
  return true;
};

module.exports = { derivativePlan, generateDerivatives, processNextChatMediaAsset, scanResponseBody, startChatMediaScanner };
