const attachmentTypes = new Set(['image', 'video', 'audio', 'voice', 'video_note', 'document', 'gif', 'sticker']);
const availableStatuses = new Set(['pending_upload', 'processing', 'ready']);
const idOf = value => typeof value === 'string' ? value : value?._id || value?.id;

const objectId = /^[a-f0-9]{24}$/;
const topicKeyPattern = /^[a-z0-9][a-z0-9-]{0,63}$/;

export const readAttachmentForwardDestination = destination => {
  if (destination === 'saved') return {};
  if (typeof destination !== 'string') return null;
  const [scope, groupId, topicKey, extra] = destination.split(':');
  if (scope === 'topic' && objectId.test(groupId) && topicKeyPattern.test(topicKey || '') && extra === undefined) return { groupId, topicKey };
  if (scope === 'group' && objectId.test(groupId) && topicKey === undefined) return { groupId };
  return objectId.test(destination) ? { receiverId: destination } : null;
};

export const fetchAttachmentForwardTopics = async ({ api, groupId, cursor, options }) => {
  if (!objectId.test(groupId)) throw new Error('Choose a valid group.');
  const { data } = await api.get(`/groups/${groupId}/topics`, {
    ...options,
    params: { forForwarding: 'true', limit: 25, ...(cursor ? { cursor } : {}) },
  });
  if (!Array.isArray(data?.topics) || data.topics.some(topic => typeof topic?.key !== 'string' || !topicKeyPattern.test(topic.key) || typeof topic.title !== 'string' || !topic.title)) {
    throw new Error('The server did not return valid topics.');
  }
  const nextCursor = data.pagination?.nextCursor;
  return { topics: data.topics, nextCursor: data.pagination?.hasMore && typeof nextCursor === 'string' && nextCursor !== cursor ? nextCursor : null };
};

export const planForwardSelection = messages => {
  if (!messages.length) return null;
  const jobs = [];
  for (const message of messages) {
    if (!message._id || message.deletedForEveryone || message.viewOnce || message.allowDownload === false || message.contentProtectionEnabled) return null;
    if (message.type === 'text') jobs.push({ type: 'text', messageIds: [message._id] });
    else if (attachmentTypes.has(message.type) && idOf(message.mediaAsset)) {
      const group = message.mediaGroupId || null;
      const previous = jobs.at(-1);
      if (group && previous?.group === group) {
        if (previous.messageIds.length === 10) return null;
        previous.messageIds.push(message._id);
      } else jobs.push({ type: 'media', group, messageIds: [message._id] });
    } else return null;
  }
  return jobs;
};

const waitForRetry = (ms, signal) => new Promise((resolve, reject) => {
  if (signal.aborted) return reject(signal.reason);
  const abort = () => { clearTimeout(timer); reject(signal.reason); };
  const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
  signal.addEventListener('abort', abort, { once: true });
});

const retryable = error => {
  const status = error.response?.status;
  return !error.invalidAttachmentResponse && error.code !== 'ERR_CANCELED' && (status == null || status === 429 || status >= 500);
};
const invalidAttachment = message => Object.assign(new Error(message), { invalidAttachmentResponse: true });
const retryAfterMs = error => {
  const value = error.response?.headers?.['retry-after'] ?? error.response?.data?.retryAfterSeconds;
  if (!value) return 0;
  const seconds = Number(value);
  return Number.isFinite(seconds) ? seconds * 1000 : Math.max(0, Date.parse(value) - Date.now()) || 0;
};

