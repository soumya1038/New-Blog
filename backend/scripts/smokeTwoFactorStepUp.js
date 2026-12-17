const assert = require('assert');
const { getChallengeCleanupMethods } = require('../utils/twoFactor');

assert.deepStrictEqual(getChallengeCleanupMethods('authenticator'), ['sms', 'authenticator']);
assert.deepStrictEqual(getChallengeCleanupMethods('sms'), ['sms', 'authenticator']);
assert.deepStrictEqual(getChallengeCleanupMethods('password'), ['password']);
assert.deepStrictEqual(getChallengeCleanupMethods('biometric'), ['biometric']);

console.log('Two-factor step-up cleanup guard passed.');
