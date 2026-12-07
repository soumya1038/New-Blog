const { createHash } = require('node:crypto');
const { physicalTemplates, normalizeCategoryAttribute } = require('./catalogCategoryAttributes');
const { PILOT_POLICY_VERSION } = require('./catalogQcPolicy');

const BOOKMARK = 'handmade-bookmark';
const templateKey = 'bookmark-v1';
const bookmark = physicalTemplates[templateKey];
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
const unresolvedText = new RegExp(
  '^(?:(?:title|description|(?:product |listing )?details|information|specifications?) )?' +
  '(?:to be (?:confirmed|determined|provided|added|updated|finalized)|(?:awaiting|pending) (?:confirmation|verification)|' +
  'not (?:yet )?(?:confirmed|provided|available))' +
  '(?: (?:later|soon|by (?:the )?(?:maker|seller|supplier|manufacturer)|' +
  '(?:after|once|when) (?:the )?(?:(?:product |listing )?details|information|specifications) (?:are|become) available))*[.!?]*$',
  'u',
);
const qualityIssue = (field, value) => {
  if (typeof value !== 'string') return null;
  const normalized = qualityText(value);
  const placeholder = /^(?:unknown|pending|unspecified|not (?:known|sure|available|applicable|provided)|to be (?:confirmed|determined)|tbd|n\s*\/?\s*a|none|[-?]+)[.!?]*$/u;
  if (!normalized || placeholder.test(normalized) || unresolvedText.test(normalized.replace(/\s+/gu, ' '))) return 'PLACEHOLDER';
  if (/\b(?:not sure|unsure)\s+(?:if|whether|about)\b|\b(?:material|dimensions|composition|origin)\s+(?:(?:is|are) )?(?:unknown|pending|tbd)\b/u.test(normalized)) {
    return 'AMBIGUOUS_VALUE';
  }
  if (!['title', 'description', 'care'].includes(field.key)) {
    if (/^(?:to be (?:confirmed|determined|provided)|awaiting (?:confirmation|verification))\b/u.test(normalized)) {
      return 'PLACEHOLDER';
    }
    const parts = normalized.split('/');
    const ambiguousSlash = parts.length > 1 && !parts.every(part => /\d+(?:\.\d+)?\s*%\s*\p{L}/u.test(part));
    if (ambiguousSlash || /(?:\s\bor\b\s|\b(?:maybe|possibly|probably|not sure|unknown|pending|tbd)\b)/u.test(normalized)) {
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
  const hostField = categoryKey === BOOKMARK && field.scope === 'product' && bookmark.fields.find(row => row.key === field.key);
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

const bookmarkPayload = {
  label: bookmark.label,
  fulfillment: 'physical',
  policyVersion: PILOT_POLICY_VERSION,
  fields: [
    { key: 'title', label: 'Title', type: 'text', minLength: 10, maxLength: 200, scope: 'product', required: true },
    { key: 'description', label: 'Description', type: 'text', minLength: 50, maxLength: 6000, scope: 'product', required: true },
    ...bookmark.fields.map(field => ({
      ...field, scope: 'product', required: false, ...(field.type === 'text' && { minLength: 1 }),
    })),
  ],
  axes: bookmark.axes,
};

module.exports = { BOOKMARK, bookmark, bookmarkPayload, templateKey, canonicalize, canonicalHash, orderedFields,
  only, isObject, fail, validClaimValue, qualityIssue };
