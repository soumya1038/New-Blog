const mongoose = require('mongoose');
const SellerApplication = require('../models/SellerApplication');
const SellerVerificationDocument = require('../models/SellerVerificationDocument');
const SellerApplicationReviewEvent = require('../models/SellerApplicationReviewEvent');
const SellerChangeRequest = require('../models/SellerChangeRequest');
const User = require('../models/User');
const StoreSettings = require('../models/StoreSettings');

const DOCUMENT_TYPES = Object.freeze(['pan', 'id_proof', 'gst_certificate', 'bank_proof', 'selfie']);
const REVIEW_DECISIONS = new Set(['clear', 'needs_info', 'reject']);
const REVIEWABLE_STATUSES = new Set(['pending', 'submitted']);

const scopedChanges = Object.freeze({
  phone: { docs: [], fields: ['phone', 'verification.phone'] },
  pan: { docs: ['pan'], fields: ['panNumber', 'maskedPan', 'verification.pan'] },
  gst: { docs: ['gst_certificate'], fields: ['gstin', 'maskedGstin', 'state'] },
  pan_gst: { docs: ['pan', 'gst_certificate'], fields: ['panNumber', 'maskedPan', 'verification.pan', 'gstin', 'maskedGstin', 'state'] },
  pan_proof: { docs: ['pan'], fields: [] },
  gst_proof: { docs: ['gst_certificate'], fields: [] },
  identity: { docs: ['id_proof'], fields: [] },
  payout: { docs: ['bank_proof'], fields: ['payoutMethod', 'verification.upi', 'verification.bank'] },
  proof: { docs: ['bank_proof'], fields: [] },
  selfie: { docs: ['selfie'], fields: ['faceMatchResult'] },
});

const requiredDocumentTypes = (application) => {
  if (application?.changeScope) return scopedChanges[application.changeScope].docs;
  const required = ['pan', 'id_proof', 'bank_proof', 'selfie'];
  if (application?.tier === 'big' || application?.maskedGstin) required.push('gst_certificate');
  return required;
};

const safePayout = application => application.payoutMethod?.type === 'bank'
  ? application.payoutMethod.bankAccountMasked || '' : application.payoutMethod?.upiId ? '••••@••••' : '';

const latestDocuments = (documents = []) => {
  const latest = new Map();
  for (const document of documents) {
    const current = latest.get(document.docType);
    if (!current || new Date(document.createdAt) >= new Date(current.createdAt)) latest.set(document.docType, document);
  }
  return latest;
};

function sourceAttempt(app, type, fallback) {
  const map = app.evidenceAttempts;
  return map?.get?.(type) ?? map?.[type] ?? fallback;
}

async function approvedDocuments(app) {
  if (!app.evidenceAttempts || app.status !== 'approved') return getDocuments(app._id, app.attemptNumber);
  const sources = DOCUMENT_TYPES.map(docType => ({ docType, attemptNumber: sourceAttempt(app, docType, app.attemptNumber) }));
  return SellerVerificationDocument.find({ applicationId: app._id, userId: app.userId, $or: sources, status: 'accepted' })
    .select('userId docType attemptNumber status createdAt reviewedAt validUntil captureMethod').lean().maxTimeMS(3000);
}

const documentSummary = (documents, application, attemptNumber = application?.attemptNumber) => {
  const latest = latestDocuments(documents.filter(row => row.attemptNumber ===
    (application.status === 'approved' ? sourceAttempt(application, row.docType, attemptNumber) : attemptNumber)));
  return DOCUMENT_TYPES.map(docType => {
    const row = latest.get(docType);
    return {
      docType,
      required: requiredDocumentTypes(application).includes(docType),
      present: Boolean(row),
      status: row?.validUntil && row.validUntil <= new Date() ? 'expired' : row?.status || 'missing',
      uploadedAt: row?.createdAt || null,
      captureMethod: row?.captureMethod || null,
      reviewedAt: row?.reviewedAt || null,
      validUntil: row?.validUntil || null,
    };
  });
};

const safeApplicationSnapshot = (application) => ({
  status: application.status,
  ...(application.changeScope && { changeScope: application.changeScope, changeReason: application.changeReason }),
  attemptNumber: application.attemptNumber,
  tier: application.tier,
  structureType: application.structureType,
  legalName: application.legalName,
  businessName: application.businessName,
  businessType: application.businessType,
  categories: application.categories,
  phone: application.phone ? '••••' + application.phone.slice(-3) : '',
  city: application.city,
  state: application.state,
  country: application.country,
  maskedPan: application.maskedPan,
  maskedGstin: application.maskedGstin,
  payoutType: application.payoutMethod?.type || '',
  maskedPayout: safePayout(application),
  verification: application.verification,
  faceMatchResult: application.faceMatchResult,
});

