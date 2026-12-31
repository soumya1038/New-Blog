const mongoose = require('mongoose');
const Application = require('../models/SellerApplication');
const Change = require('../models/SellerChangeRequest');
const Document = require('../models/SellerVerificationDocument');
const Review = require('../models/SellerApplicationReviewEvent');
const { scopedChanges, safeApplicationSnapshot } = require('./sellerApplicationVerificationService');
const { panError, gstError, registrationState } = require('../utils/sellerTax.mjs');
const { encrypt, decrypt } = require('../utils/encryption');

function fail(field, message, status = 400) {
  throw Object.assign(new Error(message), { field, status, sellerInput: true });
}

function formatChecked() {
  return { status: 'format_valid', checkedAt: new Date(), note: 'Format checked. Independent review required.' };
}

function prepare(body, active) {
  const scope = body.changeScope;
  if (typeof scope !== 'string' || !Object.hasOwn(scopedChanges, scope)) fail('changeScope', 'Choose one change.');
  const keys = new Set(['changeScope', 'baseRevision', 'previousAttempt', 'agreedToTerms', 'changeReason']);
  const read = field => {
    keys.add(field);
    const value = body[field] ?? '';
    if (typeof value !== 'string' || value.length > 500) fail(field, 'Check this value. Use up to 500 characters.');
    return value.trim();
  };
  const changeReason = read('changeReason');
  if (scope === 'phone' && !changeReason) fail('changeReason', 'Tell us why you need to change your phone number.');
  if (body.agreedToTerms !== 'true') fail('agreedToTerms', 'Confirm the change before submitting.');
  if ((scope === 'pan_proof' && !active.maskedPan) || (scope === 'gst_proof' && !active.maskedGstin) ||
      (scope === 'proof' && !active.payoutMethod?.type)) {
    fail('changeScope', 'Add the missing details together with their proof first.');
  }
  const update = { changeScope: scope, changeReason };
  if (scope === 'selfie' && read('captureMethod') !== 'camera') fail('selfie', 'Take a new photo using the camera.');
  const verification = active.verification?.toObject() || {};
  if (scope === 'phone') {
    const phone = read('phone').replace(/[\s()-]/g, '').replace(/^(?:\+91|91)(?=\d{10}$)/, '');
    if (!/^[6-9]\d{9}$/.test(phone)) fail('phone', 'Enter a 10-digit Indian mobile number.');
    if (active.phone?.replace(/\D/g, '').slice(-10) === phone) fail('phone', 'This number is already on your account.');
    update.phone = phone;
    verification.phone = formatChecked();
  }
  if (['pan', 'pan_gst', 'gst'].includes(scope)) {
    const pan = scope === 'gst' ? decrypt(active.panNumber || '') : read('panNumber').toUpperCase();
    if (panError(pan)) {
      if (scope === 'gst') fail('gstin', 'A valid approved PAN is needed. Choose PAN and GSTIN together.');
      fail('panNumber', panError(pan));
    }
    if (scope !== 'gst') {
      if (scope === 'pan' && (active.gstin || active.maskedGstin) && decrypt(active.gstin || '').slice(2, 12) !== pan) {
        fail('panNumber', 'Your GSTIN contains a different PAN. Choose PAN and GSTIN together.');
      }
      update.panNumber = encrypt(pan);
      update.maskedPan = pan.slice(0, 3) + '****' + pan.slice(-3);
      verification.pan = formatChecked();
    }
    if (scope !== 'pan') {
      const state = registrationState(read('state'));
      if (!state) fail('state', 'Select the state on your GST certificate.');
      const gst = read('gstin').toUpperCase();
      const problem = gstError(gst, state, pan);
      if (problem) fail('gstin', problem);
      update.gstin = encrypt(gst);
      update.maskedGstin = gst.slice(0, 4) + '********' + gst.slice(-3);
      update.state = state;
    }
  }
  if (scope === 'payout') {
    const type = read('payoutType');
    if (type === 'upi') {
      const upiId = read('upiId').toLowerCase();
      if (!/^[a-z0-9._-]{2,256}@[a-z][a-z0-9._-]{1,64}$/.test(upiId)) fail('upiId', 'Enter a UPI ID like name@bank.');
      update.payoutMethod = { type, upiId };
    } else if (type === 'bank') {
      const account = read('bankAccount');
      const ifsc = read('ifsc').toUpperCase();
      const holder = read('accountHolderName');
      if (!holder) fail('accountHolderName', 'Enter the account holder’s name.');
      if (!/^\d{9,18}$/.test(account)) fail('bankAccount', 'Enter 9 to 18 digits.');
      if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) fail('ifsc', 'Check the 11-character IFSC.');
      update.payoutMethod = { type, bankAccount: encrypt(account), bankAccountMasked: '****' + account.slice(-4), ifsc, accountHolderName: holder };
    } else fail('payoutType', 'Choose UPI or bank transfer.');
    verification.bank = type === 'bank' ? formatChecked() : { status: 'not_started' };
    verification.upi = type === 'upi' ? formatChecked() : { status: 'not_started' };
  }
  if (Object.keys(body).some(k => !keys.has(k))) fail('changeScope', 'Only send details for the selected change.');
  return { ...update, verification };
}

