const crypto = require('node:crypto');
const Application = require('../models/SellerApplication');
const Change = require('../models/SellerChangeRequest');
const Event = require('../models/SellerApplicationReviewEvent');
const Document = require('../models/SellerVerificationDocument');
const cloudinary = require('../utils/cloudinary');
const { decrypt } = require('../utils/encryption');
const { requiredDocumentTypes } = require('../services/sellerApplicationVerificationService');

const active = status => ['submitted', 'pending'].includes(status);
const validId = id => typeof id === 'string' && /^[0-9a-f]{24}$/i.test(id);
const privateFields = {
  pan: { path: 'panNumber', scopes: ['pan', 'pan_gst', 'pan_proof'] },
  gst: { path: 'gstin', scopes: ['gst', 'pan_gst', 'gst_proof'] },
  payout: { path: 'payoutMethod.bankAccount', scopes: ['payout', 'proof'] },
};
function fail(status, message) {
  throw Object.assign(new Error(message), { reviewStatus: status });
}

function readReview(handler) {
  return async (req, res) => {
    res.set({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' });
    try {
      if (!validId(req.params.id)) fail(400, 'Invalid application.');
      const change = req.query.change === '1';
      const Model = change ? Change : Application;
      const field = req.params.field;
      if (field && !Object.hasOwn(privateFields, field)) fail(400, 'Unknown identifier.');
      const query = Model.findById(req.params.id);
      if (field) query.select('+' + privateFields[field].path);
      const app = await query.maxTimeMS(3000);
      if (!app || app.$isDefault('attemptNumber') || req.query.attempt !== String(app.attemptNumber)) {
        fail(409, 'This attempt changed. Refresh the queue.');
      }
      if (app.userId.equals(req.user._id)) fail(403, 'Self-review is unavailable.');
      const key = { applicationId: app._id, userId: app.userId, attemptNumber: app.attemptNumber };
      const submission = await Event.findOne({ ...key, action: 'submitted' })
        .select('items caseReference change snapshot.changeScope').maxTimeMS(3000).lean();
      const matched = submission && Boolean(submission.change) === change && submission.snapshot?.changeScope === app.changeScope;
      const open = active(app.status) && matched;
      if (!open && handler !== inspect) fail(409, 'Private records require a current submission.');
      const reference = Event.referenceFor(submission);
      const audit = async (action, item) => {
        if (!await Model.exists({ _id: app._id, userId: app.userId, status: app.status,
          attemptNumber: app.attemptNumber, __v: app.__v }).maxTimeMS(3000)) fail(409, 'Refresh the current review.');
        await Event.create({
          ...key, reviewerId: req.user._id, eventKey: crypto.randomUUID(), action, change,
          caseReference: reference, items: [item], snapshot: { status: app.status, changeScope: app.changeScope },
        });
      };
      await handler({ app, key, change, submission, open, reference, audit, req, res });
    } catch (error) {
      if (!error.reviewStatus) console.warn('[seller-review] Private review unavailable');
      res.status(error.reviewStatus || 503).json({ message: error.reviewStatus ? error.message : 'Private review unavailable. Try again.' });
    }
  };
}

const masked = record => ({
  phone: record.phone ? '••••' + record.phone.slice(-4) : '',
  pan: record.maskedPan, gst: record.maskedGstin, state: record.state,
  payout: record.payoutMethod?.type === 'bank' ? record.payoutMethod.bankAccountMasked :
    record.payoutMethod?.upiId?.includes('@') ? '••••@' + record.payoutMethod.upiId.split('@')[1] : '',
});

async function inspect({ app, key, change, submission, open, reference, res }) {
  const events = await Event.find({ applicationId: key.applicationId, userId: key.userId,
    attemptNumber: { $lte: key.attemptNumber }, action: { $in: ['submitted', 'approved', 'rejected', 'needs_info', 'withdrawn'] } })
    .select('createdAt attemptNumber action caseReference snapshot.changeScope confirmed reviewerId change items.docType')
    .populate('reviewerId', 'username').sort({ attemptNumber: -1, createdAt: -1, _id: -1 }).limit(20).maxTimeMS(3000).lean();
  const history = events.map(event => ({
    action: event.action, scope: event.snapshot?.changeScope, change: event.change,
    attempt: event.attemptNumber, at: event.createdAt, reviewer: event.reviewerId?.username,
    confirmed: event.confirmed === true,
    documents: event.items?.map(item => item.docType).filter(Boolean) || [],
    reference: event.action === 'submitted' ? Event.referenceFor(event) : event.caseReference,
  }));
  const previous = change && open ? await Application.findOne({ _id: app._id, userId: app.userId, status: 'approved' })
    .select('phone maskedPan maskedGstin state payoutMethod.type payoutMethod.upiId payoutMethod.bankAccountMasked').maxTimeMS(3000).lean() : null;
  const types = requiredDocumentTypes(app);
  const documents = open ? submission.items.filter(item => types.includes(item.docType))
    .map(item => ({ _id: item.documentId, docType: item.docType })) : [];
  const visible = masked(app);
  const revealable = open ? Object.keys(privateFields).filter(field => visible[field] &&
    (!app.changeScope || privateFields[field].scopes.includes(app.changeScope))) : [];
  res.json({ attemptNumber: app.attemptNumber, reference, history, open: Boolean(open), documents, revealable,
    previous: previous ? masked(previous) : null });
}

async function reveal({ app, audit, req, res }) {
  const field = req.params.field;
  const config = privateFields[field];
  if (app.changeScope && !config.scopes.includes(app.changeScope)) fail(403, 'This field is outside the requested change.');
  let source = app;
  if (['pan_proof', 'gst_proof', 'proof'].includes(app.changeScope)) {
    source = await Application.findOne({
      _id: app._id, userId: app.userId, status: 'approved', __v: app.baseRevision, updatedAt: app.baseUpdatedAt,
    }).select('+' + config.path).maxTimeMS(3000);
    if (!source) fail(409, 'Approved details have changed. Refresh the request.');
  }
  const value = field === 'payout' && source.payoutMethod.type === 'upi' ? source.payoutMethod.upiId : decrypt(source.get(config.path));
  if (!value) fail(404, 'No value supplied.');
  await audit('identifier_view', { field });
  res.json({ field, value, attemptNumber: app.attemptNumber });
}

// Keep signed provider URLs out of browser history, responses and logs.
async function readBytes(doc) {
  const pdf = doc.mimeType === 'application/pdf';
  if (!['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(doc.mimeType) ||
      doc.byteSize > 10 * 1024 * 1024) fail(422, 'Unsupported document.');
  const url = new URL(cloudinary.utils.private_download_url(doc.storageKey, pdf ? 'pdf' : doc.mimeType.split('/')[1], {
    type: 'authenticated', resource_type: pdf ? 'raw' : 'image', attachment: true,
    expires_at: Math.floor(Date.now() / 1000) + 60,
  }));
  if (url.protocol !== 'https:' || url.hostname !== 'api.cloudinary.com') fail(503, 'Document provider unavailable.');
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(12000) });
  if (!response.ok || !response.body) fail(502, 'Unable to open the document.');
  const bytes = Buffer.alloc(doc.byteSize);
  let offset = 0;
  for await (const chunk of response.body) {
    if (chunk.length > bytes.length - offset) fail(502, 'Document length changed.');
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  if (offset !== bytes.length || crypto.createHash('sha256').update(bytes).digest('hex') !== doc.sha256) {
    fail(502, 'Document integrity check failed.');
  }
  return bytes;
}

// Per-process cap on in-flight preview buffers, including slow clients.
let inFlight = 0;
async function preview({ app, key, submission, req, res, audit }) {
  const id = req.params.documentId;
  const item = submission.items.find(row => String(row.documentId) === id);
  if (!validId(id) || !item || !requiredDocumentTypes(app).includes(item.docType)) fail(404, 'Document not found.');
  const doc = await Document.findOne({ ...key, _id: id, docType: item.docType, status: 'uploaded' })
    .select('+storageKey').maxTimeMS(3000).lean();
  if (!doc || doc.validUntil && doc.validUntil <= new Date()) fail(409, 'This document is no longer available.');
  if (inFlight >= 10) fail(503, 'Preview queue busy. Try again shortly.');
  inFlight++;
  let released = false;
  const release = () => { if (!released) { inFlight--; released = true; } };
  res.once('finish', release);
  res.once('close', release);
  const bytes = await readBytes(doc);
  if (res.destroyed) return;
  if (doc.validUntil && doc.validUntil <= new Date()) fail(409, 'Document expired.');
  await audit('document_view', { docType: doc.docType, documentId: doc._id });
  res.set({ 'Content-Type': doc.mimeType, 'Content-Disposition': 'attachment', 'Content-Security-Policy': "default-src 'none'; sandbox" });
  res.end(bytes);
}

module.exports = { inspect: readReview(inspect), preview: readReview(preview), reveal: readReview(reveal) };
