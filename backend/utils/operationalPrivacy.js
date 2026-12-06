const SENSITIVE_KEY_PATTERN =
  /(?:authorization|cookie|credential|token|secret|password|passcode|otp|content|message|body|email|phone|address|username|account|user_id|userid|conversation|recipient|sender|member|attachment|file|query|headers?)/i;
const OBJECT_ID_PATTERN = /\b[a-f0-9]{24}\b/gi;
const UUID_PATTERN =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi;
const EMAIL_PATTERN =
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]+\b/gi;
const JWT_PATTERN =
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const CREDENTIAL_VALUE_PATTERN =
  /\b(authorization|access[_-]?token|refresh[_-]?token|id[_-]?token|api[_-]?key|secret|password|signature|otp)\s*[:=]\s*["']?[^"',\s&}]+/gi;
const SAFE_OPERATIONAL_SCALAR_PATTERN = /^[A-Za-z0-9_.:/-]{1,160}$/;

const redactOperationalText = value => {
  const text = String(value || '').slice(0, 2000);
  return text
    .replace(BEARER_PATTERN, 'Bearer [redacted]')
    .replace(JWT_PATTERN, '[redacted-jwt]')
    .replace(CREDENTIAL_VALUE_PATTERN, '$1=[redacted]')
    .replace(EMAIL_PATTERN, '[redacted-email]')
    .replace(UUID_PATTERN, '[redacted-uuid]')
    .replace(OBJECT_ID_PATTERN, '[redacted-object-id]');
};

const sanitizeOperationalValue = (value, depth = 0) => {
  if (depth > 3) return '[truncated]';
  if (value === null || value === undefined) return value;
  if (
    typeof value === 'number'
    || typeof value === 'boolean'
  ) {
    return value;
  }
  if (typeof value === 'string') {
    const redacted = redactOperationalText(value);
    return SAFE_OPERATIONAL_SCALAR_PATTERN.test(redacted)
      ? redacted
      : '[redacted-text]';
  }
  if (Array.isArray(value)) {
    return value
      .slice(0, 20)
      .map(item => sanitizeOperationalValue(item, depth + 1));
  }
  if (typeof value !== 'object') return String(value);

  const sanitized = {};
  for (const [key, nestedValue] of Object.entries(value).slice(0, 50)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) continue;
    sanitized[key] = sanitizeOperationalValue(nestedValue, depth + 1);
  }
  return sanitized;
};

const sanitizeSentryEvent = event => {
  if (!event || typeof event !== 'object') return event;
  const sanitized = {
    ...event,
    user: undefined,
    request: event.request?.method
      ? { method: String(event.request.method).slice(0, 16) }
      : undefined,
    message: event.message ? '[redacted-error-message]' : event.message,
    transaction: event.transaction
      ? redactOperationalText(event.transaction).split('?')[0]
      : event.transaction,
    tags: sanitizeOperationalValue(event.tags),
    extra: sanitizeOperationalValue(event.extra),
    contexts: sanitizeOperationalValue(event.contexts),
    breadcrumbs: Array.isArray(event.breadcrumbs)
      ? event.breadcrumbs.slice(-50).map(item => ({
        timestamp: item.timestamp,
        type: item.type,
        category: item.category,
        level: item.level,
      }))
      : event.breadcrumbs,
  };

  if (Array.isArray(event.exception?.values)) {
    sanitized.exception = {
      ...event.exception,
      values: event.exception.values.map(item => ({
        ...item,
        value: item.value ? '[redacted-error-message]' : item.value,
      })),
    };
  }
  if (Array.isArray(event.spans)) {
    sanitized.spans = event.spans.map(span => ({
      ...span,
      description: span.description
        ? redactOperationalText(span.description)
        : span.description,
      data: sanitizeOperationalValue(span.data),
    }));
  }
  return sanitized;
};

const sanitizeSentryCaptureContext = context => ({
  tags: sanitizeOperationalValue(context?.tags),
  extras: sanitizeOperationalValue(context?.extras),
  level: context?.level,
});

module.exports = {
  SENSITIVE_KEY_PATTERN,
  redactOperationalText,
  sanitizeOperationalValue,
  sanitizeSentryEvent,
  sanitizeSentryCaptureContext,
};
