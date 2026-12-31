// Pure guard checks for the seller application verification contract.
// Transactional and Cloudinary behaviour requires the disposable replica and
// provider credentials described in the Phase 23.6 handover.
const assert = require('node:assert/strict');
const SellerApplication = require('../models/SellerApplication');
const SellerVerificationDocument = require('../models/SellerVerificationDocument');
const SellerApplicationReviewEvent = require('../models/SellerApplicationReviewEvent');
const {
  requiredDocumentTypes,
  validateRequiredDocuments,
  normalizeItems,
  safeApplicationSnapshot,
} = require('../services/sellerApplicationVerificationService');

const { readFileSync, existsSync } = require('node:fs');
const { resolve } = require('node:path');
const webValidator = resolve(__dirname, '../../redirect/src/utils/sellerTax.mjs');
const { panError, gstError, gstStates } = require('../utils/sellerTax.mjs');
if (existsSync(webValidator)) {
  const source = file => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  assert.equal(source(webValidator), source(require.resolve('../utils/sellerTax.mjs')));
}
assert.equal(panError('ABCPD1234F'), '');
assert.ok(panError('ABCDE1234F'));
assert.equal(Object.keys(gstStates).length, 36);
assert.equal(gstError('19ABCPD1234F1Z9', 'West Bengal', 'ABCPD1234F'), '');
assert.ok(gstError('19ABCPD1234F1Z9', 'Delhi', 'ABCPD1234F'));
assert.ok(gstError('19ABCPD1234F1Z9', 'West Bengal', 'ABCPF1111A'));
assert.ok(gstError('19ABCPD1234F1ZA', 'West Bengal'));
const schemaPaths = model => model.schema.paths;
assert.deepEqual(requiredDocumentTypes({ tier: 'small' }), ['pan', 'id_proof', 'bank_proof', 'selfie']);
assert.deepEqual(requiredDocumentTypes({ tier: 'big' }), ['pan', 'id_proof', 'bank_proof', 'selfie', 'gst_certificate']);
assert.equal(schemaPaths(SellerVerificationDocument).storageKey.options.select, false);
assert.equal(schemaPaths(SellerVerificationDocument).status.options.enum.includes('accepted'), true);
assert.equal(schemaPaths(SellerApplicationReviewEvent).eventKey.options.unique, true);
assert.equal(schemaPaths(SellerApplication).status.options.enum.includes('needs_info'), true);

const app = { tier: 'big', attemptNumber: 2 };
const docs = [
  { docType: 'pan', attemptNumber: 2, status: 'uploaded', createdAt: new Date(1) },
  { docType: 'id_proof', attemptNumber: 2, status: 'uploaded', createdAt: new Date(1) },
  { docType: 'bank_proof', attemptNumber: 2, status: 'uploaded', createdAt: new Date(1) },
  { docType: 'selfie', attemptNumber: 2, status: 'uploaded', createdAt: new Date(1) },
  { docType: 'gst_certificate', attemptNumber: 1, status: 'uploaded', createdAt: new Date(1) },
];
assert.deepEqual(validateRequiredDocuments(app, docs), ['gst_certificate']);
assert.deepEqual(normalizeItems([
  { docType: 'selfie', decision: 'clear', note: '' },
  { docType: 'pan', decision: 'needs_info', note: 'Image is not legible.' },
]), [
  { docType: 'selfie', decision: 'clear', note: '' },
  { docType: 'pan', decision: 'needs_info', note: 'Image is not legible.' },
]);
assert.deepEqual(normalizeItems([{ docType: 'selfie', decision: 'clear' }, { docType: 'selfie', decision: 'clear' }]), [
  { docType: 'selfie', decision: 'clear', note: '' },
]);
const snapshot = safeApplicationSnapshot({
  status: 'submitted', attemptNumber: 1, tier: 'small', structureType: 'individual', legalName: 'Example',
  businessName: '', businessType: 'individual', categories: [], phone: '', city: '', state: '', country: '',
  maskedPan: 'ABC****4F', maskedGstin: '', payoutMethod: { type: 'upi', upiId: 'ab***@upi' },
  panNumber: 'must-not-appear', gstin: 'must-not-appear', verification: {}, faceMatchResult: null,
});
assert.equal(Object.hasOwn(snapshot, 'panNumber'), false);
assert.equal(Object.hasOwn(snapshot, 'gstin'), false);
console.log('PASS seller application evidence guards, conditional GST and redaction');
