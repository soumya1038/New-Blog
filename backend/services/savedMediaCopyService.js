const { createHash, randomUUID } = require('node:crypto');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const mongoose = require('mongoose');
const ChatMediaAsset = require('../models/ChatMediaAsset');
const Message = require('../models/Message');
const cloudinary = require('../utils/cloudinary');
const { normalizeObjectId } = require('../utils/conversationIdentity');
const { runTransactionWithRetry, syncTransactionOptions } = require('../utils/chatTransaction');
const { ensureSavedConversation } = require('./conversationFoundationService');
const { loadForwardableMediaSource, forwardMediaCaption, mediaByteLimit, mediaCopyIdentity, normalizeForwardTopicKey } = require('./chatForwardSourceService');
const { normalizeClientMessageId, prepareDirectForwardDestination, prepareGroupForwardDestination } = require('./orderedMessageCommandService');
const { enforceGroupSendPolicy } = require('./groupAntiAbuseService');

const ATTEMPT_MS = 25000;
const CLAIM_MS = 120000;
const MAX_ACTIVE = 2;
const MAJORITY = { writeConcern: { w: 'majority' }, maxTimeMS: 5000 };
let activeTransfers = 0;

const failure = (statusCode, message, code) => Object.assign(new Error(message), { statusCode, code });
const conflict = () => failure(409, 'Copy request does not match the original attachments', 'MEDIA_COPY_CONFLICT');
const retry = () => failure(503, 'Attachment transfer was not confirmed. Retry with the same request ID.', 'MEDIA_COPY_RETRY');
const sameId = (a, b) => a != null && b != null && String(a) === String(b);

const transfer = async (source, destination, remainingMs) => {
  let upload;
  try {
    const signal = AbortSignal.timeout(remainingMs);
    const { resourceType, format } = source.providerMetadata;
    const signed = new URL(cloudinary.utils.private_download_url(source.storageKey, format, {
      resource_type: resourceType, type: 'authenticated', expires_at: Math.floor(Date.now() / 1000) + 60,
    }));
    const provider = new URL(cloudinary.config().upload_prefix || 'https://api.cloudinary.com');
    if (signed.protocol !== 'https:' || signed.origin !== provider.origin || signed.username || signed.password) throw retry();
    const response = await fetch(signed, { redirect: 'error', signal });
    if (!response.ok || !response.body || Number(response.headers.get('content-length')) > mediaByteLimit) {
      await response.body?.cancel().catch(() => {});
      throw retry();
    }
    let bytes = 0;
    const hash = createHash('sha256');
    const bounded = new Transform({ transform(chunk, _encoding, done) {
      bytes += chunk.length;
      if (bytes > mediaByteLimit) return done(retry());
      hash.update(chunk);
      return done(null, chunk);
    } });
    const confirmed = new Promise((resolve, reject) => {
      upload = cloudinary.uploader.upload_stream({
        public_id: destination.storageKey, resource_type: resourceType, type: 'authenticated',
        overwrite: false, use_filename: false, unique_filename: false, timeout: remainingMs,
      }, (error, result) => (error ? reject(retry()) : resolve(result)));
      if (signal.aborted) reject(retry());
      else signal.addEventListener('abort', () => reject(retry()), { once: true });
    });
    const [result] = await Promise.all([confirmed, pipeline(Readable.fromWeb(response.body), bounded, upload, { signal })]);
    if (!result || result.public_id !== destination.storageKey || result.type !== 'authenticated'
      || result.resource_type !== resourceType || result.bytes !== bytes || bytes === 0
      || (result.format || (resourceType === 'raw' ? format : '')).toLowerCase() !== format.toLowerCase()) throw retry();
    return { bytes, checksumSha256: hash.digest('hex') };
  } catch {
    // Do not expose the signed source, provider response, or credentials in an error.
    throw retry();
  } finally {
    upload?.destroy();
  }
};

