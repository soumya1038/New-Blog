const User             = require('../models/User');
const SellerApplication= require('../models/SellerApplication');
const StoreSettings    = require('../models/StoreSettings');
const Product          = require('../models/Product');
const SellerEarning    = require('../models/SellerEarning');
const Order            = require('../models/Order');
const Notification     = require('../models/Notification');
const { panError, gstError, registrationState } = require('../utils/sellerTax.mjs');
const { planChange, commitChange } = require('../services/sellerChanges');
const { encrypt }      = require('../utils/encryption');
const { enqueueEmailJob } = require('../jobs/queueService');
const cloudinary       = require('../utils/cloudinary');
const { getImageSignatureValidationError } = require('../utils/imageSignatures');
const { normalizeHttpUrl } = require('../utils/safeUrls');
const { logError, sendSafeServerError } = require('../utils/safeErrorLog');
const mongoose         = require('mongoose');
const crypto            = require('crypto');
const SellerVerificationDocument = require('../models/SellerVerificationDocument');
const SellerApplicationReviewEvent = require('../models/SellerApplicationReviewEvent');
const SellerChangeRequest = require('../models/SellerChangeRequest');
const applicationModel = req => req.query.change === '1' ? SellerChangeRequest : SellerApplication;
const {
  documentSummary, approvedDocuments, scopedChanges,
  getDocuments,
  recordUpload,
  submitApplication,
  reviewApplication,
} = require('../services/sellerApplicationVerificationService');

const sendSellerServerError = (res, error) =>
  sendSafeServerError(res, '[sellerController] request failed:', error, 'Unable to process seller request');

const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const UPI_REGEX = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9._-]{1,64}$/;
const STORE_THEMES = new Set(['default', 'dark', 'warm', 'cool', 'minimal']);
const SOCIAL_LINK_KEYS = ['instagram', 'twitter', 'website', 'youtube'];
const MAX_FEATURED_PRODUCTS = Math.max(1, Number(process.env.MAX_STORE_FEATURED_PRODUCTS) || 12);
const MAX_SELLER_APP_PAGE_LIMIT = Math.max(1, Number(process.env.MAX_SELLER_APP_PAGE_LIMIT) || 100);
const STORE_QUERY_MAX_TIME_MS = Math.max(100, Number(process.env.STORE_QUERY_MAX_TIME_MS) || 5000);
const SELLER_QUERY_MAX_TIME_MS = Math.max(100, Number(process.env.SELLER_QUERY_MAX_TIME_MS) || 5000);
const SELLER_APPLICATION_USER_SELECT = 'username name profileImage email isVerified createdAt';
const STORE_BANNER_IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const STORE_USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,30}$/;
const { availableCard, cardStockFields } = require('../utils/purchaseVariant');
const PUBLIC_STORE_PRODUCT_SELECT = cardStockFields + ' ' + 'title slug thumbnail price compareAtPrice type averageRating reviewCount stats createdAt';
const SELLER_APPLICATION_STATUSES = new Set(['draft', 'pending', 'submitted', 'needs_info', 'approved', 'rejected', 'withdrawn']);

const normalizePhone = (value = '') => String(value).replace(/[\s()-]/g, '');
const normalizePan = (value = '') => String(value).trim().toUpperCase().replace(/\s+/g, '');
const normalizeIfsc = (value = '') => String(value).trim().toUpperCase().replace(/\s+/g, '');
const normalizeUpi = (value = '') => String(value).trim().toLowerCase();
const digitsOnly = (value = '') => String(value).replace(/\D/g, '');
const boundedPage = ({ page = 1, limit = 20 }, maxLimit) => {
  const pageNumber = Math.max(1, parseInt(page, 10) || 1);
  const limitNumber = Math.min(maxLimit, Math.max(1, parseInt(limit, 10) || 20));
  return { page: pageNumber, limit: limitNumber, skip: (pageNumber - 1) * limitNumber };
};

const isValidIndianPhone = (value = '') => /^(?:\+91|91)?[6-9]\d{9}$/.test(normalizePhone(value));
const isValidBankAccount = (value = '') => {
  const account = digitsOnly(value);
  return account.length >= 9 && account.length <= 18;
};

const maskPan = (value = '') => {
  const pan = normalizePan(value);
  if (!pan) return '';
  return `${pan.slice(0, 3)}****${pan.slice(-3)}`;
};

const maskGstin = (value = '') => {
  const gstin = String(value).trim().toUpperCase();
  if (!gstin) return '';
  return `${gstin.slice(0, 4)}********${gstin.slice(-3)}`;
};

const maskBankAccount = (value = '') => {
  const account = digitsOnly(value);
  if (!account) return '';
  return `${'*'.repeat(Math.max(account.length - 4, 0))}${account.slice(-4)}`;
};

const maskUpi = (value = '') => {
  const upi = normalizeUpi(value);
  const [name, handle] = upi.split('@');
  if (!name || !handle) return '';
  return (name.length > 2 ? name.slice(0, 2) : '') + '***@' + handle;
};

const check = (status, note = '', extra = {}) => ({
  status,
  note,
  checkedAt: new Date(),
  ...extra,
});

// Local checks never establish identity, phone possession or account ownership.
const buildVerificationSummary = ({ payoutMethod }) => ({
  phone: check('format_valid', 'Phone format passed. Ownership still requires verification.'),
  pan: check('format_valid', 'PAN format passed. Identity still requires verification.'),
  upi: payoutMethod?.type === 'upi'
    ? check('format_valid', 'UPI format passed. Account ownership still requires verification.')
    : check('not_started', 'UPI was not selected for payout.'),
  bank: payoutMethod?.type === 'bank'
    ? check('format_valid', 'Bank format passed. Account ownership still requires verification.')
    : check('not_started', 'Bank payout was not selected.'),
  digilocker: check('not_started', 'DigiLocker is not connected.'),
});

