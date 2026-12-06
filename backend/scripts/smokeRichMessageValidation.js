#!/usr/bin/env node

const assert = require('assert/strict');
const { validateRichMessage } = require('../utils/richMessageValidation');

assert.deepEqual(validateRichMessage('contact', { displayName: 'Alex', phoneNumber: '+91 98765-43210' }).value, { displayName: 'Alex', phoneNumber: '+91 98765-43210' });
assert.ok(validateRichMessage('contact', { displayName: 'Alex', phoneNumber: 'javascript:alert(1)' }).error);
assert.equal(validateRichMessage('location', { latitude: 22.5726, longitude: 88.3639, livePeriodSeconds: 900 }).value.livePeriodSeconds, 900);
assert.ok(validateRichMessage('location', { latitude: 91, longitude: 0 }).error);
assert.equal(validateRichMessage('poll', { question: 'Choose one', options: ['A', 'B'], quiz: true, correctOptionIndex: 1 }).value.correctOptionIndex, 1);
assert.ok(validateRichMessage('poll', { question: 'Duplicate', options: ['Same', 'same'] }).error);
assert.ok(validateRichMessage('poll', { question: 'Too few', options: ['Only'] }).error);
assert.ok(validateRichMessage('link_preview', { url: 'http://127.0.0.1' }).error);

console.log('rich message validation smoke ok');
