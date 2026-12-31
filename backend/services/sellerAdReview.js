// Independent, development-only advertising review. The review history is the
// authority. The runtime never needs write permissions on the simulation wallet.
const mongoose = require('mongoose');
const Event = require('../models/SellerApplicationReviewEvent');
const Documents = require('../models/SellerVerificationDocument');
const { canonicalHash } = require('../utils/catalogSchemaRules');
const { DOCUMENT_TYPES } = require('./sellerApplicationVerificationService');
const { ObjectId } = mongoose.mongo;

function refuse(status, message) {
  throw Object.assign(new Error(message), { reviewStatus: status });
}

async function readiness(app, session, now) {
  if (!app.maskedGstin) return { blocker: 'Approve a GST certificate before advertising review.' };
  const { _id: applicationId, userId, attemptNumber } = app;
  const sources = DOCUMENT_TYPES.map(docType => ({
    docType, attemptNumber: app.evidenceAttempts?.[docType] ?? attemptNumber,
  }));
  const attempts = [...new Set([attemptNumber, ...sources.map(s => s.attemptNumber)])];
  if (attempts.some(n => !Number.isSafeInteger(n) || n <= 0 || n > attemptNumber))
    return { blocker: 'A linked seller review is required.' };
  const events = await Event.find({ applicationId, userId, eventKey: { $in: attempts.flatMap(n =>
    ['submitted', 'approved'].map(action => applicationId + ':' + n + ':' + action)) } })
    .select('attemptNumber action items reviewerId confirmed caseReference').session(session).maxTimeMS(2000).lean();
  const docs = await Documents.find({ applicationId, userId, status: 'accepted', $or: sources })
    .select('docType attemptNumber validUntil reviewedBy').limit(12).session(session).maxTimeMS(2000).lean();
  const proofs = [];
  const recheck = [];
  let expires = null;
  let reference;
  for (const n of attempts) {
    const find = action => events.find(e => e.attemptNumber === n && e.action === action);
    const submitted = find('submitted'), approved = find('approved');
    // Early submissions had a manual case reference and no confirmation field.
    // Only prior, exactly matched files can be independently rechecked here.
    const historical = n < attemptNumber && !submitted?.caseReference && !!approved?.caseReference &&
      approved.confirmed === undefined;
    if (!submitted || !approved?.reviewerId || approved.reviewerId.equals(userId) ||
        (!historical && (approved.confirmed !== true || Event.referenceFor(submitted) !== approved.caseReference)))
      return { blocker: 'Complete the linked seller review first.' };
    if (n === attemptNumber) reference = approved.caseReference;
    for (const source of sources.filter(s => s.attemptNumber === n)) {
      const type = source.docType;
      const matches = docs.filter(d => d.docType === type && d.attemptNumber === n);
      const doc = matches[0];
      const linked = item => item.docType === type && doc._id.equals(item.documentId);
      if (matches.length !== 1 || !doc.reviewedBy?.equals(approved.reviewerId) || !submitted.items.some(linked) ||
          !approved.items.some(i => linked(i) && i.decision === 'clear') ||
          (doc.validUntil != null && !(doc.validUntil > now)))
        return { blocker: 'Check the accepted documents and their expiry dates.' };
      if (doc.validUntil && (!expires || doc.validUntil < expires)) expires = doc.validUntil;
      if (historical) recheck.push(type);
      proofs.push({ docType: type, documentId: doc._id, approvalId: approved._id });
    }
  }
  return { proofs, expires, reference, recheck };
}