const validateSellerPayload = (payload = {}) => {
  const errors = [];
  const panNumber = normalizePan(payload.panNumber);
  const payoutMethod = payload.payoutMethod || {};
  const payoutType = payoutMethod.type || 'upi';

  if (!String(payload.legalName || '').trim()) errors.push({ field: 'legalName', message: 'Legal name is required.' });
  if (!['individual', 'company'].includes(payload.businessType)) errors.push({ field: 'businessType', message: 'Business type is required.' });
  if (!String(payload.bio || '').trim()) errors.push({ field: 'bio', message: 'Please write a short bio about your store.' });
  if (!Array.isArray(payload.categories) || payload.categories.length === 0) errors.push({ field: 'categories', message: 'Select at least one product category.' });
  if (!isValidIndianPhone(payload.phone)) errors.push({ field: 'phone', message: 'Enter a valid Indian phone number.' });
  if (!String(payload.city || '').trim()) errors.push({ field: 'city', message: 'City is required.' });
  if (!PAN_REGEX.test(panNumber)) errors.push({ field: 'panNumber', message: 'Enter a valid PAN number.' });

  if (!['upi', 'bank'].includes(payoutType)) {
    errors.push({ field: 'payoutType', message: 'Select a valid payout method.' });
  } else if (payoutType === 'upi') {
    if (!UPI_REGEX.test(normalizeUpi(payoutMethod.upiId))) errors.push({ field: 'upiId', message: 'Enter a valid UPI ID.' });
  } else {
    if (!String(payoutMethod.accountHolderName || '').trim()) errors.push({ field: 'accountHolderName', message: 'Account holder name is required.' });
    if (!isValidBankAccount(payoutMethod.bankAccount)) errors.push({ field: 'bankAccount', message: 'Enter a valid bank account number.' });
    if (!IFSC_REGEX.test(normalizeIfsc(payoutMethod.ifsc))) errors.push({ field: 'ifsc', message: 'Enter a valid IFSC code.' });
  }

  return errors;
};

const buildAttemptSnapshot = (application) => {
  const payoutType = application.payoutMethod?.type || '';
  const maskedPayout = payoutType === 'bank'
    ? application.payoutMethod?.bankAccountMasked || ''
    : maskUpi(application.payoutMethod?.upiId || '');

  return {
    attemptNumber: application.attemptNumber || 1,
    submittedAt: application.lastSubmittedAt || application.createdAt,
    status: application.status,
    reviewedAt: application.reviewedAt || null,
    reviewNote: application.reviewNote || '',
    legalName: application.legalName || '',
    businessName: application.businessName || '',
    businessType: application.businessType || '',
    categories: application.categories || [],
    phone: application.phone || '',
    city: application.city || '',
    state: application.state || '',
    country: application.country || '',
    maskedPan: application.maskedPan || '',
    payoutType,
    maskedPayout,
    verification: application.verification || {},
    reviewItems: application.reviewItems || [],
    faceMatchResult: application.faceMatchResult || null,
  };
};

const sanitizeApplication = (application) => {
  if (!application) return application;
  const obj = typeof application.toObject === 'function' ? application.toObject() : { ...application };
  delete obj.evidenceAttempts;
  delete obj.baseRevision;
  delete obj.baseUpdatedAt;
  delete obj.panNumber;
  delete obj.gstin;
  if (obj.payoutMethod) {
    if (obj.payoutMethod.upiId) obj.payoutMethod.upiId = maskUpi(obj.payoutMethod.upiId);
    delete obj.payoutMethod.bankAccount;
  }
  if (obj.razorpayVerification) {
    delete obj.razorpayVerification.accountId;
    delete obj.razorpayVerification.referenceId;
    delete obj.razorpayVerification.onboardingUrl;
  }
  if (obj.userId && typeof obj.userId === 'object' && (
    Object.prototype.hasOwnProperty.call(obj.userId, 'username') ||
    Object.prototype.hasOwnProperty.call(obj.userId, 'email') ||
    Object.prototype.hasOwnProperty.call(obj.userId, 'name')
  )) {
    obj.userId = {
      _id: obj.userId._id,
      username: obj.userId.username || '',
      name: obj.userId.name || '',
      profileImage: obj.userId.profileImage || '',
      email: obj.userId.email || '',
      isVerified: Boolean(obj.userId.isVerified),
      createdAt: obj.userId.createdAt,
    };
  }
  return obj;
};

const serializePublicStoreSettings = (settings) => {
  if (!settings) return null;
  const obj = typeof settings.toObject === 'function' ? settings.toObject() : { ...settings };
  const { storeName, storeTitle, storeImage, bannerImage, bio, publicLocation, brandStory, theme, socialLinks, featuredProducts } = obj;
  return {
    storeName, storeTitle, storeImage, bannerImage, bio, publicLocation, brandStory, theme, socialLinks, featuredProducts,
    stats: { averageRating: obj.stats?.averageRating, ratingCount: obj.stats?.ratingCount },
  };
};

const notifyApplicant = async (userId, type, message) => {
  try {
    await Notification.create({
      recipient: userId,
      sender: userId,
      type,
      message,
    });
  } catch (error) {
    logError('[sellerController] notifyApplicant:', error);
  }
};

// ─────────────────────────────────────────────────────────────────────────────
//  SELLER — Apply
// ─────────────────────────────────────────────────────────────────────────────

