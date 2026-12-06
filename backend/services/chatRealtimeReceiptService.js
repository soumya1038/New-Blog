const {
  recordChatOperation,
} = require('../utils/chatOperationalTelemetry');

const parseAckTimeoutMs = () => {
  const parsed = Number(process.env.CHAT_SOCKET_RECEIPT_ACK_TIMEOUT_MS);
  if (!Number.isSafeInteger(parsed)) return 5000;
  return Math.max(500, Math.min(30000, parsed));
};

const isSocketReceiptAckEnabled = () =>
  process.env.CHAT_SOCKET_RECEIPT_ACK_ENABLED === 'true';

const classifyAckOutcome = ({ error, responses } = {}) => {
  if (error) return 'timeout';
  if (!Array.isArray(responses) || responses.length === 0) {
    return 'cancelled';
  }
  return responses.every(response => response?.status === 'received')
    ? 'success'
    : 'client_error';
};

const emitChatSyncAvailability = ({
  operator,
  payload,
} = {}) => {
  if (!operator || typeof operator.emit !== 'function') {
    throw new TypeError('A Socket.IO broadcast operator is required');
  }

  if (!isSocketReceiptAckEnabled()) {
    operator.emit('chat:sync:available', payload);
    return { receiptRequested: false };
  }
  if (typeof operator.timeout !== 'function') {
    throw new TypeError('Socket receipt acknowledgement requires timeout support');
  }

  const startedAt = process.hrtime.bigint();
  operator
    .timeout(parseAckTimeoutMs())
    .emit('chat:sync:available', payload, (error, responses) => {
      recordChatOperation({
        service: 'sockets',
        operation: 'socket_receipt_ack',
        outcome: classifyAckOutcome({ error, responses }),
        durationMs: Number(process.hrtime.bigint() - startedAt) / 1e6,
      });
    });
  return { receiptRequested: true };
};

module.exports = {
  classifyAckOutcome,
  emitChatSyncAvailability,
  isSocketReceiptAckEnabled,
};