async function review(applicationId, reviewerId, input) {
  if (!['test', 'development'].includes(process.env.NODE_ENV) || !/^[a-f0-9]{24}$/.test(applicationId))
    refuse(404, 'Review unavailable.');
  const db = mongoose.connection.db;
  return db.client.withSession(session => session.withTransaction(async () => {
    const now = new Date();
    const one = (name, filter, projection) => db.collection(name).findOne(filter,
      { projection, session, maxTimeMS: 2000 });
    const app = await one('sellerapplications', { _id: new ObjectId(applicationId), status: 'approved' },
      { userId: 1, attemptNumber: 1, advertisingReviewId: 1, maskedGstin: 1, evidenceAttempts: 1 });
    if (!app || app.userId.equals(reviewerId)) refuse(403, 'Independent review required.');
    const active = { isActive: true, isVerified: true, isGuest: { $ne: true },
      $or: [{ suspendedUntil: null }, { suspendedUntil: { $lte: now } }] };
    const admin = { _id: reviewerId, role: 'admin', ...active };
    if (!await one('users', admin, { _id: 1 })) refuse(403, 'Active administrator required.');
    const previous = app.advertisingReviewId;
    const last = previous && await one('sellerapplicationreviewevents',
      { _id: previous, applicationId: app._id, userId: app.userId },
      { action: 1, attemptNumber: 1, 'snapshot.validUntil': 1, 'snapshot.requestHash': 1, reviewerId: 1 });
    const seller = await one('users', { _id: app.userId, ...active, isSeller: true }, { _id: 1 });
    const evidence = seller ? await readiness(app, session, now) : { blocker: 'Seller access is inactive.' };
    const version = canonicalHash([applicationId, app.attemptNumber, String(previous || ''), evidence]);
    const current = last?.attemptNumber === app.attemptNumber;
    const result = {
      version, attempt: app.attemptNumber, caseReference: evidence.reference,
      blocker: evidence.blocker, expires: evidence.expires, recheck: evidence.recheck,
      state: !last || !current ? 'pending' : last.action === 'advertising_revoked' ? 'revoked'
        : last.snapshot.validUntil > now ? 'approved' : 'expired',
      validUntil: current ? last?.snapshot.validUntil : undefined,
    };
    if (input === undefined) return result;
    const approve = input?.action === 'approve';
    const keys = ['action', 'version', 'confirmed', ...(approve ? ['kyc', 'gst', 'trust', 'validUntil', 'rechecked'] : [])];
    if (!input || (!approve && input.action !== 'revoke') || input.confirmed !== true ||
        typeof input.version !== 'string' || Object.keys(input).some(k => !keys.includes(k)))
      refuse(400, 'Confirm a valid advertising decision.');
    const requestHash = canonicalHash(input);
    if (current && last?.reviewerId?.equals(reviewerId) && last.snapshot.requestHash === requestHash)
      return { state: result.state, replay: true };
    if (version !== input.version) refuse(409, 'The review changed. Refresh before deciding.');
    let validUntil;
    if (approve) {
      if (evidence.blocker) refuse(409, evidence.blocker);
      if (evidence.recheck.length && input.rechecked !== true)
        refuse(400, 'Independently recheck the older documents first.');
      if (input.kyc !== true || input.gst !== true || input.trust !== true)
        refuse(400, 'Confirm all three independent checks.');
      validUntil = new Date(input.validUntil);
      if (typeof input.validUntil !== 'string' || !(validUntil > now) ||
          validUntil.toISOString() !== input.validUntil || (evidence.expires && validUntil > evidence.expires))
        refuse(400, 'Choose a future review date within the evidence validity period.');
    }
    // Fence role changes and competing decisions. Keep the seller revision and
    // updatedAt unchanged so an advertising decision cannot invalidate a pending KYC request.
    const lock = await db.collection('users').updateOne(admin, { $inc: { moderationWriteFence: 1 } }, { session });
    if (!lock.matchedCount) refuse(403, 'Administrator access changed.');
    const id = new ObjectId();
    const update = await db.collection('sellerapplications').updateOne(
      { _id: app._id, status: 'approved', attemptNumber: app.attemptNumber, advertisingReviewId: previous ?? null },
      { $set: { advertisingReviewId: id } }, { session });
    if (!update.modifiedCount) refuse(409, 'Refresh the current application.');
    const state = approve ? 'approved' : 'revoked';
    await Event.create([{
      _id: id, applicationId: app._id, userId: app.userId, reviewerId, attemptNumber: app.attemptNumber,
      eventKey: 'advertising:' + version, action: 'advertising_' + state, confirmed: true,
      caseReference: evidence.reference, items: approve ? evidence.proofs : [],
      snapshot: { requestHash, previous, validUntil, kyc: approve, gst: approve, trust: approve,
        independentlyRechecked: approve ? evidence.recheck : [] },
    }], { session });
    return { state };
  }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, maxCommitTimeMS: 2500 }));
}

const route = write => async (req, res) => {
  try {
    const result = await review(req.params.id, req.user._id, write ? req.body || {} : undefined);
    res.json({ result, simulation: true, billingEnabled: false, servingEnabled: false });
  } catch (err) {
    if (!err.reviewStatus) console.warn('[seller-ad-review] unavailable', Number(err.code) || 0);
    res.status(err.reviewStatus || 503).json({ message: err.reviewStatus ? err.message : 'Review unavailable. Refresh and retry.' });
  }
};
module.exports = { inspect: route(false), decide: route(true), readiness };