// POST /api/seller/apply
exports.applyAsSeller = async (req, res) => {
  try {
    const userId = req.user._id;

    if (!req.user.isVerified) {
      return res.status(403).json({
        success: false,
        message: 'You must be a Verified user (blue badge) before applying as a seller.',
      });
    }

    const change = req.query.change === '1';
    if (change && !req.user.isSeller) return res.status(403).json({ message: 'Seller access required.' });
    if (!change && req.user.isSeller) {
      return res.status(400).json({ success: false, message: 'You are already an approved seller.' });
    }

    const {
      legalName, businessName, businessType, categories, bio,
      phone, city, state, country, panNumber, gstin, tier, structureType, payoutMethod, verificationProvider, agreedToTerms,
    } = req.body;

    const textFields = { legalName, businessName, bio, phone, city, state, country, panNumber, gstin,
      upi: payoutMethod?.upiId, bank: payoutMethod?.bankAccount, ifsc: payoutMethod?.ifsc, holder: payoutMethod?.accountHolderName };
    if (Object.values(textFields).some(value => value !== undefined &&
        (typeof value !== 'string' || value.length > 500)) ||
        !Array.isArray(categories) || categories.length > 50 ||
        categories.some(category => typeof category !== 'string' || !category.trim() || category.length > 100)) {
      return res.status(400).json({ message: 'Invalid seller details or categories.' });
    }
    if (req.body.status !== 'draft' || !['small', 'big'].includes(tier) || typeof agreedToTerms !== 'boolean') {
      return res.status(400).json({ message: 'Save a draft with a seller tier before submitting evidence.' });
    }
    const selectedTier = tier;
    const panIssue = panError(normalizePan(panNumber));
    if (panIssue) return res.status(400).json({ message: panIssue, field: 'panNumber' });
    const normalizedGstin = String(gstin || '').trim().toUpperCase();
    if (tier === 'big' && !normalizedGstin) return res.status(400).json({ field: 'gstin', message: 'GSTIN is required for this tier.' });
    if (normalizedGstin) {
      if (!registrationState(state)) return res.status(400).json({ field: 'state', message: 'Select the state on your GST certificate.' });
      const problem = gstError(normalizedGstin, state, normalizePan(panNumber));
      if (problem) return res.status(400).json({ field: 'gstin', message: problem });
    }

    const normalizedPayoutMethod = {
      type: payoutMethod?.type || 'upi',
      upiId: normalizeUpi(payoutMethod?.upiId || ''),
      bankAccount: digitsOnly(payoutMethod?.bankAccount || ''),
      ifsc: normalizeIfsc(payoutMethod?.ifsc || ''),
      accountHolderName: String(payoutMethod?.accountHolderName || '').trim(),
    };
    const normalizedPan = normalizePan(panNumber);
    const normalizedPhone = normalizePhone(phone);
    const selectedVerificationProvider = 'manual';

    const validationErrors = validateSellerPayload({
      legalName,
      businessType,
      categories,
      bio,
      phone: normalizedPhone,
      city,
      panNumber: normalizedPan,
      payoutMethod: normalizedPayoutMethod,
    });

    if (validationErrors.length) {
      return res.status(400).json({ success: false, ...validationErrors[0], errors: validationErrors.map(item => item.message) });
    }

    const base = change ? await SellerApplication.findOne({ userId, status: 'approved' })
      .select('attemptNumber updatedAt __v maskedGstin').lean().maxTimeMS(SELLER_QUERY_MAX_TIME_MS) : null;
    if (change && !base?.updatedAt) return res.status(409).json({ message: 'No current approval. Contact support.' });
    if (base?.maskedGstin && !normalizedGstin) {
      return res.status(400).json({ field: 'gstin', message: 'Include your current GSTIN in a full review.' });
    }
    const existing = await applicationModel(req).findOne({ userId })
      .maxTimeMS(SELLER_QUERY_MAX_TIME_MS);
    if (existing) {
      if (existing.changeScope && existing.status === 'needs_info') {
        return res.status(409).json({ message: 'Complete the requested correction in Settings.' });
      }
      if (['pending', 'submitted'].includes(existing.status)) {
        return res.status(400).json({ success: false, message: 'You already have a pending application.' });
      }
      if (!change && existing.status === 'approved') {
        return res.status(400).json({ success: false, message: 'Your application was already approved.' });
      }
    }

    const now = new Date();
    const data = {
      userId,
      legalName: String(legalName || '').trim(),
      businessName: businessName || '',
      businessType,
      categories: categories || [],
      bio: bio || '',
      phone: normalizedPhone,
      city: city || '',
      state: state || '',
      country: country || '',
      status: 'draft',
      tier: selectedTier,
      tierDeclaredAt: existing?.tierDeclaredAt || now,
      reconciliationDueAt: existing?.reconciliationDueAt || new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000),
      structureType: structureType === 'registered' ? 'registered' : businessType === 'company' ? 'registered' : 'individual',
      agreedToTerms: Boolean(agreedToTerms),
      agreedAt: agreedToTerms ? now : null,
      lastSubmittedAt: null,
      panNumber: encrypt(normalizedPan),
      maskedPan: maskPan(normalizedPan),
      gstin: normalizedGstin ? encrypt(normalizedGstin) : '',
      maskedGstin: maskGstin(normalizedGstin),
      verificationProvider: selectedVerificationProvider,
      razorpayVerification: {
        status: verificationProvider === 'razorpay' ? 'pending_provider' : 'not_started',
        note: verificationProvider === 'razorpay'
          ? 'Client requested Razorpay verification, but no trusted backend verification record is connected yet. Manual admin verification is required.'
          : '',
        requestedAt: verificationProvider === 'razorpay' ? now : null,
        verifiedAt: null,
      },
      payoutMethod: {
        type: normalizedPayoutMethod.type,
        upiId: normalizedPayoutMethod.type === 'upi' ? normalizedPayoutMethod.upiId : '',
        bankAccount: normalizedPayoutMethod.type === 'bank' ? encrypt(normalizedPayoutMethod.bankAccount) : '',
        bankAccountMasked: normalizedPayoutMethod.type === 'bank' ? maskBankAccount(normalizedPayoutMethod.bankAccount) : '',
        ifsc: normalizedPayoutMethod.type === 'bank' ? normalizedPayoutMethod.ifsc : '',
        accountHolderName: normalizedPayoutMethod.type === 'bank' ? normalizedPayoutMethod.accountHolderName : '',
      },
      verification: buildVerificationSummary({
        payoutMethod: normalizedPayoutMethod,
        verificationProvider: selectedVerificationProvider,
      }),
    };

    let application;
    let message = 'Application draft saved.';

    if (change && (!existing || ['approved', 'rejected', 'withdrawn'].includes(existing.status))) {
      data.baseRevision = base.__v ?? 0;
      data.baseUpdatedAt = base.updatedAt;
      data._id = base._id;
    }
    if (existing && ['approved', 'rejected', 'withdrawn'].includes(existing.status)) {
      const priorAttempts = Array.isArray(existing.attemptHistory) ? existing.attemptHistory : [];
      existing.set({
        ...data,
        ...(change && { changeScope: undefined, changeReason: undefined }),
        attemptNumber: Math.max(existing.attemptNumber || 1, base?.attemptNumber || 0) + 1,
        reappliedAt: now,
        reviewedBy: null,
        reviewItems: [],
        faceMatchResult: { reviewerDecision: null },
        reviewNote: '',
        reviewedAt: null,
        attemptHistory: [...priorAttempts, buildAttemptSnapshot(existing)].slice(-10),
      });
      application = await existing.save();
      message = 'New application draft saved.';
    } else if (existing && existing.status === 'draft') {
      existing.set(data);
      application = await existing.save();
      message = 'Seller application draft saved.';
    } else if (existing && existing.status === 'needs_info') {
      existing.set({ ...data, status: 'needs_info', lastSubmittedAt: existing.lastSubmittedAt });
      application = await existing.save();
      message = 'Application details updated. Upload the requested evidence and resubmit when ready.';
    } else {
      application = await applicationModel(req).create({
        ...data,
        attemptNumber: (base?.attemptNumber || 0) + 1,
        attemptHistory: [],
      });
    }

    res.status(201).json({
      success: true,
      message,
      application: {
        _id: application._id,
        status: application.status,
        revision: application.__v,
        attemptNumber: application.attemptNumber,
      },
    });
  } catch (error) {
    if (error.name === 'VersionError' || error.code === 11000) return res.status(409).json({ message: 'Application changed. Refresh and retry.' });
    return sendSellerServerError(res, error);
  }
};