export const forwardAttachments = async ({ api, messageIds, receiverId, groupId, topicKey, clientMessageId, signal, authSessionMatches, onProgress, deadline }) => {
  if (receiverId && groupId) throw new Error('Choose one forwarding destination.');
  const topic = typeof topicKey === 'string' ? topicKey.trim().toLowerCase() : '';
  if (topicKey != null && (!groupId || !topicKeyPattern.test(topic))) throw new Error('Choose a valid topic in the destination group.');
  const saved = !receiverId && !groupId;
  const scope = topic ? '/topic' : groupId ? '/group' : saved ? '/saved' : '';
  const requestKey = { clientMessageId, ...(groupId ? { groupId } : receiverId ? { receiverId } : {}), ...(topic ? { topicKey: topic } : {}) };
  const retryMessage = saved ? 'Attachment preparation is taking longer than expected. Retry to resume this save.' : 'Attachment preparation is taking longer than expected. Retry to resume this forward.';
  const config = () => {
    signal.throwIfAborted();
    const timeout = Math.min(35000, deadline - Date.now());
    if (timeout <= 0) throw new Error(retryMessage);
    return { signal, timeout, authSessionMatches };
  };
  const delay = async (minimum, error) => {
    const ms = Math.max(minimum, retryAfterMs(error || {}));
    if (Date.now() + ms >= deadline) throw error?.response?.status === 429 ? error : new Error(retryMessage);
    await waitForRetry(ms, signal);
  };
  const call = async (request, retryMs) => {
    while (true) {
      const options = config();
      try { return await request(options); }
      catch (error) {
        signal.throwIfAborted();
        if (!retryable(error)) throw error;
        onProgress(saved ? 'Retrying attachment save…' : 'Retrying attachment forward…');
        await delay(retryMs, error);
      }
    }
  };
  const checkStatus = status => {
    if (!availableStatuses.has(status)) throw invalidAttachment('An attachment is no longer available to copy.');
  };

  let assets;
  let assetIds;
  do {
    onProgress('Preparing attachment copies…');
    const { status, data } = await call(options => api.post(`/files${scope}/forward`, { messageIds, ...requestKey }, options), 30000);
    assets = data?.assets;
    if (status !== 202 || !Array.isArray(assets) || assets.length !== messageIds.length || assets.some(asset => typeof asset?.id !== 'string' || !asset.id)) {
      throw new Error('The server did not confirm the attachment preparation.');
    }
    const nextIds = assets.map(asset => asset.id);
    if (new Set(nextIds).size !== nextIds.length || (assetIds && assetIds.some((id, index) => id !== nextIds[index]))) {
      throw new Error('The server returned a different attachment reservation.');
    }
    assetIds = nextIds;
    assets.forEach(asset => checkStatus(asset.status));
    if (assets.some(asset => asset.status === 'pending_upload')) await delay(15000);
  } while (assets.some(asset => asset.status === 'pending_upload'));

  while (assets.some(asset => asset.status !== 'ready')) {
    onProgress('Waiting for attachment safety checks…');
    await delay(10000);
    // A round uses at most one request per unfinished item, with a bounded polling interval.
    const responses = await Promise.allSettled(assets.map(asset => asset.status === 'ready' ? asset : (async () => {
      const { data } = await api.get(`/files/assets/${encodeURIComponent(asset.id)}`, config());
      if (data?.asset?.id !== asset.id) throw invalidAttachment('The server returned an unexpected attachment.');
      checkStatus(data.asset.status);
      return data.asset;
    })()));
    for (const [index, result] of responses.entries()) {
      if (result.status === 'fulfilled') assets[index] = result.value;
      else if (!retryable(result.reason)) throw result.reason;
    }
    const failures = responses.filter(result => result.status === 'rejected');
    if (failures.length) await delay(Math.max(...failures.map(result => retryAfterMs(result.reason))));
  }

  onProgress(saved ? 'Saving attachments…' : 'Forwarding attachments…');
  const { status, data } = await call(options => api.post(`/messages${scope}/forward-media`, { ...requestKey, assetIds }, options), 10000);
  if (![200, 201].includes(status) || !Array.isArray(data?.messages) || data.messages.length !== assetIds.length
    || data.messages.some((message, index) => !message?._id || idOf(message.mediaAsset) !== assetIds[index]
      || (receiverId && idOf(message.receiver) !== receiverId) || (groupId && idOf(message.group) !== groupId)
      || (topic && message.topicKey !== topic))) {
    throw new Error('The server did not confirm the attachment copy. Retry to check its status.');
  }
  signal.throwIfAborted();
  return data.messages;
};
