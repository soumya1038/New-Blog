'use strict';

const crypto = require('crypto');

class LekhonBotApiError extends Error {
  constructor({ status, code, message, retryAfterSeconds = 0 }) {
    super(message);
    this.name = 'LekhonBotApiError';
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

class LekhonBotClient {
  constructor({
    token,
    baseUrl = 'http://localhost:5000/api/bot/v1',
    fetchImpl = globalThis.fetch,
  }) {
    if (!token) throw new Error('A bot token is required');
    if (typeof fetchImpl !== 'function') {
      throw new Error('A Fetch API implementation is required');
    }
    this.token = token;
    this.baseUrl = String(baseUrl).replace(/\/+$/, '');
    this.fetch = fetchImpl;
  }

  async request(path, {
    method = 'GET',
    body,
    idempotencyKey,
    signal,
  } = {}) {
    const headers = {
      Authorization: `Bearer ${this.token}`,
      Accept: 'application/json',
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    const response = await this.fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || payload?.ok === false) {
      const retryAfterSeconds = Number(
        response.headers.get('retry-after')
        || payload?.error?.retry_after
        || 0
      );
      throw new LekhonBotApiError({
        status: response.status,
        code: payload?.error?.code || 'BOT_API_REQUEST_FAILED',
        message: payload?.error?.message || 'Bot API request failed',
        retryAfterSeconds,
      });
    }
    return payload.result;
  }

  getMe(options) {
    return this.request('/me', options);
  }

  getUpdates({ offset, limit = 100, signal } = {}) {
    const query = new URLSearchParams();
    if (offset !== undefined && offset !== null) {
      query.set('offset', String(offset));
    }
    query.set('limit', String(limit));
    return this.request(`/updates?${query}`, { signal });
  }

  sendMessage({
    conversationId,
    text,
    topicId,
    replyMarkup,
    idempotencyKey = crypto.randomUUID(),
    signal,
  }) {
    return this.request('/messages', {
      method: 'POST',
      idempotencyKey,
      signal,
      body: {
        conversation_id: conversationId,
        text,
        ...(topicId ? { topic_id: topicId } : {}),
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      },
    });
  }

  answerCallbackQuery({
    callbackQueryId,
    text = '',
    showAlert = false,
    signal,
  }) {
    return this.request('/answer-callback-query', {
      method: 'POST',
      signal,
      body: {
        callback_query_id: callbackQueryId,
        text,
        show_alert: showAlert,
      },
    });
  }

  async poll({
    offset = 0,
    limit = 100,
    idleDelayMs = 1000,
    signal,
    onUpdate,
  }) {
    let nextOffset = offset;
    while (!signal?.aborted) {
      try {
        const updates = await this.getUpdates({
          offset: nextOffset,
          limit,
          signal,
        });
        for (const update of updates) {
          await onUpdate(update);
          nextOffset = Math.max(nextOffset, Number(update.sequence) + 1);
        }
        if (!updates.length) {
          await new Promise((resolve, reject) => {
            const timeout = setTimeout(resolve, idleDelayMs);
            signal?.addEventListener('abort', () => {
              clearTimeout(timeout);
              reject(signal.reason || new Error('Polling aborted'));
            }, { once: true });
          });
        }
      } catch (error) {
        if (signal?.aborted) throw error;
        if (
          error instanceof LekhonBotApiError
          && error.retryAfterSeconds > 0
        ) {
          await new Promise(resolve => {
            setTimeout(resolve, error.retryAfterSeconds * 1000);
          });
          continue;
        }
        throw error;
      }
    }
  }
}

module.exports = {
  LekhonBotApiError,
  LekhonBotClient,
};

if (require.main === module) {
  const token = process.env.LEKHON_BOT_TOKEN;
  const client = new LekhonBotClient({
    token,
    baseUrl: process.env.LEKHON_BOT_API_URL,
  });
  client.getMe()
    .then(bot => {
      console.log(JSON.stringify({
        bot_id: bot.bot_id,
        username: bot.username,
        environment: bot.environment,
      }));
    })
    .catch(error => {
      console.error(error.code || error.name, error.message);
      process.exitCode = 1;
    });
}