// GET /api/seller/application/status
exports.getMyApplication = async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const application = await applicationModel(req).findOne({ userId: req.user._id })
      .maxTimeMS(SELLER_QUERY_MAX_TIME_MS);
    if (!application) return res.json({ success: true, application: null });

    const attempt = application.$isDefault('attemptNumber') ? null : application.attemptNumber;
    const documents = attempt ? await approvedDocuments(application) : [];
    res.json({ success: true, application: {
      ...sanitizeApplication(application),
      revision: application.__v ?? 0,
      attemptNumber: attempt,
      documents: attempt ? documentSummary(documents, application) : [],
    } });
  } catch (error) {
    return sendSellerServerError(res, error);
  }
};

const allowedSellerVerificationMimes = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
const imageMimes = new Set(['image/jpeg', 'image/png', 'image/webp']);
const validSellerVerificationBuffer = async (file) => {
  const mime = String(file?.mimetype || '').toLowerCase();
  if (!allowedSellerVerificationMimes.has(mime) || !Buffer.isBuffer(file?.buffer) || !file.buffer.length) return false;
  if (mime === 'application/pdf') {
    // Envelope check only. Treat PDFs as untrusted downloads even when well formed.
    return /^%PDF-(1\.[0-7]|2\.0)[\r\n]/.test(file.buffer.subarray(0, 12).toString('latin1')) &&
      /startxref\s+\d+\s+%%EOF\s*$/.test(file.buffer.subarray(-1024).toString('latin1'));
  }
  if (getImageSignatureValidationError(file, imageMimes)) return false;
  try {
    const input = require('sharp')(file.buffer, { limitInputPixels: 25_000_000, failOn: 'warning' });
    const metadata = await input.metadata();
    if ('image/' + metadata.format !== mime || metadata.pages > 1) return false;
    // Decode to a small validation buffer. Upload and hash the original bytes.
    await input.resize(1, 1, { fit: 'fill' }).raw().toBuffer();
    return true;
  } catch {
    return false;
  }
};

async function uploadPrivateEvidence(file, docType, captureMethod) {
  const resourceType = file.mimetype === 'application/pdf' ? 'raw' : 'image';
  const storageType = resourceType === 'raw' ? 'authenticated_raw' : 'authenticated_image';
  const result = await new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream({
      public_id: 'lekhon/seller-verification/' + crypto.randomUUID() + (resourceType === 'raw' ? '.pdf' : ''),
      overwrite: false,
      timeout: 20000,
      resource_type: resourceType,
      type: 'authenticated',
    }, (error, value) => error ? reject(error) : resolve(value));
    stream.end(file.buffer);
  });
  return {
    docType,
    storageKey: result.public_id,
    storageType,
    // Do not persist filenames, which may contain legal names or identifiers.
    mimeType: file.mimetype,
    byteSize: file.size,
    sha256: crypto.createHash('sha256').update(file.buffer).digest('hex'),
    captureMethod,
    capturedAt: captureMethod === 'camera' ? new Date() : null,
  };
}

// One targeted request contains only the new value and its evidence.
exports.submitSellerChange = async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const uploaded = [];
  let committed = false;
  try {
    if (!req.is('multipart/form-data') || !req.body) return res.status(400).json({ message: 'Select a change and try again.' });
    const plan = await planChange(req.user, req.body);
    const required = scopedChanges[plan.scope].docs;
    const files = req.files || {};
    const extra = Object.keys(files).find(key => !required.includes(key));
    if (extra) return res.status(400).json({ field: 'changeScope', message: 'Only attach files needed for this change.' });
    for (const type of required) {
      const file = files[type]?.[0];
      if (!file || type === 'selfie' && file.mimetype === 'application/pdf' || !await validSellerVerificationBuffer(file)) {
        return res.status(400).json({ field: type, message: 'Choose a valid still image or a supported document up to 3 MB.' });
      }
    }
    for (const type of required) {
      uploaded.push(await uploadPrivateEvidence(files[type][0], type, type === 'selfie' ? 'camera' : 'upload'));
    }
    const application = await commitChange(plan, uploaded);
    committed = true;
    return res.status(201).json({ success: true, application: sanitizeApplication(application) });
  } catch (error) {
    if (!committed && !error.hasErrorLabel?.('UnknownTransactionCommitResult')) {
      for (const file of uploaded) {
        await cloudinary.uploader.destroy(file.storageKey, { type: 'authenticated',
          resource_type: file.storageType === 'authenticated_raw' ? 'raw' : 'image',
        }).catch(() => console.warn('[seller-review] Private upload cleanup failed'));
      }
    }
    if (error.sellerInput) return res.status(error.status).json({ field: error.field, message: error.message });
    if (error.code === 11000 || error.name === 'VersionError') {
      return res.status(409).json({ message: 'Your request changed. Reload its status before retrying.' });
    }
    return sendSellerServerError(res, error);
  }
};