const prepareMediaCopies = async ({ userId, receiverId = null, groupId = null, topicKey = null, messageIds, clientMessageId }) => {
  const owner = normalizeObjectId(userId, 'saved-message owner');
  const recipient = receiverId == null ? null : normalizeObjectId(receiverId, 'recipient');
  const group = groupId == null ? null : normalizeObjectId(groupId, 'group');
  if ((recipient && group) || (topicKey != null && !group)) throw failure(400, 'Use one forwarding destination', 'INVALID_MEDIA_COPY_TARGET');
  const safeTopicKey = topicKey == null ? null : normalizeForwardTopicKey(topicKey);
  if (recipient === owner) throw failure(400, 'Use Saved Messages for a private copy', 'INVALID_RECEIVER');
  const clientKey = normalizeClientMessageId(clientMessageId);
  if (clientKey.length > 150 || !Array.isArray(messageIds) || messageIds.length < 1 || messageIds.length > 10
    || messageIds.some(value => !mongoose.isObjectIdOrHexString(value))) {
    throw failure(400, 'Use a request ID and one to ten source message IDs', 'INVALID_MEDIA_COPY');
  }
  const ids = messageIds.map(value => String(value).toLowerCase());
  if (new Set(ids).size !== ids.length) throw failure(400, 'Source message IDs must be unique', 'INVALID_MEDIA_COPY');
  if (activeTransfers >= MAX_ACTIVE) throw retry();
  activeTransfers += 1;
  const deadline = Date.now() + ATTEMPT_MS;
  try {
    const { key, messageKey } = mediaCopyIdentity(owner, clientKey, { receiverId: recipient, groupId: group, topicKey: safeTopicKey });
    const slots = Array.from({ length: 10 }, (_, index) => new mongoose.Types.ObjectId(createHash('sha256').update(`${key}:${index}`).digest('hex').slice(0, 24)));
    const reserved = await runTransactionWithRetry(async session => {
      const target = group ? await prepareGroupForwardDestination({ senderId: owner, groupId: group, topicKey: safeTopicKey, session }) : null;
      const destination = target ? target.conversation : recipient ? await prepareDirectForwardDestination({ senderId: owner, receiverId: recipient, session }) : null;
      const sources = [];
      for (const sourceMessageId of ids) {
        sources.push(await loadForwardableMediaSource({ sourceMessageId, userId: owner, session }));
      }
      if (target) await enforceGroupSendPolicy({ ...target, senderId: owner, content: sources.map(item => forwardMediaCaption(item.source)), contentKind: 'media', checkOnly: true, session });
      const staging = await ensureSavedConversation({ userId: owner, session });
      const existing = await ChatMediaAsset.find({ _id: { $in: slots } }).select('+forwardCopy').session(session).lean();
      if (existing.length) {
        const ordered = slots.slice(0, ids.length).map(id => existing.find(row => sameId(row._id, id)));
        if (existing.length !== ids.length || ordered.some((row, index) => (
          !sameId(row?.owner, owner) || row?.forwardCopy?.key !== key || row.forwardCopy.count !== ids.length || row.forwardCopy.slot !== index
          || !sameId(row.forwardCopy.sourceMessage, ids[index]) || !sameId(row.forwardCopy.sourceAsset, sources[index].asset._id)
          || (destination ? !sameId(row.forwardCopy.destination, destination._id) : row.forwardCopy.destination != null)
          || (target?.topic ? !sameId(row.forwardCopy.destinationTopic, target.topic._id) : row.forwardCopy.destinationTopic != null)
          || !sameId(row.conversation, destination && row.message ? destination._id : staging._id)
        ))) throw conflict();
        if (ordered.some(row => !['pending_upload', 'processing', 'ready'].includes(row.status))) throw conflict();
        return ordered;
      }
      const priorMessages = slots.map((_, index) => `${messageKey}:${index}`);
      if (await Message.exists({ conversation: destination?._id || staging._id, sender: owner,
        clientMessageId: { $in: priorMessages, $type: 'string' },
      }).session(session).maxTimeMS(5000)) throw conflict();
      return ChatMediaAsset.insertMany(sources.map(({ asset }, index) => {
        const { resourceType, format } = asset.providerMetadata;
        const suffix = resourceType === 'raw' ? `.${format.toLowerCase()}` : '';
        return {
          _id: slots[index], owner, conversation: staging._id, status: 'pending_upload',
          storageProvider: 'cloudinary', storageKey: `chat-files/saved-forwards/${randomUUID()}${suffix}`,
          providerMetadata: { resourceType, format, deliveryType: 'authenticated' },
          kind: asset.kind, byteSize: asset.byteSize, mimeType: asset.mimeType, originalName: asset.originalName,
          width: asset.width, height: asset.height, durationMs: asset.durationMs,
          forwardCopy: { key, sourceMessage: ids[index], sourceAsset: asset._id, slot: index, count: ids.length,
            ...(destination ? { destination: destination._id } : {}),
            ...(target?.topic ? { destinationTopic: target.topic._id } : {}),
          },
        };
      }), { session });
    }, syncTransactionOptions);

    for (const destination of reserved) {
      if (destination.status !== 'pending_upload' || Date.now() >= deadline) continue;
      const now = new Date();
      const claimUntil = new Date(now.getTime() + CLAIM_MS);
      const scope = { _id: destination._id, owner, status: 'pending_upload', 'forwardCopy.key': key, message: null };
      const claimed = await ChatMediaAsset.findOneAndUpdate({ ...scope, $or: [
        { 'forwardCopy.claimUntil': null }, { 'forwardCopy.claimUntil': { $lte: now } },
      ] }, { $set: { 'forwardCopy.claimUntil': claimUntil } }, { ...MAJORITY, returnDocument: 'after' })
        .select('+forwardCopy +storageKey').lean();
      if (!claimed) continue;
      const { asset: source } = await loadForwardableMediaSource({ sourceMessageId: claimed.forwardCopy.sourceMessage, userId: owner });
      if (!sameId(source._id, claimed.forwardCopy.sourceAsset) || source.storageKey === claimed.storageKey) throw conflict();
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) throw retry();
      const { bytes, checksumSha256 } = await transfer(source, claimed, remainingMs);
      // On ambiguity keep the lease; it fences cleanup and retries until the transfer window ends.
      const updated = await ChatMediaAsset.updateOne({ ...scope, 'forwardCopy.claimUntil': claimUntil }, { $set: {
        status: 'processing', byteSize: bytes, checksumSha256, 'forwardCopy.claimUntil': null,
      } }, MAJORITY);
      if (updated.modifiedCount !== 1) throw retry();
    }
    const rows = await ChatMediaAsset.find({ _id: { $in: reserved.map(row => row._id) }, owner, 'forwardCopy.key': key })
      .select('_id status').lean().maxTimeMS(5000);
    const byId = new Map(rows.map(row => [String(row._id), row.status]));
    if (byId.size !== reserved.length) throw conflict();
    return reserved.map(row => ({ id: row._id, status: byId.get(String(row._id)) }));
  } finally {
    activeTransfers -= 1;
  }
};

module.exports = { prepareMediaCopies };