const fail = (status, reason) => {
  const error = new Error(reason);
  error.status = status;
  throw error;
};

const normalizeItems = (items) => {
  if (!Array.isArray(items) || items.length > DOCUMENT_TYPES.length) return [];
  const seen = new Set();
  return items.map((item) => {
    const docType = String(item?.docType || '').trim();
    const decision = String(item?.decision || '').trim();
    if (item?.note != null && (typeof item.note !== 'string' || item.note.length > 1000)) return null;
    const note = (item?.note || '').trim();
    if (!DOCUMENT_TYPES.includes(docType) || !REVIEW_DECISIONS.has(decision) || seen.has(docType)) return null;
    seen.add(docType);
    const documentId = item?.documentId;
    if (documentId !== undefined && (typeof documentId !== 'string' || !/^[0-9a-f]{24}$/.test(documentId))) return null;
    return { docType, decision, note, ...(documentId && { documentId }) };
  }).filter(Boolean);
};

const validateRequiredDocuments = (application, documents, attemptNumber = application.attemptNumber) => {
  const latest = latestDocuments(documents.filter(row => row.attemptNumber === attemptNumber));
  const missing = requiredDocumentTypes(application).filter(type => {
    const row = latest.get(type);
    return !row || row.status !== 'uploaded' ||
      (application.userId && !application.userId.equals(row.userId)) ||
      (row.validUntil != null && (!(row.validUntil instanceof Date) || !(row.validUntil > new Date()))) ||
      (type === 'selfie' && application.userId && row.captureMethod !== 'camera');
  });
  return missing;
};

const getDocuments = async (applicationId, attemptNumber, session) => {
  const query = SellerVerificationDocument.find({ applicationId, attemptNumber })
    .select('applicationId userId attemptNumber docType status captureMethod createdAt reviewedAt validUntil')
    .sort({ createdAt: 1, _id: 1 }).maxTimeMS(3000);
  if (session) query.session(session);
  return query.lean();
};

// Serialize replacement and submission on the application version. The media
// upload completes outside MongoDB. A stale upload cannot change a frozen review.
async function recordUpload(application, metadata) {
  return mongoose.connection.transaction(async session => {
    const guarded = await application.constructor.updateOne({
      _id: application._id, userId: application.userId, status: { $in: ['draft', 'needs_info'] },
      attemptNumber: application.attemptNumber, __v: application.__v,
    }, { $inc: { __v: 1 } }, { session });
    if (!guarded.matchedCount) fail(409, 'Application changed. Reload before uploading.');
    const key = { applicationId: application._id, userId: application.userId,
      attemptNumber: application.attemptNumber + Number(application.status === 'needs_info'), docType: metadata.docType };
    const prior = await SellerVerificationDocument.findOneAndUpdate({ ...key, status: 'uploaded' },
      { $set: { status: 'superseded' } }, { session, sort: { createdAt: -1, _id: -1 } });
    const [document] = await SellerVerificationDocument.create([{
      ...metadata, ...key, replacesDocId: prior?._id || null,
    }], { session });
    return document;
  });
}

async function approvedBase(proposal, session) {
  const active = await SellerApplication.findOne({
    _id: proposal._id, userId: proposal.userId, status: 'approved',
  }).select('+payoutMethod.bankAccount +panNumber +gstin +razorpayVerification.accountId +razorpayVerification.referenceId').session(session);
  if (!active || active.updatedAt?.getTime() !== proposal.baseUpdatedAt?.getTime() ||
      (active.__v ?? 0) !== proposal.baseRevision ||
      (!active.$isDefault('attemptNumber') && active.attemptNumber >= proposal.attemptNumber)) {
    fail(409, 'Approved details changed. Withdraw this request and start again.');
  }
  if (active.razorpayVerification?.accountId || active.razorpayVerification?.referenceId ||
      active.razorpayVerification?.status === 'verified') {
    fail(409, 'Linked payout accounts need a separate provider review. Contact support.');
  }
  return active;
}