// POST /api/seller/application/documents
exports.uploadSellerVerificationDocument = async (req, res) => {
  let uploadedPublicId = '';
  try {
    const docType = String(req.body.docType || '').trim();
    const captureMethod = req.body.captureMethod === 'camera' ? 'camera' : 'upload';
    if (!['pan', 'id_proof', 'gst_certificate', 'bank_proof', 'selfie'].includes(docType)) {
      return res.status(400).json({ success: false, message: 'Invalid verification document type.' });
    }
    if (!req.file || !allowedSellerVerificationMimes.has(req.file.mimetype)) {
      return res.status(400).json({ success: false, message: 'Upload a valid JPG, PNG, WEBP or PDF document.' });
    }
    if (docType === 'selfie' && (!imageMimes.has(req.file.mimetype) || captureMethod !== 'camera')) {
      return res.status(400).json({ success: false, message: 'Selfies must be captured with the live camera.' });
    }

    const application = await applicationModel(req).findOne({ userId: req.user._id })
      .maxTimeMS(SELLER_QUERY_MAX_TIME_MS);
    if (!application || !['draft', 'needs_info'].includes(application.status)) {
      return res.status(409).json({ success: false, message: 'The application is not accepting verification evidence.' });
    }
    if (application.changeScope) return res.status(409).json({ message: 'Use the selected change workflow.' });
    if (docType === 'gst_certificate' && application.tier !== 'big' && !application.maskedGstin) {
      return res.status(400).json({ success: false, message: 'Add your GSTIN before uploading a GST certificate.' });
    }

    const attemptNumber = application.status === 'needs_info' ? application.attemptNumber + 1 : application.attemptNumber;
    if (String(attemptNumber) !== req.body.attemptNumber || String(application.__v) !== req.body.revision) {
      return res.status(409).json({ message: 'Application changed. Refresh before uploading.' });
    }
    if (!await validSellerVerificationBuffer(req.file)) {
      return res.status(400).json({ message: 'The file is damaged or unsupported. Use a single image up to 25 megapixels or a PDF.' });
    }
    const metadata = await uploadPrivateEvidence(req.file, docType, captureMethod);
    uploadedPublicId = metadata.storageKey;
    const document = await recordUpload(application, metadata);
    uploadedPublicId = '';
    const documents = await getDocuments(application._id, attemptNumber);
    return res.status(201).json({
      success: true,
      revision: application.__v + 1,
      document: { _id: document._id, docType: document.docType, attemptNumber: document.attemptNumber, status: document.status },
      documents: documentSummary(documents, application, attemptNumber),
    });
  } catch (error) {
    // Preserve a file on uncertain commit rather than breaking a stored reference.
    if (uploadedPublicId && !error.hasErrorLabel?.('UnknownTransactionCommitResult')) {
      await cloudinary.uploader.destroy(uploadedPublicId, {
        type: 'authenticated', resource_type: req.file?.mimetype === 'application/pdf' ? 'raw' : 'image',
      }).catch(() => console.warn('[seller-review] Private upload cleanup failed'));
    }
    if (error.status === 409) return res.status(409).json({ message: error.message });
    return sendSellerServerError(res, error);
  }
};

// POST /api/seller/application/submit
exports.submitMyApplication = async (req, res) => {
  try {
    const application = await applicationModel(req).findOne({ userId: req.user._id })
      .maxTimeMS(SELLER_QUERY_MAX_TIME_MS);
    if (!application) return res.status(404).json({ success: false, message: 'No seller application found.' });
    const submitted = await submitApplication(application._id, req.user._id, req.body?.attemptNumber,
      req.query.change === '1', req.body?.revision);
    const documents = await getDocuments(submitted._id, submitted.attemptNumber);
    res.json({ success: true, message: 'Seller application submitted for review.', application: {
      ...sanitizeApplication(submitted),
      documents: documentSummary(documents, submitted),
    } });
  } catch (error) {
    const status = Number(error.status) || 500;
    if (status !== 500) return res.status(status).json({ success: false, message: error.message });
    return sendSellerServerError(res, error);
  }
};

// ─────────────────────────────────────────────────────────────────────────────
//  SELLER — Store Settings
// ─────────────────────────────────────────────────────────────────────────────

// GET /api/seller/store/settings
exports.getStoreSettings = async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    if (req.query.summary === '1') {
      const [store, application] = await Promise.all([
        StoreSettings.findOne({ sellerId: req.user._id }).select('storeName -_id').lean().maxTimeMS(STORE_QUERY_MAX_TIME_MS),
        SellerApplication.findOne({ userId: req.user._id, status: 'approved' })
          .select('businessName country -_id').lean().maxTimeMS(SELLER_QUERY_MAX_TIME_MS),
      ]);
      return res.json({ success: true, settings: {
        storeName: store?.storeName || application?.businessName || '',
        region: application?.country || '',
      } });
    }
    let settings = await StoreSettings.findOne({ sellerId: req.user._id })
      .maxTimeMS(STORE_QUERY_MAX_TIME_MS);
    if (!settings) settings = new StoreSettings({ sellerId: req.user._id });
    res.json({ success: true, settings });
  } catch (error) {
    return sendSellerServerError(res, error);
  }
};

