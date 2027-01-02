const { createHash } = require('node:crypto');
const { physicalTemplates, normalizeCategoryAttribute } = require('./catalogCategoryAttributes');
const { PILOT_POLICY_VERSION } = require('./catalogQcPolicy');

const BOOKMARK = 'handmade-bookmark';
const templateKey = 'bookmark-v1';
const bookmark = physicalTemplates[templateKey];
const categories = new Map([
  [BOOKMARK, { ...bookmark, templateKey }],
  ['notebook', { ...physicalTemplates['notebook-v1'], templateKey: 'notebook-v1' }],
]);
const hostTemplate = key => {
  const template = categories.get(key);
  if (!template) fail(404, 'Listing category unavailable.');
  return template;
};
const keyPattern = /^[a-z][a-zA-Z0-9_]{0,63}$/;
const reserved = new Set(['constructor', 'prototype']);
const isObject = value => value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
const fail = (statusCode, message, details) => {
  throw Object.assign(new Error(message), { statusCode, details });
};

const only = (value, keys, label) => {
  if (!isObject(value) || Object.keys(value).some(key => !keys.includes(key))) {
    fail(400, `Invalid ${label} fields.`);
  }
};

const canonicalize = value => {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().filter(key => value[key] !== undefined)
    .map(key => [key, canonicalize(value[key])]));
};
const canonicalHash = value => createHash('sha256').update(JSON.stringify(canonicalize(value))).digest('hex');

const qualityText = value => value.normalize('NFKC').replace(/\p{Cf}/gu, '').trim().toLowerCase();
const exactPlaceholder = /^(?:unknown|pending|unspecified|not (?:known|sure|available|applicable|provided)|t[. ]?b[. ]?d|n\s*\/?\s*a|none|[-?]+)$/u;
const listingText = '(?:(?:the|this|these|our|more) )?(?:(?:product|listing|item|bookmark) )?(?:title|description|details|information|specs|specifications?)';
const party = "[\\p{L}\\p{M}]+(?:[ '-][\\p{L}\\p{M}]+){0,2}";
const confirmed = 'confirmed|verified|determined|decided|finali[sz]ed|approved|reviewed';
const supplied = 'provided|supplied|added|updated|shared|posted|published|released|uploaded|listed|written|prepared';
const confirmation = '(?:final )?(?:confirmation|verification|approval|review)';
const pending = `(?:pending(?: ${confirmation})?|(?:awaiting|waiting for|needs?|requires?) ${confirmation})`;
const unavailable = `(?:unknown|unspecified|unavailable|missing|not (?:yet |currently )?(?:known|available|ready|${confirmed}|${supplied}))`;
const future = `(?:(?:(?:has|have) yet |yet |needs? )?to be (?:${confirmed}|${supplied})|to follow|forthcoming|coming (?:soon|later)|` +
  `(?:will|shall) (?:(?:soon|shortly) )?(?:(?:not )?be (?:available|${confirmed}|${supplied})|follow|come))`;
const listingSubject = `(?:${listingText}(?: *[:—–-] *| ))?`;
const statusStart = '(?:(?:is|are|was|were|remains?|remained) )?(?:(?:still|currently) )?';
const statusStatement = `${listingSubject}${statusStart}(?:${pending}|${unavailable}|${future}|` +
  `(?:has|have) not (?:yet )?been (?:${confirmed}|${supplied}))`;
const supplyAction = '(?:add|provide|supply|share|send|upload|post|publish|confirm|verify|update)';
const actorStatement = `(?:i|we|they|he|she|you|(?:the|our|my|your) ${party}) (?:` +
  `(?:(?:will|shall) (?:soon )?|(?:am|is|are) yet to )${supplyAction}|` +
  `(?:am|is|are) (?:still )?(?:awaiting|waiting for) ${confirmation} (?:of|on|for)|` +
  `(?:has|have) not (?:yet )?(?:${confirmed}|${supplied})) ${listingText}`;
