const messageRetentionIndexes = [
  {
    key: { createdAt: 1, cleanupStartedAt: 1, _id: 1 },
    options: { name: 'createdAt_1_cleanupStartedAt_1__id_1' },
  },
  {
    key: { expiresAt: 1, cleanupStartedAt: 1, _id: 1 },
    options: {
      name: 'message_explicit_expiry_cleanup_idx',
      partialFilterExpression: { expiresAt: { $type: 'date' } },
    },
  },
];

const findRetentionIndex = (indexes, { key, options }) => indexes.find(index => (
  !index.hidden && !index.sparse && !Object.hasOwn(index, 'expireAfterSeconds')
  && JSON.stringify(index.key) === JSON.stringify(key)
  && JSON.stringify(index.partialFilterExpression || null) === JSON.stringify(options.partialFilterExpression || null)
));

const assertNoMessageTtlIndexes = indexes => {
  if (indexes.some(index => Object.hasOwn(index, 'expireAfterSeconds'))) {
    throw Object.assign(new Error('Message TTL index bypasses retention policy. Remove it through the approved database change procedure.'),
      { code: 'MESSAGE_TTL_CONFLICT' });
  }
};

const assertMessageRetentionIndexes = indexes => {
  assertNoMessageTtlIndexes(indexes);
  const missing = messageRetentionIndexes.filter(index => !findRetentionIndex(indexes, index));
  if (missing.length) {
    throw Object.assign(new Error(`Message retention index prerequisites are missing: ${missing.map(index => index.options.name).join(', ')}`),
      { code: 'MESSAGE_RETENTION_INDEX_MISSING' });
  }
};

module.exports = {
  messageRetentionIndexes,
  findRetentionIndex,
  assertNoMessageTtlIndexes,
  assertMessageRetentionIndexes,
};