// PUT /api/seller/store/settings
exports.updateStoreSettings = async (req, res) => {
  const uploaded = [];
  const retired = [];
  let saving = false;
  const dispose = async ids => {
    for (const id of ids) {
      try { await cloudinary.uploader.destroy(id, { invalidate: true }); }
      catch { console.warn('[store-settings] Image cleanup needs review'); }
    }
  };
  try {
    const { storeName, storeTitle, bio, brandStory, publicLocation, theme, socialLinks, featuredProducts } = req.body;
    let revision = req.body.revision;
    if (req.is('multipart/form-data') && typeof revision === 'string' && /^\d+$/.test(revision)) revision = Number(revision);
    const assets = [
      ['banner', 'bannerImage', 'bannerPublicId', 'removeBanner', 'store-banners', 1400, 420],
      ['storeImage', 'storeImage', 'storeImagePublicId', 'removeStoreImage', 'store-photos', 640, 640],
    ];
    const remove = key => req.body[key] === true || req.body[key] === 'true';
    if (assets.some(([key, , , flag]) => req.files?.[key] || remove(flag)) && !Number.isSafeInteger(revision)) {
      return res.status(400).json({ message: 'Refresh your store before changing images.' });
    }
    for (const [field, limit] of Object.entries({ storeName: 80, storeTitle: 100, bio: 300, brandStory: 1200 })) {
      const value = req.body[field];
      if (value !== undefined && (typeof value !== 'string' || value.length > limit)) {
        return res.status(400).json({ message: 'Invalid storefront text.' });
      }
    }
    if (publicLocation !== undefined &&
        (typeof publicLocation !== 'string' || publicLocation.trim().length > 80 || /[\x00-\x1f\x7f]/.test(publicLocation))) {
      return res.status(400).json({ success: false, message: 'Enter a public store location of up to 80 characters.' });
    }

    let settings = await StoreSettings.findOne({ sellerId: req.user._id })
      .maxTimeMS(STORE_QUERY_MAX_TIME_MS);
    if (!settings) settings = new StoreSettings({ sellerId: req.user._id });

    if (revision !== undefined && revision !== (settings.__v ?? 0)) {
      return res.status(409).json({ message: 'Store settings changed. Refresh before saving.' });
    }
    if (storeTitle !== undefined) settings.storeTitle = storeTitle.trim();
    if (brandStory !== undefined) settings.brandStory = brandStory.trim();
    if (storeName !== undefined) settings.storeName = storeName.trim();
    if (bio !== undefined) settings.bio = String(bio || '').trim().slice(0, 300);
    if (publicLocation !== undefined) settings.publicLocation = publicLocation.trim();
    if (theme !== undefined) {
      if (!STORE_THEMES.has(theme)) {
        return res.status(400).json({ success: false, message: 'Invalid store theme.' });
      }
      settings.theme = theme;
    }
    if (socialLinks !== undefined) {
      const incomingSocialLinks = socialLinks && typeof socialLinks === 'object' ? socialLinks : {};
      const nextSocialLinks = { ...(settings.socialLinks?.toObject?.() || settings.socialLinks || {}) };
      for (const key of SOCIAL_LINK_KEYS) {
        if (Object.prototype.hasOwnProperty.call(incomingSocialLinks, key)) {
          const value = incomingSocialLinks[key];
          const url = typeof value === 'string' && value.length <= 200 ? normalizeHttpUrl(value, { maxLength: 2048 }) : '';
          if (typeof value !== 'string' || (value.trim() && (!url || url.length > 200 || new URL(url).username || new URL(url).password))) {
            return res.status(400).json({ message: 'Enter a valid public URL for ' + key + '.' });
          }
          nextSocialLinks[key] = url;
        }
      }
      settings.socialLinks = nextSocialLinks;
    }
    if (featuredProducts !== undefined) {
      const productIds = [...new Set((Array.isArray(featuredProducts) ? featuredProducts : [])
        .map(id => String(id))
        .filter(Boolean))];
      if (productIds.length > MAX_FEATURED_PRODUCTS || productIds.some(id => !mongoose.isValidObjectId(id))) {
        return res.status(400).json({ success: false, message: 'Invalid featured products.' });
      }
      if (productIds.length) {
        const ownedCount = await Product.countDocuments({
          _id: { $in: productIds },
          sellerId: req.user._id,
          status: 'active',
        }).maxTimeMS(STORE_QUERY_MAX_TIME_MS);
        if (ownedCount !== productIds.length) {
          return res.status(403).json({ success: false, message: 'Featured products must belong to your active listings.' });
        }
      }
      settings.featuredProducts = productIds;
    }

    // Validate both inputs before touching storage. Public derivatives contain no source metadata.
    const prepared = [];
    for (const [key, url, id, flag, folder, width, height] of assets) {
      const file = req.files?.[key]?.[0];
      if (!file && !remove(flag)) continue;
      if (file && remove(flag)) return res.status(400).json({ message: 'Choose either replace or remove.' });
      if (settings[id]) retired.push(settings[id]);
      if (!file) {
        settings[url] = '';
        settings[id] = '';
        continue;
      }
      try {
        if (getImageSignatureValidationError(file, STORE_BANNER_IMAGE_MIME_TYPES)) throw new Error('format');
        const image = require('sharp')(file.buffer, { limitInputPixels: 25000000, failOn: 'warning' });
        const meta = await image.metadata();
        if (meta.pages > 1 || 'image/' + meta.format !== file.mimetype) throw new Error('format');
        const bytes = await image.rotate().resize(width, height, { fit: 'cover' }).webp({ quality: 88 }).toBuffer();
        prepared.push({ bytes, url, id, folder });
      } catch {
        return res.status(400).json({ message: 'Use a valid still image up to 25 megapixels.' });
      }
    }
    for (const { bytes, url, id, folder } of prepared) {
      const result = await new Promise((resolve, reject) => {
        cloudinary.uploader.upload_stream(
          { folder: 'lekhon/' + folder, overwrite: false, resource_type: 'image', timeout: 20000 },
          (error, value) => error ? reject(error) : resolve(value)
        ).end(bytes);
      });
      uploaded.push(result.public_id);
      settings[url] = result.secure_url;
      settings[id] = result.public_id;
    }
    saving = true;
    await settings.save();
    await dispose(retired);
    res.json({ success: true, settings });
  } catch (error) {
    // On an ambiguous write keep the new media until its references can be reconciled.
    if (!saving || ['VersionError', 'ValidationError'].includes(error.name) || error.code === 11000) {
      await dispose(uploaded);
    } else if (uploaded.length) console.warn('[store-settings] Verify image references after uncertain save');
    if (error.name === 'VersionError' || error.code === 11000) {
      return res.status(409).json({ message: 'Store settings changed. Refresh before saving.' });
    }
    return sendSellerServerError(res, error);
  }
};

// GET /api/seller/store/:username  (public store page)
exports.getStoreByUsername = async (req, res) => {
  try {
    const username = String(req.params.username || '').trim();
    if (!STORE_USERNAME_PATTERN.test(username)) {
      return res.status(404).json({ success: false, message: 'Store not found.' });
    }

    const user = await User.findOne({ username, isSeller: true })
      .select('username name profileImage bio isVerified isSeller createdAt')
      .maxTimeMS(STORE_QUERY_MAX_TIME_MS)
      .lean();
    if (!user) return res.status(404).json({ success: false, message: 'Store not found.' });

    const settings = await StoreSettings.findOne({ sellerId: user._id })
      .populate({
        path: 'featuredProducts',
        match: { status: 'active', sellerId: user._id },
        select: PUBLIC_STORE_PRODUCT_SELECT,
        options: {
          sort: { 'stats.sales': -1, createdAt: -1 },
          limit: MAX_FEATURED_PRODUCTS,
          maxTimeMS: STORE_QUERY_MAX_TIME_MS,
        },
      })
      .maxTimeMS(STORE_QUERY_MAX_TIME_MS)
      .lean();

    const products = await Product.find({ sellerId: user._id, status: 'active' })
      .select(PUBLIC_STORE_PRODUCT_SELECT)
      .sort({ 'stats.sales': -1, createdAt: -1 })
      .limit(24)
      .maxTimeMS(STORE_QUERY_MAX_TIME_MS)
      .lean();

    if (settings?.featuredProducts) settings.featuredProducts = settings.featuredProducts.map(availableCard).filter(Boolean);
    res.json({ success: true, seller: user, settings: serializePublicStoreSettings(settings),
      products: products.map(availableCard).filter(Boolean) });
  } catch (error) {
    return sendSellerServerError(res, error);
  }
};