const whenAvailable = `(?:after|once|when|until) (?:${listingText} (?:is|are|becomes?) )?(?:available|ready|known|confirmed|verified)`;
const timing = `(?:later|soon|shortly|yet|in due course|before (?:publication|listing|release|launch)|${whenAvailable})`;
const attributed = `(?:by|from) (?:(?:the|a|an|our|my|your) )?${party}`;
// shortcut: match whole English status statements using the supported grammar. Extend it with paired examples as needs emerge.
const unresolvedText = new RegExp(
  `^(?:${statusStatement}|${actorStatement}|no ${listingText})(?: (?:${timing}|${attributed})){0,3}$`, 'u',
);
const statementText = normalized => normalized.replace(/\s+/gu, ' ')
  .replace(/[.!?…]+$/u, '')
  .replace(/^(?:\(([^()]*)\)|\[([^\[\]]*)\]|"([^"]*)"|“([^”]*)”)$/u, '$1$2$3$4')
  .trim().replace(/[.!?…]+$/u, '')
  .replace(/\b(is|are|was|were|has|have)n['’]t\b/gu, '$1 not')
  .replace(/\b(i|we|they|he|she|you)['’]ll\b/gu, '$1 will')
  .replace(/\b(we|they|you)['’]re\b/gu, '$1 are')
  .replace(/\bi['’]m\b/gu, 'i am');

const alternativeSeparator = /\s(?:or[,:]?\s|\(?(?:vs(?:\.\s*|\s+)|versus\s+))\S|\S\s*\|\s*\S/u;
const alternativeList = /^(?:(?:(?:choose|choice|decide|select|pick) )?between \S.* and \S|one of\s*:\s*\S.*[,;]\s*\S)/u;

const qualityIssue = (field, value) => {
  if (typeof value !== 'string') return null;
  const normalized = qualityText(value);
  const statement = statementText(normalized);
  if (!statement || exactPlaceholder.test(statement) || unresolvedText.test(statement)) return 'PLACEHOLDER';
  if (/\b(?:not sure|unsure)\s+(?:if|whether|about)\b|\b(?:material|dimensions|composition|origin)\s+(?:(?:is|are) )?(?:unknown|pending|tbd)\b/u.test(normalized)) {
    return 'AMBIGUOUS_VALUE';
  }
  if (!['title', 'description', 'care'].includes(field.key)) {
    if (/^(?:to be (?:confirmed|determined|provided)|awaiting (?:confirmation|verification))\b/u.test(normalized)) {
      return 'PLACEHOLDER';
    }
    const parts = normalized.split('/');
    const ambiguousSlash = parts.length > 1 && !parts.every(part => /\d+(?:\.\d+)?\s*%\s*\p{L}/u.test(part));
    if (ambiguousSlash || alternativeSeparator.test(statement) || alternativeList.test(statement) ||
      /\b(?:maybe|possibly|probably|not sure|unknown|pending|tbd)\b/u.test(normalized)) {
      return 'AMBIGUOUS_VALUE';
    }
  }
  return null;
};

const validValue = (field, value) => {
  if (field.type === 'boolean') return typeof value === 'boolean';
  if (field.type === 'number') return Number.isSafeInteger(value) && value >= field.min && value <= field.max;
  if (field.type === 'enum') return typeof value === 'string' && field.values.includes(value);
  const text = typeof value === 'string' ? value.trim() : '';
  return text.length >= field.minLength && text.length <= field.maxLength &&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(text);
};

const validClaimValue = (categoryKey, field, value) => {
  const hostField = field.scope === 'product' && categories.get(categoryKey)?.fields.find(row => row.key === field.key);
  if (hostField) {
    try { normalizeCategoryAttribute(hostField, value); } catch (error) {
      if (error.statusCode !== 400) throw error;
      return false;
    }
  }
  return validValue(field, value);
};

const orderedFields = payload => {
  only(payload, ['label', 'fulfillment', 'fields', 'axes', 'policyVersion'], 'schema');
  if (typeof payload.label !== 'string' || !payload.label.trim() || payload.label.length > 120 ||
    payload.fulfillment !== 'physical' || typeof payload.policyVersion !== 'string' ||
    !/^[a-z0-9-]{1,80}$/.test(payload.policyVersion) || !Array.isArray(payload.fields) ||
    !payload.fields.length || payload.fields.length > 64 || !Array.isArray(payload.axes) || payload.axes.length > 16) {
    fail(400, 'Invalid schema definition.');
  }
  const fields = new Map();
  for (const field of payload.fields) {
    only(field, ['key', 'label', 'type', 'scope', 'required', 'min', 'max', 'minLength', 'maxLength', 'unit',
      'values', 'presets', 'condition', 'evidenceRequired'], 'schema field');
    if (!keyPattern.test(field.key) || typeof field.key !== 'string' || reserved.has(field.key) || fields.has(field.key) ||
      typeof field.label !== 'string' || !field.label.trim() || field.label.length > 120 ||
      !['product', 'variant'].includes(field.scope) || !['text', 'number', 'boolean', 'enum'].includes(field.type) ||
      typeof field.required !== 'boolean' || (field.evidenceRequired !== undefined && typeof field.evidenceRequired !== 'boolean') ||
      (field.unit !== undefined && (typeof field.unit !== 'string' || field.unit.length > 24)) ||
      (field.presets !== undefined && (!Array.isArray(field.presets) || field.presets.length > 32 ||
        field.presets.some(value => typeof value !== 'string' || value.length > 120)))) fail(400, 'Invalid schema field.');
    if (field.type === 'text' && (!Number.isSafeInteger(field.minLength) || !Number.isSafeInteger(field.maxLength) ||
      field.minLength < 1 || field.maxLength > 6000 || field.minLength > field.maxLength)) fail(400, 'Invalid text bounds.');
    if (field.type === 'number' && (!Number.isSafeInteger(field.min) || !Number.isSafeInteger(field.max) ||
      field.min > field.max)) fail(400, 'Invalid number bounds.');
    if (field.type === 'enum' && (!Array.isArray(field.values) || !field.values.length || field.values.length > 32 ||
      field.values.some(value => typeof value !== 'string' || !value.trim() || value.length > 120) ||
      new Set(field.values).size !== field.values.length)) fail(400, 'Invalid schema choices.');
    fields.set(field.key, field);
  }
  const axes = new Set();
  for (const axis of payload.axes) {
    only(axis, ['key', 'label', 'type', 'presets', 'min', 'max'], 'schema axis');
    if (typeof axis.key !== 'string' || !keyPattern.test(axis.key) || reserved.has(axis.key) || axes.has(axis.key) ||
      typeof axis.label !== 'string' || !axis.label.trim() || axis.label.length > 120 ||
      !['text', 'number'].includes(axis.type) || !Array.isArray(axis.presets) || axis.presets.length > 32 ||
      axis.presets.some(value => typeof value !== 'string' || value.length > 120) ||
      (axis.type === 'number' && (!Number.isSafeInteger(axis.min) || !Number.isSafeInteger(axis.max) || axis.min > axis.max))) {
      fail(400, 'Invalid schema axis.');
    }
    axes.add(axis.key);
  }
  const seen = new Set(), visiting = new Set(), ordered = [];
  const visit = field => {
    if (visiting.has(field.key)) fail(400, 'Schema dependencies contain a cycle.');
    if (seen.has(field.key)) return;
    visiting.add(field.key);
    if (field.condition !== undefined) {
      only(field.condition, ['field', 'operator', 'value'], 'schema condition');
      const controller = fields.get(field.condition.field);
      if (!controller || !controller.required || (field.scope === 'product' && controller.scope === 'variant') ||
        !['eq', 'neq'].includes(field.condition.operator) || !validValue(controller, field.condition.value) ||
        qualityIssue(controller, field.condition.value)) fail(400, 'Invalid schema dependency.');
      visit(controller);
    }
    visiting.delete(field.key);
    seen.add(field.key);
    ordered.push(field);
  };
  for (const field of fields.values()) visit(field);
  return ordered;
};

const categoryPayload = ({ label, fields, axes }) => ({
  label,
  fulfillment: 'physical',
  policyVersion: PILOT_POLICY_VERSION,
  fields: [
    { key: 'title', label: 'Title', type: 'text', minLength: 10, maxLength: 200, scope: 'product', required: true },
    { key: 'description', label: 'Description', type: 'text', minLength: 50, maxLength: 6000, scope: 'product', required: true },
    ...fields.map(field => ({
      ...field, scope: 'product', required: field.required === true, ...(field.type === 'text' && { minLength: 1 }),
    })),
  ],
  axes: canonicalize(axes),
});
const bookmarkPayload = categoryPayload(bookmark);

module.exports = { BOOKMARK, bookmark, bookmarkPayload, templateKey, categories, hostTemplate, categoryPayload, canonicalize, canonicalHash, orderedFields,
  only, isObject, fail, validClaimValue, qualityIssue };