async function submitApplication(applicationId, userId, expectedAttempt, change = false, revision) {
  const Model = change ? SellerChangeRequest : SellerApplication;
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      const application = await Model.findOne({ _id: applicationId, userId }).session(session);
      if (!application) fail(404, 'Seller application not found.');
      if (application.changeScope) fail(409, 'Use the selected change workflow to resubmit.');
      const targetAttempt = application.attemptNumber + Number(application.status === 'needs_info');
      if (expectedAttempt !== targetAttempt || application.$isDefault('attemptNumber')) fail(409, 'Application attempt changed.');
      if (application.status === 'submitted') {
        const existingSubmission = await SellerApplicationReviewEvent.findOne({
          eventKey: `${application._id}:${application.attemptNumber}:submitted`,
        }).session(session).lean();
        if (existingSubmission) {
          result = application;
          return;
        }
      }
      if (!['draft', 'needs_info'].includes(application.status)) {
        fail(409, `Application cannot be submitted from ${application.status}.`);
      }

      if (revision !== application.__v) fail(409, 'Application changed. Refresh before submitting.');
      if (change) await approvedBase(application, session);
      const documents = await getDocuments(application._id, targetAttempt, session);
      const missing = validateRequiredDocuments(application, documents, targetAttempt);
      if (missing.length) fail(409, `Upload the required verification evidence: ${missing.join(', ')}.`);
      if (!application.agreedToTerms) fail(400, 'You must agree to the Seller Terms & Conditions.');
      if (application.tier === 'big' && !/^[0-9A-Z]{4}\*{8}[0-9A-Z]{3}$/.test(application.maskedGstin)) fail(400, 'GSTIN is required for the Big tier.');

      if (application.status === 'needs_info') {
        application.attemptHistory = [...(application.attemptHistory || []), {
          attemptNumber: application.attemptNumber,
          submittedAt: application.lastSubmittedAt,
          status: application.status,
          reviewedAt: application.reviewedAt,
          reviewNote: application.reviewNote,
          legalName: application.legalName,
          businessName: application.businessName,
          businessType: application.businessType,
          categories: application.categories,
          phone: application.phone,
          city: application.city,
          state: application.state,
          country: application.country,
          maskedPan: application.maskedPan,
          payoutType: application.payoutMethod?.type || '',
          maskedPayout: safePayout(application),
          verification: application.verification,
          reviewItems: application.reviewItems || [],
          faceMatchResult: application.faceMatchResult || null,
        }].slice(-10);
        application.attemptNumber = targetAttempt;
      }
      application.status = 'submitted';
      application.lastSubmittedAt = new Date();
      application.reviewedBy = null;
      application.reviewNote = '';
      application.reviewItems = [];
      application.reviewedAt = null;
      application.faceMatchResult = { reviewerDecision: null, reviewedBy: null, reviewedAt: null, note: '' };
      await application.save({ session });
      if (!change) await User.updateOne({ _id: application.userId }, { $set: { sellerAppliedAt: application.lastSubmittedAt } }, { session });
      await SellerApplicationReviewEvent.create([{
        eventKey: `${application._id}:${application.attemptNumber}:submitted`,
        applicationId: application._id,
        userId: application.userId,
        attemptNumber: application.attemptNumber,
        action: 'submitted', change,
        items: documents.filter(d => d.status === 'uploaded').map(d => ({ docType: d.docType, documentId: d._id })),
        snapshot: safeApplicationSnapshot(application),
      }], { session });
      result = application;
    });
    return result;
  } finally {
    await session.endSession();
  }
}