// GET /api/seller/dashboard/stats
exports.getSellerStats = async (req, res) => {
  try {
    const sellerId = req.user._id;
    const countPending = () => Order.countDocuments(require('../services/sellerDispatch').pendingFor(sellerId))
      .maxTimeMS(SELLER_QUERY_MAX_TIME_MS);
    if (req.query?.summary === 'pending') {
      res.set('Cache-Control', 'private, no-store');
      return res.json({ success: true, stats: { pendingOrders: await countPending() } });
    }
    const sellerObjectId = new mongoose.Types.ObjectId(String(sellerId));
    const revenueStatuses = ['paid', 'processing', 'shipped', 'delivered', 'completed'];
    const revenueWindowEnd = new Date();
    const thirtyDaysAgo = new Date(revenueWindowEnd.getTime() - 30 * 24 * 60 * 60 * 1000);

    const [totalProducts, activeProducts, pendingOrders, [report]] = await Promise.all([
      Product.countDocuments({ sellerId, status: { $ne: 'archived' } })
        .maxTimeMS(SELLER_QUERY_MAX_TIME_MS),
      Product.countDocuments({ sellerId, status: 'active' })
        .maxTimeMS(SELLER_QUERY_MAX_TIME_MS),
      countPending(),
      Order.aggregate([
        { $match: { 'items.sellerId': sellerObjectId, currency: 'INR', replacementForOrderId: null, status: { $in: revenueStatuses } } },
        // One row per order. Use the booked seller gross on orders with return
        // cases, since only confirmed refunds change the earning.
        { $project: {
          createdAt: 1,
          returnOrder: { $cond: [{ $gt: ['$returnRefundCount', 0] }, '$_id', null] },
          charged: { $sum: { $map: {
            input: { $filter: { input: '$items', as: 'item', cond: { $eq: ['$$item.sellerId', sellerObjectId] } } },
            as: 'item',
            in: { $ifNull: ['$$item.chargedMinor', { $subtract: [
              { $round: [{ $multiply: ['$$item.subtotal', 100] }, 0] },
              { $cond: [{ $isArray: '$couponClaims' }, { $ifNull: ['$$item.couponDiscountMinor', 0] }, 0] },
            ] }] },
          } } },
        } },
        { $lookup: {
          from: SellerEarning.collection.name, localField: 'returnOrder', foreignField: 'orderId',
          pipeline: [{ $match: { sellerId: sellerObjectId } }, { $project: { grossAmount: 1 } }],
          as: 'balance',
        } },
        { $set: { revenue: { $ifNull: [
          { $round: [{ $multiply: [{ $first: '$balance.grossAmount' }, 100] }, 0] }, '$charged',
        ] } } },
        { $facet: {
          summary: [{ $group: { _id: null, totalOrders: { $sum: 1 }, totalRevenue: { $sum: '$revenue' } } }],
          days: [
            { $match: { createdAt: { $gte: thirtyDaysAgo, $lte: revenueWindowEnd } } },
            { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
              total: { $sum: '$revenue' } } },
            { $sort: { _id: 1 } },
          ],
        } },
      ]).option({ maxTimeMS: SELLER_QUERY_MAX_TIME_MS }),
    ]);

    const orderStats = report?.summary?.[0] || { totalOrders: 0, totalRevenue: 0 };
    const totalRevenue = orderStats.totalRevenue / 100;

    // Revenue chart — last 30 days, grouped by day
    const recentOrders  = report?.days || [];
    const revenueByDay  = {};
    recentOrders.forEach(o => {
      const day  = o._id;
      revenueByDay[day] = o.total / 100;
    });

    res.json({
      success: true,
      stats: {
        totalProducts,
        activeProducts,
        totalOrders: Number(orderStats.totalOrders || 0),
        pendingOrders,
        totalRevenue,
        revenueByDay,
        revenueWindow: { start: thirtyDaysAgo, end: revenueWindowEnd },
      },
    });
  } catch (error) {
    return sendSellerServerError(res, error);
  }
};

// ─────────────────────────────────────────────────────────────────────────────
//  ADMIN — Seller Applications
// ─────────────────────────────────────────────────────────────────────────────

// GET /api/admin/seller-applications
exports.getSellerApplications = async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    if (req.query.change === '1' && req.user.role !== 'admin') {
      return res.status(403).json({ message: 'Admin access required for private seller changes.' });
    }
    const { status = 'pending', page = 1, limit = 20 } = req.query;
    const normalizedStatus = String(status || 'pending').trim().toLowerCase();
    if (normalizedStatus !== 'all' && !SELLER_APPLICATION_STATUSES.has(normalizedStatus)) {
      return res.status(400).json({ success: false, message: 'Invalid seller application status.' });
    }
    const pagination = boundedPage({ page, limit }, MAX_SELLER_APP_PAGE_LIMIT);
    const query = normalizedStatus === 'all'
      ? {}
      : normalizedStatus === 'pending'
        ? { status: { $in: ['pending', 'submitted', 'needs_info'] } }
        : { status: normalizedStatus };

    const [applications, total] = await Promise.all([
      applicationModel(req).find(query)
        .populate('userId', SELLER_APPLICATION_USER_SELECT)
        .populate('reviewedBy', 'username name')
        .sort({ createdAt: -1 })
        .skip(pagination.skip)
        .limit(pagination.limit)
        .maxTimeMS(SELLER_QUERY_MAX_TIME_MS),
      applicationModel(req).countDocuments(query).maxTimeMS(SELLER_QUERY_MAX_TIME_MS),
    ]);

    res.set('Cache-Control', 'private, no-store');
    const attempts = applications.filter(a => !a.$isDefault('attemptNumber'))
      .map(a => ({ applicationId: a._id, userId: a.userId?._id,
        attemptNumber: a.evidenceAttempts?.size && a.status === 'approved'
          ? { $in: [...new Set(a.evidenceAttempts.values())] } : a.attemptNumber }));
    const docs = attempts.length ? await SellerVerificationDocument.find({ $or: attempts, status: { $ne: 'superseded' } })
      .select('applicationId userId attemptNumber docType status captureMethod createdAt reviewedAt validUntil')
      .maxTimeMS(SELLER_QUERY_MAX_TIME_MS).lean() : [];
    const safe = applications.map(application => {
      const attemptNumber = application.$isDefault('attemptNumber') ? null : application.attemptNumber;
      return {
        ...sanitizeApplication(application), attemptNumber,
        documents: attemptNumber ? documentSummary(docs.filter(d => d.applicationId.equals(application._id)), application) : [],
      };
    });

    res.json({ success: true, applications: safe, total, page: pagination.page });
  } catch (error) {
    return sendSellerServerError(res, error);
  }
};

