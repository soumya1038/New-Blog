export const createOptimisticTextMessage = ({ clientMessageId, content, sender, receiverId, groupId, replyTo, createdAt = new Date().toISOString() }) => ({
  _id: `client:${clientMessageId}`,
  clientMessageId,
  sender,
  receiver: receiverId || null,
  group: groupId || null,
  content,
  type: 'text',
  replyTo: replyTo || null,
  createdAt,
  updatedAt: createdAt,
  delivered: false,
  read: false,
  deliveryState: 'pending',
  optimistic: true,
  sendAttempts: 1,
});

export const getTextMessageSocketPayload = (message) => ({
  content: message.content,
  clientMessageId: message.clientMessageId,
  type: 'text',
  replyTo: typeof message.replyTo === 'string' ? message.replyTo || null : message.replyTo?._id || null,
  quoteStart: message.quotedSelection?.start,
  quoteEnd: message.quotedSelection?.end,
  spoiler: message.spoiler,
  ...(message.group
    ? { groupId: message.group }
    : { receiverId: message.receiver, linkPreviewUrl: message.linkPreviewUrl }),
});

export const reconcileOptimisticMessage = (messages, authoritativeMessage) => {
  const clientMessageId = authoritativeMessage?.clientMessageId;
  const index = clientMessageId ? messages.findIndex(message => message.clientMessageId === clientMessageId) : -1;
  if (index >= 0) return messages.map((message, messageIndex) => messageIndex === index ? { ...message, ...authoritativeMessage, deliveryState: 'sent', optimistic: false, sendError: null } : message);
  if (authoritativeMessage?._id && messages.some(message => message._id === authoritativeMessage._id)) return messages;
  return [...messages, { ...authoritativeMessage, deliveryState: 'sent', optimistic: false }];
};

export const failOptimisticMessage = (messages, { clientMessageId, error }) => clientMessageId ? messages.map(message => message.clientMessageId === clientMessageId && message.deliveryState === 'pending' ? { ...message, deliveryState: 'failed', sendError: error || 'Failed to send message' } : message) : messages;

export const retryOptimisticMessage = (messages, clientMessageId, attemptAt = Date.now()) => messages.map(message => message.clientMessageId === clientMessageId ? { ...message, deliveryState: 'pending', sendError: null, sendAttempts: (message.sendAttempts || 1) + 1, lastSendAttemptAt: attemptAt } : message);

export const markTimedOutMessagesFailed = (messages, cutoffTimestamp) => messages.map(message => message.deliveryState === 'pending' && (message.lastSendAttemptAt ?? new Date(message.createdAt).getTime()) <= cutoffTimestamp ? { ...message, deliveryState: 'failed', sendError: 'Sending timed out' } : message);
