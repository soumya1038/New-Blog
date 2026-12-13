export const FORUM_HISTORY_ENABLED = process.env.REACT_APP_CHAT_PHASE3_FORUM_TOPICS_ENABLED === 'true';

const groupPattern = /^[a-f0-9]{24}$/;
const topicPattern = /^[a-z0-9][a-z0-9-]{0,63}$/;
const pageSize = 25;
const positiveSequence = value => Number.isSafeInteger(value) && value > 0;
const matches = (pattern, value) => typeof value === 'string' && pattern.test(value);

export const isPrivateForumPath = value => typeof value === 'string'
  && /\/groups\/[^/?#]+\/topics(?=[/?#]|$)/i.test(value);

export const forumPath = (groupId, topicKey, sequence) => `/groups/${groupId}/topics${topicKey ? `/${topicKey}` : ''}${sequence ? `?message=${sequence}` : ''}`;

export const readForumScope = ({ groupId, topicKey, search = '' }) => {
  if (!matches(groupPattern, groupId) || (topicKey !== undefined && !matches(topicPattern, topicKey))) return null;
  const positions = new URLSearchParams(search).getAll('message');
  if (!positions.length) return { groupId, topicKey, anchor: null };
  const position = Number(positions[0]);
  return positions.length === 1 && topicKey && /^[1-9][0-9]{0,15}$/.test(positions[0]) && positiveSequence(position)
    ? { groupId, topicKey, anchor: position } : null;
};

export const fetchForumPage = async ({ api, scope, cursor, options }) => {
  const { groupId, topicKey, anchor } = scope;
  const endpoint = forumPath(groupId, topicKey) + (topicKey ? '/messages' : '');
  const params = { limit: pageSize };
  if (topicKey && cursor != null) params.beforeTopicSequence = cursor;
  else if (topicKey && anchor != null) params.atTopicSequence = anchor;
  else if (cursor != null) params.cursor = cursor;
  const { data } = await api.get(endpoint, { ...options, params });
  if (!topicKey) {
    const rows = data?.topics;
    const next = data?.pagination?.nextCursor;
    if (!Array.isArray(rows) || rows.length > pageSize || rows.some(row => row?.group !== groupId || !matches(topicPattern, row.key) || typeof row.title !== 'string')
      || new Set(rows.map(row => row.key)).size !== rows.length || (data.pagination?.hasMore && (typeof next !== 'string' || !next || next === cursor))) {
      throw new Error('Invalid forum topic list');
    }
    return { rows, next: data.pagination?.hasMore ? next : null };
  }
  const topic = data?.topic;
  const rows = data?.messages;
  const next = data?.pagination?.nextBeforeTopicSequence;
  if (topic?.group !== groupId || topic.key !== topicKey || typeof topic.title !== 'string' || !matches(groupPattern, topic.id) || !Array.isArray(rows) || rows.length > pageSize
    || rows.some((row, index) => row?.group !== groupId || row.topic !== topic.id || row.topicKey !== topicKey || !matches(groupPattern, row.id) || !positiveSequence(row.topicSequence)
      || (index > 0 && row.topicSequence <= rows[index - 1].topicSequence) || (cursor != null && row.topicSequence >= cursor))
    || (cursor == null && anchor != null && rows.at(-1)?.topicSequence !== anchor)
    || (data.pagination?.hasMore && (!positiveSequence(next) || next !== rows[0]?.topicSequence))) {
    throw new Error('Invalid forum history');
  }
  return { rows, topic, next: data.pagination?.hasMore ? next : null };
};

export const sendForumText = async ({ api, scope, attempt, options }) => {
  const { topicId, clientMessageId, content } = attempt;
  const { status, data } = await api.post(`${forumPath(scope.groupId, scope.topicKey)}/messages`, { clientMessageId, content }, options);
  const message = data?.message;
  if (!((status === 201 && data?.idempotentReplay === false) || (status === 200 && data?.idempotentReplay === true))
    || message?.group !== scope.groupId || message.topic !== topicId || message.topicKey !== scope.topicKey
    || message.clientMessageId !== clientMessageId || message.type !== 'text' || !matches(groupPattern, message._id) || !positiveSequence(message.topicSequence)) {
    throw new Error('Topic send was not confirmed');
  }
  return message;
};

export const advanceForumRead = async ({ api, scope, sequence, options }) => {
  const { data } = await api.put(`${forumPath(scope.groupId, scope.topicKey)}/read`, { sequence }, options);
  if (data?.topicKey !== scope.topicKey || !positiveSequence(data.readSequence) || data.readSequence < sequence) {
    throw new Error('Topic read position was not confirmed');
  }
  return data.readSequence;
};