// PUT /api/admin/seller-applications/:id/approve
// PUT /api/admin/seller-applications/:id/reject
exports.reviewSellerApplication = async (req, res) => {
  try {
    const action = req.path.includes('approve') ? 'approved' : req.path.includes('needs-info') ? 'needs_info' : 'rejected';
    if (req.body.reviewNote != null && (typeof req.body.reviewNote !== 'string' || req.body.reviewNote.length > 1000)) {
      return res.status(400).json({ message: 'Write a review message of up to 1,000 characters.' });
    }
    const reviewNote = (req.body.reviewNote || '').trim();
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid application id.' });
    }

    const change = req.query.change === '1';
    const reviewResult = await reviewApplication({
      change, confirmed: req.body.confirmed,
      applicationId: req.params.id,
      reviewerId: req.user._id,
      attemptNumber: req.body.attemptNumber,
      action,
      reason: reviewNote,
      items: req.body.items,
    });
    const application = reviewResult.application;
    if (change) {
      return res.json({ success: true, message: 'Seller change ' + action + '.', application: sanitizeApplication(application) });
    }
    if (reviewResult.alreadyApplied) {
      return res.json({ success: true, message: `Application ${action} already recorded.`, application: sanitizeApplication(application) });
    }
    const applicant = await User.findById(application.userId)
      .select('username email')
      .maxTimeMS(SELLER_QUERY_MAX_TIME_MS);
    if (!applicant) return res.status(409).json({ success: false, message: 'Applicant account no longer exists.' });

    // Real-time socket notification
    const io        = req.app.get('io');
    const socketEvt = action === 'approved'
      ? 'notification:seller_approved'
      : action === 'needs_info' ? 'notification:seller_needs_info' : 'notification:seller_rejected';
    if (io) io.to(`user:${applicant._id}`).emit(socketEvt, {
      message: action === 'approved'
        ? 'Your seller application has been approved! You can now list products.'
        : action === 'needs_info'
          ? `More information is needed for your seller application. ${reviewNote}`
          : `Your seller application was not approved. ${reviewNote ? 'Reason: ' + reviewNote : 'Please contact support.'}`,
    });

    // Queue email (add cases to queueService switch — see patches/queueService.patch.js)
    if (action !== 'needs_info') {
      await enqueueEmailJob(action === 'approved' ? 'seller-approved' : 'seller-rejected', {
        email: applicant.email,
        username: applicant.username,
        reviewNote,
      });
    }

    res.json({ success: true, message: `Application ${action}.`, application: sanitizeApplication(application) });
  } catch (error) {
    if (Number(error.status) >= 400 && Number(error.status) < 500) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    return sendSellerServerError(res, error);
  }
};

// PATCH /api/seller/application/withdraw
exports.withdrawMyApplication = async (req, res) => {
  try {
    const application = await applicationModel(req).findOne({ userId: req.user._id })
      .maxTimeMS(SELLER_QUERY_MAX_TIME_MS);
    if (!application) {
      return res.status(404).json({ success: false, message: 'No seller application found.' });
    }
    if (!['draft', 'pending', 'submitted', 'needs_info'].includes(application.status)) {
      return res.status(400).json({ success: false, message: `Only an active application can be withdrawn. Current status: ${application.status}.` });
    }

    if (req.body?.attemptNumber !== application.attemptNumber) {
      return res.status(409).json({ message: 'Application changed. Refresh before withdrawing.' });
    }
    if (application.$isDefault('attemptNumber')) {
      return res.status(409).json({ message: 'This older record needs manual review.' });
    }
    const reviewedAttempt = application.attemptNumber;
    if (application.status === 'needs_info') application.attemptNumber++;
    application.status = 'withdrawn';
    application.reviewNote = 'Withdrawn by applicant.';
    application.reviewedAt = new Date();
    await mongoose.connection.transaction(async session => {
      await application.save({ session });
      const change = req.query.change === '1';
      if (!change) await User.updateOne({ _id: req.user._id }, { $set: { sellerAppliedAt: null } }, { session });
      const submitted = await SellerApplicationReviewEvent.findOne({
        eventKey: application._id + ':' + reviewedAttempt + ':submitted', userId: req.user._id, change,
      }).select('caseReference').session(session).lean();
      await SellerApplicationReviewEvent.create([{
        caseReference: SellerApplicationReviewEvent.referenceFor(submitted) || undefined,
        eventKey: application._id + ':' + application.attemptNumber + ':withdrawn',
        applicationId: application._id, userId: req.user._id, attemptNumber: application.attemptNumber,
        action: 'withdrawn', change, snapshot: { status: application.status, changeScope: application.changeScope },
      }], { session });
    });

    if (req.query.change === '1') {
      return res.json({ success: true, message: 'Change withdrawn. Approved details are unchanged.', application: sanitizeApplication(application) });
    }
    await notifyApplicant(
      req.user._id,
      'seller_application_withdrawn',
      'Your seller application was withdrawn. You can apply again whenever you are ready.'
    );

    res.json({
      success: true,
      message: 'Seller application withdrawn.',
      application: sanitizeApplication(application),
    });
  } catch (error) {
    return sendSellerServerError(res, error);
  }
};