function checkPrevious(previous, body) {
  if (String(previous?.attemptNumber ?? 0) !== body.previousAttempt ||
      previous && !['approved', 'rejected', 'withdrawn', 'needs_info'].includes(previous.status)) {
    fail('changeScope', 'Another request is active. Reload its status before continuing.', 409);
  }
  if (previous?.status === 'needs_info' && previous.changeScope !== body.changeScope) {
    fail('changeScope', 'Finish the requested correction first.', 409);
  }
}

// Storage calls stay outside transactions. Recheck both versions before freezing the proposal.
async function planChange(user, body) {
  if (!user.isVerified || !user.isSeller) fail('changeScope', 'A verified seller account is required.', 403);
  const active = await Application.findOne({ userId: user._id, status: 'approved' })
    .select('+panNumber +gstin +razorpayVerification.accountId +razorpayVerification.referenceId').maxTimeMS(3000);
  if (!active?.updatedAt || String(active.__v ?? 0) !== body.baseRevision) fail('changeScope', 'Approved details changed. Reload before editing.', 409);
  if (active.razorpayVerification?.accountId || active.razorpayVerification?.referenceId ||
      active.razorpayVerification?.status === 'verified') fail('changeScope', 'This account needs a separate provider review. Contact support.', 409);
  const previous = await Change.findOne({ userId: user._id }).maxTimeMS(3000);
  checkPrevious(previous, body);
  const changes = prepare(body, active);
  if (body.changeScope === 'proof' && !(active.payoutMethod?.bankAccountMasked || active.payoutMethod?.upiId)) {
    fail('changeScope', 'Add your payout destination with the new proof.');
  }
  const current = active.toObject();
  const snapshot = {};
  for (const field of ['legalName', 'businessName', 'businessType', 'categories', 'bio', 'phone', 'city', 'state',
    'country', 'tier', 'tierDeclaredAt', 'structureType', 'maskedPan', 'maskedGstin', 'payoutMethod']) {
    snapshot[field] = current[field];
  }
  if (snapshot.payoutMethod?.upiId) {
    const handle = snapshot.payoutMethod.upiId.split('@')[1];
    snapshot.payoutMethod.upiId = handle ? '***@' + handle : '';
  }
  const now = new Date();
  const attemptNumber = Math.max(previous?.attemptNumber || 0, active.$isDefault('attemptNumber') ? 0 : active.attemptNumber) + 1;
  return {
    scope: changes.changeScope, previousRevision: previous?.__v,
    proposal: {
      ...snapshot, ...changes, _id: active._id, userId: active.userId,
      attemptNumber, status: 'submitted', lastSubmittedAt: now, agreedToTerms: true, agreedAt: now,
      baseRevision: active.__v ?? 0, baseUpdatedAt: active.updatedAt,
    },
  };
}

async function commitChange(plan, files) {
  const { proposal, scope, previousRevision } = plan;
  const { _id, userId, attemptNumber } = proposal;
  const types = scopedChanges[scope].docs;
  if (files.length !== types.length || types.some(type => !files.some(file => file.docType === type))) {
    fail('changeScope', 'Attach the required files for this change.');
  }
  return mongoose.connection.transaction(async session => {
    const active = await Application.findOne({ _id, userId, status: 'approved' }).select('updatedAt __v').session(session).lean();
    if (!active || active.updatedAt?.getTime() !== proposal.baseUpdatedAt.getTime() || (active.__v ?? 0) !== proposal.baseRevision) {
      fail('changeScope', 'Approved details changed. Reload before editing.', 409);
    }
    const previous = await Change.findOne({ userId }).select('+panNumber +gstin +payoutMethod.bankAccount').session(session);
    if (previous?.__v !== previousRevision || previous && !previous._id.equals(_id)) {
      fail('changeScope', 'Your request changed. Reload its status.', 409);
    }
    const application = previous || new Change(proposal);
    if (previous) {
      // Overwrite the working copy, retaining immutable submissions in the review log.
      previous.overwrite({ ...proposal, attemptHistory: previous.attemptHistory, createdAt: previous.createdAt, __v: previous.__v });
    }
    await application.save({ session });
    const items = [];
    for (const file of files) {
      const [doc] = await Document.create([{ ...file, userId, applicationId: _id, attemptNumber }], { session });
      items.push({ docType: file.docType, documentId: doc._id });
    }
    await Review.create([{
      eventKey: _id + ':' + attemptNumber + ':submitted', applicationId: _id, userId, attemptNumber, change: true,
      action: 'submitted', items, snapshot: safeApplicationSnapshot(application),
    }], { session });
    return application;
  });
}

module.exports = { planChange, commitChange };