async function reviewApplication({ applicationId, reviewerId, attemptNumber, action, reason = '', items = [], change = false, confirmed = false }) {
  const Model = change ? SellerChangeRequest : SellerApplication;
  if (action === 'approved' && confirmed !== true) fail(400, 'Confirm independent verification before approval.');
  if (!['needs_info', 'approved', 'rejected'].includes(action)) fail(400, 'Invalid seller application review action.');
  const normalizedItems = normalizeItems(items);
  if (!Array.isArray(items) || items.length !== normalizedItems.length) fail(400, 'Invalid or repeated evidence decision.');
  if (typeof reason !== 'string' || reason.length > 1000) fail(400, 'Invalid review note.');
  const normalizedReason = reason.trim();
  if (action === 'rejected' && !normalizedReason) fail(400, 'A rejection reason is required.');
  if (action === 'rejected' && normalizedItems.length) fail(400, 'Give one rejection reason for this request.');
  if (action === 'needs_info' && normalizedItems.some(item => item.decision !== 'needs_info' || !item.note)) {
    fail(400, 'Needs-info review requires a targeted reason for each affected item.');
  }

  const session = await mongoose.startSession();
  try {
    let result;
    let alreadyApplied = false;
    await session.withTransaction(async () => {
      const query = Model.findById(applicationId).session(session);
      if (change) query.select('+panNumber +gstin +payoutMethod.bankAccount');
      const application = await query;
      if (!application) fail(404, 'Application not found.');
      if (application.userId.equals(reviewerId)) fail(403, 'Self-review is not allowed.');
      if (application.$isDefault('attemptNumber') || attemptNumber !== application.attemptNumber) {
        fail(409, 'Application attempt changed. Reload the review.');
      }
      const eventKey = `${application._id}:${application.attemptNumber}:${action}`;
      const submitted = await SellerApplicationReviewEvent.findOne({
        eventKey: `${application._id}:${attemptNumber}:submitted`, userId: application.userId, action: 'submitted',
      }).session(session).lean();
      if (!submitted || Boolean(submitted.change) !== change || submitted.snapshot?.changeScope !== application.changeScope) {
        fail(409, 'No matching submission. Refresh the review queue.');
      }
      const reference = SellerApplicationReviewEvent.referenceFor(submitted);
      const existingEvent = await SellerApplicationReviewEvent.findOne({ eventKey }).session(session).lean();
      if (existingEvent) {
        if (Boolean(existingEvent.change) !== change || existingEvent.caseReference !== reference ||
            !existingEvent.reviewerId?.equals(reviewerId) || existingEvent.reason !== normalizedReason ||
            JSON.stringify(existingEvent.items) !== JSON.stringify(normalizedItems)) {
          fail(409, 'A different review was already recorded.');
        }
        result = application;
        alreadyApplied = true;
        return;
      }
      if (!REVIEWABLE_STATUSES.has(application.status)) fail(409, `Application already ${application.status}.`);

      const phoneOnly = application.changeScope === 'phone';
      if (action === 'needs_info' && (phoneOnly ? !normalizedReason || normalizedItems.length : !normalizedItems.length)) {
        fail(400, 'Specify exactly what the seller needs to correct.');
      }
      if (action === 'needs_info' &&
          normalizedItems.some(item => !requiredDocumentTypes(application).includes(item.docType))) {
        fail(400, 'Only request evidence for the selected change.');
      }
      const documents = await getDocuments(application._id, application.attemptNumber, session);
      const missing = validateRequiredDocuments(application, documents);
      if (action === 'approved' && missing.length) fail(409, `Cannot approve without current evidence: ${missing.join(', ')}.`);
      if (action === 'approved') {
        const current = documents.filter(d => d.status === 'uploaded');
        if (submitted.items.length !== current.length ||
            current.some(d => !submitted.items.some(i => i.docType === d.docType && d._id.equals(i.documentId)))) {
          fail(409, 'Evidence does not match the submission.');
        }
        const required = new Set(requiredDocumentTypes(application));
        if (normalizedItems.length !== required.size) fail(400, 'Review the required evidence only.');
        const decisions = new Map(normalizedItems.map(item => [item.docType, item]));
        if ([...required].some(type => decisions.get(type)?.decision !== 'clear')) {
          fail(400, 'Approval requires a clear decision for every required evidence item.');
        }
        for (const type of required) {
          const evidence = current.find(doc => doc.docType === type);
          if (!evidence || decisions.get(type)?.documentId !== String(evidence._id)) {
            fail(409, 'Load the submitted documents and review this attempt again.');
          }
        }
        if (required.size) {
          const viewed = await SellerApplicationReviewEvent.find({
            applicationId, userId: application.userId, reviewerId, change, attemptNumber, caseReference: reference,
            action: 'document_view', createdAt: { $gt: new Date(Date.now() - 300000) },
          }).select('items').session(session).lean();
          const ids = new Set(viewed.flatMap(event => event.items.map(item => String(item.documentId))));
          if (normalizedItems.some(item => !ids.has(item.documentId))) fail(409, 'Load and review the current documents again.');
        }
        const selfie = decisions.get('selfie');
        if (required.has('selfie') && selfie?.decision !== 'clear') fail(400, 'Approval requires a matching selfie decision.');
      }

      const now = new Date();
      application.status = action;
      application.reviewedBy = reviewerId;
      application.reviewedAt = now;
      application.reviewNote = normalizedReason;
      application.reviewItems = normalizedItems.map(({ docType, decision, note }) => ({ docType, decision, note }));
      const selfie = normalizedItems.find(item => item.docType === 'selfie');
      if (selfie) {
        application.faceMatchResult = {
          reviewerDecision: selfie.decision === 'clear' ? 'match' : selfie.decision === 'reject' ? 'no_match' : 'unclear',
          reviewedBy: reviewerId,
          reviewedAt: now,
          note: selfie.note,
        };
      }
      await application.save({ session });

      for (const item of normalizedItems) {
        const status = item.decision === 'clear' ? 'accepted' : item.decision === 'reject' ? 'rejected' : 'needs_info';
        await SellerVerificationDocument.updateMany(
          { applicationId: application._id, userId: application.userId, attemptNumber: application.attemptNumber,
            docType: item.docType, status: 'uploaded' },
          { $set: { status, reviewedBy: reviewerId, reviewedAt: now, reviewNote: item.note } },
          { session }
        );
      }

      if (action === 'approved') {
        const applicant = await User.findById(application.userId)
          .select('isVerified isSeller isGuest role guestExpiresAt isActive suspendedUntil')
          .session(session);
        if (!applicant || applicant.guestExpiresAt || !applicant.isVerified || Boolean(applicant.isSeller) !== change || applicant.isGuest || applicant.role === 'guest' ||
            applicant.isActive === false || (applicant.suspendedUntil && applicant.suspendedUntil > now)) {
          fail(409, 'Applicant is no longer eligible for seller approval.');
        }
        if (change) {
          const active = await approvedBase(application, session);
          // Serialize against suspension or revocation on another API instance.
          const locked = await User.updateOne({ _id: applicant._id, isSeller: true, isVerified: true },
            { $inc: { __v: 1 } }, { session });
          if (!locked.matchedCount) fail(409, 'Seller access changed.');
          const scope = application.changeScope;
          if (scope) {
            // Save references to the original accepted attempts. Never duplicate or re-label old files.
            const prior = active.$isDefault('attemptNumber') ? null : active.attemptNumber;
            const references = {};
            for (const type of DOCUMENT_TYPES) {
              const attempt = sourceAttempt(active, type, prior);
              if (attempt) references[type] = attempt;
            }
            for (const type of requiredDocumentTypes(application)) references[type] = application.attemptNumber;
            active.evidenceAttempts = references;
            for (const field of scopedChanges[scope].fields) {
              active.set(field, field === 'payoutMethod' ? application.toObject().payoutMethod : application.get(field));
            }
            for (const field of ['attemptNumber', 'reviewedBy', 'reviewedAt', 'reviewNote', 'lastSubmittedAt', 'reviewItems']) {
              active.set(field, application.get(field));
            }
          } else {
            active.evidenceAttempts = undefined;
            const fields = ['legalName', 'businessName', 'businessType', 'categories', 'bio', 'phone',
            'city', 'state', 'country', 'tier', 'tierDeclaredAt', 'structureType', 'agreedToTerms', 'agreedAt',
            'lastSubmittedAt', 'panNumber', 'maskedPan', 'gstin', 'maskedGstin', 'verificationProvider',
            'payoutMethod', 'verification', 'attemptNumber', 'reviewedBy', 'reviewedAt', 'reviewNote',
            'reviewItems', 'faceMatchResult'];
            const proposal = application.toObject();
            for (const field of fields) active.set(field, proposal[field]);
          }
          await active.save({ session });
        } else {
          applicant.isSeller = true;
          applicant.sellerApprovedAt = now;
          await applicant.save({ session });
          await StoreSettings.findOneAndUpdate(
            { sellerId: applicant._id },
            { $setOnInsert: { sellerId: applicant._id, storeName: application.businessName || application.legalName } },
            { upsert: true, returnDocument: 'after', session }
          );
        }
      }

      await SellerApplicationReviewEvent.create([{
        eventKey, change, caseReference: reference, confirmed: action === 'approved',
        applicationId: application._id,
        userId: application.userId,
        attemptNumber: application.attemptNumber,
        action,
        reviewerId,
        reason: normalizedReason,
        items: normalizedItems,
        snapshot: safeApplicationSnapshot(application),
      }], { session });
      result = application;
    });
    return { application: result, alreadyApplied };
  } finally {
    await session.endSession();
  }
}

module.exports = {
  scopedChanges, approvedDocuments,
  DOCUMENT_TYPES,
  requiredDocumentTypes,
  documentSummary,
  validateRequiredDocuments,
  normalizeItems,
  getDocuments,
  recordUpload,
  submitApplication,
  reviewApplication,
  safeApplicationSnapshot,
};
