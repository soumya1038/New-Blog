const crypto = require('crypto');
const { decrypt, encrypt } = require('./encryption');

const MAX_ROWS = 12;
const MAX_COLUMNS = 8;
const MAX_BUTTONS = 64;
const MAX_BUTTON_TEXT = 64;
const MAX_CALLBACK_BYTES = 64;
const MAX_PLACEHOLDER = 64;

const markupError = (message, code = 'BOT_REPLY_MARKUP_INVALID') =>
  Object.assign(new Error(message), { statusCode: 400, code });
const normalizeLabel = value => {
  const text = String(value || '').trim();
  if (!text || text.length > MAX_BUTTON_TEXT) {
    throw markupError(`Button text must be 1-${MAX_BUTTON_TEXT} characters`);
  }
  return text;
};
const normalizePlaceholder = value => {
  if (value === undefined || value === null || value === '') return '';
  const text = String(value).trim();
  if (!text || text.length > MAX_PLACEHOLDER) {
    throw markupError(
      `Input placeholder must be 1-${MAX_PLACEHOLDER} characters`
    );
  }
  return text;
};
const normalizeHttpsUrl = value => {
  let parsed;
  try {
    parsed = new URL(String(value || ''));
  } catch {
    throw markupError('Button URL must be a valid HTTPS URL');
  }
  if (
    parsed.protocol !== 'https:'
    || parsed.username
    || parsed.password
    || parsed.hash
    || !parsed.hostname
    || !['', '443'].includes(parsed.port)
  ) {
    throw markupError(
      'Button URL must use standard HTTPS without credentials or fragment'
    );
  }
  return parsed.href;
};
const normalizeRows = (rows, normalizeButton) => {
  if (!Array.isArray(rows) || !rows.length || rows.length > MAX_ROWS) {
    throw markupError(`Keyboard must contain 1-${MAX_ROWS} rows`);
  }
  let count = 0;
  const normalized = rows.map(row => {
    if (
      !Array.isArray(row)
      || !row.length
      || row.length > MAX_COLUMNS
    ) {
      throw markupError(
        `Keyboard rows must contain 1-${MAX_COLUMNS} buttons`
      );
    }
    count += row.length;
    if (count > MAX_BUTTONS) {
      throw markupError(`Keyboard supports at most ${MAX_BUTTONS} buttons`);
    }
    return row.map(normalizeButton);
  });
  return normalized;
};
const normalizeInlineButton = value => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw markupError('Inline keyboard buttons must be objects');
  }
  const text = normalizeLabel(value.text);
  const hasCallback = Object.hasOwn(value, 'callback_data');
  const hasUrl = Object.hasOwn(value, 'url');
  if (Number(hasCallback) + Number(hasUrl) !== 1) {
    throw markupError(
      'Inline button must contain exactly one callback_data or url action'
    );
  }
  if (hasCallback) {
    const callbackData = String(value.callback_data ?? '');
    const bytes = Buffer.byteLength(callbackData, 'utf8');
    if (!callbackData || bytes > MAX_CALLBACK_BYTES || /[\0\r\n]/.test(callbackData)) {
      throw markupError(
        `Callback data must be 1-${MAX_CALLBACK_BYTES} UTF-8 bytes without control lines`
      );
    }
    return {
      text,
      action: 'callback',
      callback_data: callbackData,
    };
  }
  return {
    text,
    action: 'url',
    url: normalizeHttpsUrl(value.url),
  };
};
const normalizeReplyButton = value => {
  if (typeof value === 'string') return { text: normalizeLabel(value) };
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw markupError('Reply keyboard buttons must be text values');
  }
  const keys = Object.keys(value);
  if (keys.some(key => key !== 'text')) {
    throw markupError(
      'Only text reply buttons are enabled in this backend slice'
    );
  }
  return { text: normalizeLabel(value.text) };
};
const normalizeBotReplyMarkup = value => {
  if (value === undefined || value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw markupError('Reply markup must be an object');
  }
  const variants = [
    Object.hasOwn(value, 'inline_keyboard') && 'inline_keyboard',
    Object.hasOwn(value, 'keyboard') && 'reply_keyboard',
    value.remove_keyboard === true && 'remove_keyboard',
    value.force_reply === true && 'force_reply',
  ].filter(Boolean);
  if (variants.length !== 1) {
    throw markupError('Reply markup must contain exactly one keyboard variant');
  }
  const selective = value.selective === true;
  if (variants[0] === 'inline_keyboard') {
    return {
      type: 'inline_keyboard',
      rows: normalizeRows(value.inline_keyboard, normalizeInlineButton),
    };
  }
  if (variants[0] === 'reply_keyboard') {
    return {
      type: 'reply_keyboard',
      rows: normalizeRows(value.keyboard, normalizeReplyButton),
      resize_keyboard: value.resize_keyboard === true,
      one_time_keyboard: value.one_time_keyboard === true,
      selective,
      input_field_placeholder: normalizePlaceholder(
        value.input_field_placeholder
      ),
    };
  }
  if (variants[0] === 'remove_keyboard') {
    return {
      type: 'remove_keyboard',
      selective,
    };
  }
  return {
    type: 'force_reply',
    selective,
    input_field_placeholder: normalizePlaceholder(
      value.input_field_placeholder
    ),
  };
};
const materializeBotReplyMarkup = normalized => {
  if (!normalized) return null;
  if (!Array.isArray(normalized.rows)) return { ...normalized };
  return {
    ...normalized,
    rows: normalized.rows.map(row => row.map(button => ({
      button_id: crypto.randomUUID(),
      ...button,
    }))),
  };
};
const hasCallbackButtons = markup => (
  markup?.type === 'inline_keyboard'
  && Array.isArray(markup.rows)
  && markup.rows.some(row => row.some(button => button.action === 'callback'))
);
const encryptBotReplyMarkup = markup => (
  markup ? encrypt(JSON.stringify(markup)) : null
);
const decryptBotReplyMarkup = encrypted => {
  if (!encrypted) return null;
  try {
    return JSON.parse(decrypt(encrypted));
  } catch {
    throw Object.assign(
      new Error('Stored bot reply markup is invalid'),
      { statusCode: 500, code: 'BOT_REPLY_MARKUP_CORRUPT' }
    );
  }
};
const replyMarkupForDelivery = encrypted => {
  const markup = decryptBotReplyMarkup(encrypted);
  if (!markup) return null;
  if (!Array.isArray(markup.rows)) return markup;
  return {
    ...markup,
    rows: markup.rows.map(row => row.map(button => ({
      button_id: button.button_id,
      text: button.text,
      action: button.action || 'text',
      ...(button.action === 'url' ? { url: button.url } : {}),
    }))),
  };
};
const findCallbackButton = ({ encrypted, buttonId }) => {
  const markup = decryptBotReplyMarkup(encrypted);
  if (markup?.type !== 'inline_keyboard' || !Array.isArray(markup.rows)) {
    return null;
  }
  return markup.rows
    .flat()
    .find(button => (
      button.button_id === buttonId
      && button.action === 'callback'
      && typeof button.callback_data === 'string'
    )) || null;
};

module.exports = {
  MAX_BUTTONS,
  decryptBotReplyMarkup,
  encryptBotReplyMarkup,
  findCallbackButton,
  hasCallbackButtons,
  materializeBotReplyMarkup,
  normalizeBotReplyMarkup,
  replyMarkupForDelivery,
};
