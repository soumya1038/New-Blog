const User             = require('../models/User');
const SellerApplication= require('../models/SellerApplication');
const StoreSettings    = require('../models/StoreSettings');
const Product          = require('../models/Product');
const Order            = require('../models/Order');
const OrderReturn      = require('../models/OrderReturn');
const SellerFeedback   = require('../models/SellerFeedback');
const Notification     = require('../models/Notification');
const { encrypt }      = require('../utils/encryption');
const { enqueueEmailJob } = require('../jobs/queueService');
const cloudinary       = require('../utils/cloudinary');
const { getImageSignatureValidationError } = require('../utils/imageSignatures');
const { normalizeHttpUrl } = require('../utils/safeUrls');
const { logError, sendSafeServerError } = require('../utils/safeErrorLog');
const {
  DAY_MS,
  sanitizeNotificationPreferences,
  buildNotificationCategories,
  computeTrustBadgeStanding,
  computePerformanceBadges,
  buildActionRequiredQueue,
} = require('../utils/sellerDashboardMetrics');
const mongoose         = require('mongoose');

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
const PUBLIC_STORE_PRODUCT_SELECT = 'title slug thumbnail price compareAtPrice type averageRating reviewCount stats createdAt';
const SELLER_APPLICATION_STATUSES = new Set(['pending', 'approved', 'rejected', 'withdrawn']);

const getSellerApprovalIneligibility = (user) => {
  if (!user) return 'Applicant account no longer exists.';
  if (user.isGuest || user.role === 'guest' || user.guestExpiresAt) {
    return 'Guest accounts cannot be approved as sellers.';
  }
  if (!user.isVerified) {
    return 'Applicant must still be verified before seller approval.';
  }
  if (user.isSeller) {
    return 'Applicant is already approved as a seller.';
  }
  if (user.isActive === false || (user.suspendedUntil && new Date() < new Date(user.suspendedUntil))) {
    return 'Suspended or inactive applicants cannot be approved as sellers.';
  }
  return '';
};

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

const maskBankAccount = (value = '') => {
  const account = digitsOnly(value);
  if (!account) return '';
  return `${'*'.repeat(Math.max(account.length - 4, 0))}${account.slice(-4)}`;
};

const maskUpi = (value = '') => {
  const upi = normalizeUpi(value);
  const [name, handle] = upi.split('@');
  if (!name || !handle) return upi;
  return `${name.slice(0, 2)}${name.length > 2 ? '***' : ''}@${handle}`;
};

const check = (status, note = '', extra = {}) => ({
  status,
  note,
  checkedAt: new Date(),
  ...extra,
});

const buildVerificationSummary = ({ payoutMethod, verificationProvider = 'manual' }) => {
  const usesRazorpay = verificationProvider === 'razorpay';
  return {
  phone: usesRazorpay
    ? check('verified', 'Phone/contact verification completed through Razorpay flow.')
    : check('format_valid', 'Phone format passed. OTP/provider verification is still required.'),
  pan: usesRazorpay
    ? check('verified', 'Identity verification completed through Razorpay flow.')
    : check('format_valid', 'PAN format passed. Provider verification is still required.'),
  upi: payoutMethod?.type === 'upi'
    ? check('format_valid', 'UPI format passed. Provider payout validation is still required.')
    : check('not_started', 'UPI was not selected for payout.'),
  bank: payoutMethod?.type === 'bank'
    ? check('format_valid', 'Bank account and IFSC format passed. Penny-drop verification is still required.')
    : check('not_started', 'Bank payout was not selected.'),
  digilocker: usesRazorpay
    ? check('verified', 'Identity verification completed through Razorpay flow.')
    : check('pending_provider', 'DigiLocker consent verification is provider-ready but not connected yet.'),
  };
};

const validateSellerPayload = (payload = {}) => {
  const errors = [];
  const panNumber = normalizePan(payload.panNumber);
  const payoutMethod = payload.payoutMethod || {};
  const payoutType = payoutMethod.type || 'upi';

  if (!String(payload.legalName || '').trim()) errors.push('Legal name is required.');
  if (!['individual', 'company'].includes(payload.businessType)) errors.push('Business type is required.');
  if (!String(payload.bio || '').trim()) errors.push('Please write a short bio about your store.');
  if (!Array.isArray(payload.categories) || payload.categories.length === 0) errors.push('Select at least one product category.');
  if (!isValidIndianPhone(payload.phone)) errors.push('Enter a valid Indian phone number.');
  if (!String(payload.city || '').trim()) errors.push('City is required.');
  if (!PAN_REGEX.test(panNumber)) errors.push('Enter a valid PAN number.');

  if (!['upi', 'bank'].includes(payoutType)) {
    errors.push('Select a valid payout method.');
  } else if (payoutType === 'upi') {
    if (!UPI_REGEX.test(normalizeUpi(payoutMethod.upiId))) errors.push('Enter a valid UPI ID.');
  } else {
    if (!String(payoutMethod.accountHolderName || '').trim()) errors.push('Account holder name is required.');
    if (!isValidBankAccount(payoutMethod.bankAccount)) errors.push('Enter a valid bank account number.');
    if (!IFSC_REGEX.test(normalizeIfsc(payoutMethod.ifsc))) errors.push('Enter a valid IFSC code.');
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
  };
};

const sanitizeApplication = (application) => {
  if (!application) return application;
  const obj = typeof application.toObject === 'function' ? application.toObject() : { ...application };
  delete obj.panNumber;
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
  delete obj.sellerId;
  delete obj.bannerPublicId;
  delete obj.createdAt;
  delete obj.updatedAt;
  delete obj.__v;
  return obj;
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

    if (req.user.isSeller) {
      return res.status(400).json({ success: false, message: 'You are already an approved seller.' });
    }

    const {
      legalName, businessName, businessType, categories, bio,
      phone, city, state, country, panNumber, payoutMethod, verificationProvider, agreedToTerms,
    } = req.body;

    if (!agreedToTerms) {
      return res.status(400).json({ success: false, message: 'You must agree to the Seller Terms & Conditions.' });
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
      return res.status(400).json({ success: false, message: validationErrors[0], errors: validationErrors });
    }

    const existing = await SellerApplication.findOne({ userId })
      .maxTimeMS(SELLER_QUERY_MAX_TIME_MS);
    if (existing) {
      if (existing.status === 'pending') {
        return res.status(400).json({ success: false, message: 'You already have a pending application.' });
      }
      if (existing.status === 'approved') {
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
      status: 'pending',
      agreedToTerms: true,
      agreedAt: now,
      lastSubmittedAt: now,
      panNumber: encrypt(normalizedPan),
      maskedPan: maskPan(normalizedPan),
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
    let message = 'Application submitted! Team will review it shortly.';

    if (existing && ['rejected', 'withdrawn'].includes(existing.status)) {
      const priorAttempts = Array.isArray(existing.attemptHistory) ? existing.attemptHistory : [];
      existing.set({
        ...data,
        attemptNumber: (existing.attemptNumber || 1) + 1,
        reappliedAt: now,
        reviewedBy: null,
        reviewNote: '',
        reviewedAt: null,
        attemptHistory: [...priorAttempts, buildAttemptSnapshot(existing)].slice(-10),
      });
      application = await existing.save();
      message = `Application resubmitted as attempt #${application.attemptNumber}. Team will review it shortly.`;
    } else {
      application = await SellerApplication.create({
        ...data,
        attemptNumber: 1,
        attemptHistory: [],
      });
    }

    await User.findByIdAndUpdate(userId, { sellerAppliedAt: now });
    await notifyApplicant(
      userId,
      'seller_application_submitted',
      'Your seller application was submitted successfully. The Team will call and verify before you become a seller.'
    );

    res.status(201).json({
      success: true,
      message,
      application: {
        _id: application._id,
        status: application.status,
        attemptNumber: application.attemptNumber,
      },
    });
  } catch (error) {
    return sendSellerServerError(res, error);
  }
};

// GET /api/seller/application/status
exports.getMyApplication = async (req, res) => {
  try {
    const application = await SellerApplication.findOne({ userId: req.user._id })
      .maxTimeMS(SELLER_QUERY_MAX_TIME_MS);
    if (!application) return res.json({ success: true, application: null });

    res.json({ success: true, application: sanitizeApplication(application) });
  } catch (error) {
    return sendSellerServerError(res, error);
  }
};

// ─────────────────────────────────────────────────────────────────────────────
//  SELLER — Store Settings
// ─────────────────────────────────────────────────────────────────────────────

// GET /api/seller/store/settings
exports.getStoreSettings = async (req, res) => {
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
    if (!settings) settings = await StoreSettings.create({ sellerId: req.user._id });
    const safePrefs = sanitizeNotificationPreferences(settings.notificationPreferences);
    res.json({
      success: true,
      settings,
      notificationCategories: buildNotificationCategories(safePrefs),
    });
  } catch (error) {
    return sendSellerServerError(res, error);
  }
};

// PUT /api/seller/store/settings
exports.updateStoreSettings = async (req, res) => {
  let uploadedBannerPublicId = '';
  try {
    const {
      storeName,
      bio,
      brandStory,
      publicLocation,
      theme,
      socialLinks,
      featuredProducts,
      notificationPreferences,
    } = req.body;
    if (publicLocation !== undefined &&
        (typeof publicLocation !== 'string' || publicLocation.trim().length > 80 || /[\x00-\x1f\x7f]/.test(publicLocation))) {
      return res.status(400).json({ success: false, message: 'Enter a public store location of up to 80 characters.' });
    }
    if (brandStory !== undefined && (typeof brandStory !== 'string' || brandStory.trim().length > 1000)) {
      return res.status(400).json({ success: false, message: 'Brand story must be 1000 characters or fewer.' });
    }

    let settings = await StoreSettings.findOne({ sellerId: req.user._id })
      .maxTimeMS(STORE_QUERY_MAX_TIME_MS);
    if (!settings) settings = new StoreSettings({ sellerId: req.user._id });

    if (storeName !== undefined) settings.storeName = String(storeName || '').trim().slice(0, 80);
    if (bio !== undefined) settings.bio = String(bio || '').trim().slice(0, 300);
    if (brandStory !== undefined) settings.brandStory = brandStory.trim();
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
          nextSocialLinks[key] = normalizeHttpUrl(incomingSocialLinks[key], { maxLength: 200 });
        }
      }
      settings.socialLinks = nextSocialLinks;
    }
    if (notificationPreferences !== undefined) {
      const existingPrefs = settings.notificationPreferences?.toObject?.() || settings.notificationPreferences || {};
      settings.notificationPreferences = sanitizeNotificationPreferences(notificationPreferences, existingPrefs);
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

    let previousBannerPublicId = '';
    // Optional banner upload (multer single file via req.file)
    if (req.file) {
      const signatureError = getImageSignatureValidationError(req.file, STORE_BANNER_IMAGE_MIME_TYPES);
      if (signatureError) {
        return res.status(400).json({ success: false, message: signatureError });
      }
      previousBannerPublicId = settings.bannerPublicId;
      const result = await new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          { folder: 'lekhon/store-banners', transformation: [{ width: 1400, crop: 'limit' }] },
          (err, r) => (err ? reject(err) : resolve(r))
        );
        stream.end(req.file.buffer);
      });
      uploadedBannerPublicId = result.public_id;
      settings.bannerImage    = result.secure_url;
      settings.bannerPublicId = result.public_id;
    }

    await settings.save();
    uploadedBannerPublicId = '';
    if (previousBannerPublicId) {
      await cloudinary.uploader.destroy(previousBannerPublicId).catch(() => {});
    }
    const safePrefs = sanitizeNotificationPreferences(settings.notificationPreferences);
    res.json({
      success: true,
      settings,
      notificationCategories: buildNotificationCategories(safePrefs),
    });
  } catch (error) {
    if (uploadedBannerPublicId) {
      await cloudinary.uploader.destroy(uploadedBannerPublicId).catch(() => {});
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
        match: { status: 'active' },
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

    res.json({ success: true, seller: user, settings: serializePublicStoreSettings(settings), products });
  } catch (error) {
    return sendSellerServerError(res, error);
  }
};

// GET /api/seller/dashboard/stats
exports.getSellerStats = async (req, res) => {
  try {
    const sellerId = req.user._id;
    const sellerObjectId = new mongoose.Types.ObjectId(String(sellerId));
    const revenueStatuses = ['paid', 'processing', 'shipped', 'delivered', 'completed'];
    const revenueWindowEnd = new Date();
    const ninetyDaysAgo = new Date(revenueWindowEnd.getTime() - 90 * DAY_MS);
    const thirtyDaysAgo = new Date(revenueWindowEnd.getTime() - 30 * DAY_MS);
    const dueCutoff = new Date(revenueWindowEnd.getTime() - 24 * 60 * 60 * 1000);
    const todayKey = revenueWindowEnd.toISOString().slice(0, 10);
    const yesterdayKey = new Date(revenueWindowEnd.getTime() - DAY_MS).toISOString().slice(0, 10);

    const [
      totalProducts,
      activeProducts,
      pendingOrders,
      dueTodayCount,
      orderStatsRows,
      dailyRows,
    ] = await Promise.all([
      Product.countDocuments({ sellerId, status: { $ne: 'archived' } })
        .maxTimeMS(SELLER_QUERY_MAX_TIME_MS),
      Product.countDocuments({ sellerId, status: 'active' })
        .maxTimeMS(SELLER_QUERY_MAX_TIME_MS),
      Order.countDocuments({
        'items.sellerId': sellerId,
        status: { $in: ['paid', 'processing'] },
      }).maxTimeMS(SELLER_QUERY_MAX_TIME_MS),
      Order.countDocuments({
        'items.sellerId': sellerId,
        status: { $in: ['paid', 'processing'] },
        createdAt: { $lte: dueCutoff },
      }).maxTimeMS(SELLER_QUERY_MAX_TIME_MS),
      Order.aggregate([
        { $match: { 'items.sellerId': sellerObjectId, status: { $in: revenueStatuses } } },
        { $unwind: '$items' },
        { $match: { 'items.sellerId': sellerObjectId } },
        {
          $group: {
            _id: null,
            orderIds: { $addToSet: '$_id' },
            totalRevenue: { $sum: { $ifNull: ['$items.subtotal', 0] } },
          },
        },
        {
          $project: {
            _id: 0,
            totalOrders: { $size: '$orderIds' },
            totalRevenue: 1,
          },
        },
      ]).option({ maxTimeMS: SELLER_QUERY_MAX_TIME_MS }),
      Order.aggregate([
        {
          $match: {
            'items.sellerId': sellerObjectId,
            status: { $in: revenueStatuses },
            createdAt: { $gte: ninetyDaysAgo, $lte: revenueWindowEnd },
          },
        },
        { $unwind: '$items' },
        { $match: { 'items.sellerId': sellerObjectId } },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
            total: { $sum: { $ifNull: ['$items.subtotal', 0] } },
            orderIds: { $addToSet: '$_id' },
          },
        },
        {
          $project: {
            _id: 1,
            total: 1,
            orderCount: { $size: '$orderIds' },
          },
        },
        { $sort: { _id: 1 } },
      ]).option({ maxTimeMS: SELLER_QUERY_MAX_TIME_MS }),
    ]);

    const orderStats = orderStatsRows[0] || { totalOrders: 0, totalRevenue: 0 };
    const totalRevenue = Number(orderStats.totalRevenue || 0);

    const revenueByDay = {};
    const ordersByDay = {};
    dailyRows.forEach((row) => {
      revenueByDay[row._id] = Number(row.total || 0);
      ordersByDay[row._id] = Number(row.orderCount || 0);
    });

    const revenueToday = Number(revenueByDay[todayKey] || 0);
    const revenueYesterday = Number(revenueByDay[yesterdayKey] || 0);
    let revenueDeltaPct = null;
    if (revenueYesterday > 0) {
      revenueDeltaPct = Math.round(((revenueToday - revenueYesterday) / revenueYesterday) * 1000) / 10;
    } else if (revenueToday > 0) {
      revenueDeltaPct = 100;
    }

    const ordersToday = Number(ordersByDay[todayKey] || 0);
    const ordersYesterday = Number(ordersByDay[yesterdayKey] || 0);

    res.json({
      success: true,
      stats: {
        totalProducts,
        activeProducts,
        totalOrders: Number(orderStats.totalOrders || 0),
        pendingOrders,
        toDispatchCount: pendingOrders,
        dueTodayCount,
        totalRevenue,
        revenueToday,
        revenueYesterday,
        revenueDeltaPct,
        ordersToday,
        ordersYesterday,
        revenueByDay,
        ordersByDay,
        revenueWindow: { start: thirtyDaysAgo, end: revenueWindowEnd },
        trendWindow: { start: ninetyDaysAgo, end: revenueWindowEnd },
        // Honest empty state per v1.1 spec — BuyBoxResolution logging is not yet live
        buyBoxWinRate: {
          available: false,
          value: null,
          label: 'Not tracked yet',
          message: 'Win-rate tracking starts once Buy Box resolution logging is live.',
        },
      },
    });
  } catch (error) {
    return sendSellerServerError(res, error);
  }
};

// GET /api/seller/dashboard/action-required
exports.getSellerActionRequired = async (req, res) => {
  try {
    const sellerId = req.user._id;
    const now = new Date();
    const dueCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const overdueCutoff = new Date(now.getTime() - 48 * 60 * 60 * 1000);

    const [
      dueTodayOrdersCount,
      overdueOrdersCount,
      openReturnRequestsCount,
      sellerProducts,
    ] = await Promise.all([
      Order.countDocuments({
        'items.sellerId': sellerId,
        status: { $in: ['paid', 'processing'] },
        createdAt: { $lte: dueCutoff },
      }).maxTimeMS(SELLER_QUERY_MAX_TIME_MS),
      Order.countDocuments({
        'items.sellerId': sellerId,
        status: { $in: ['paid', 'processing'] },
        createdAt: { $lte: overdueCutoff },
      }).maxTimeMS(SELLER_QUERY_MAX_TIME_MS),
      OrderReturn.countDocuments({
        sellerId,
        status: { $in: ['requested', 'under_review'] },
      }).maxTimeMS(SELLER_QUERY_MAX_TIME_MS),
      Product.find({ sellerId, status: { $ne: 'archived' } })
        .select('title status type physical.stock variantListings qcStatus qcRejectionReason qcPolicyReference complianceDocPending complianceDocLabel stats.sales')
        .sort({ 'stats.sales': -1, updatedAt: -1 })
        .limit(100)
        .maxTimeMS(SELLER_QUERY_MAX_TIME_MS)
        .lean(),
    ]);

    const rejectedListings = sellerProducts.filter((p) => p.qcStatus === 'rejected');
    const compliancePendingListings = sellerProducts.filter((p) => Boolean(p.complianceDocPending));
    const outOfStockActiveListings = sellerProducts.filter((p) => {
      if (p.status !== 'active' || p.type !== 'physical') return false;
      const stock = Array.isArray(p.variantListings) && p.variantListings.length > 0
        ? p.variantListings.reduce((sum, v) => sum + (v.active === false ? 0 : Number(v.stock || 0)), 0)
        : Number(p.physical?.stock || 0);
      return stock <= 0;
    });

    const items = buildActionRequiredQueue({
      dueTodayOrdersCount,
      overdueOrdersCount,
      openReturnRequestsCount,
      rejectedListings,
      compliancePendingListings,
      outOfStockActiveListings,
      expiringEventInvites: [],
      pausedAdCampaigns: [],
    });

    res.json({ success: true, items });
  } catch (error) {
    return sendSellerServerError(res, error);
  }
};

// GET /api/seller/dashboard/standing
exports.getSellerStanding = async (req, res) => {
  try {
    const sellerId = req.user._id;
    const sellerObjectId = new mongoose.Types.ObjectId(String(sellerId));
    const now = new Date();
    const oneYearAgo = new Date(now.getTime() - 365 * DAY_MS);

    const [
      sellerUser,
      application,
      products,
      feedbackRows,
      returnRows,
      orderOutcomeRows,
      windowSalesRows,
    ] = await Promise.all([
      User.findById(sellerId)
        .select('isVerified isSeller sellerApprovedAt createdAt')
        .maxTimeMS(SELLER_QUERY_MAX_TIME_MS)
        .lean(),
      SellerApplication.findOne({ userId: sellerId })
        .select('status payoutMethod.type payoutMethod.upiId payoutMethod.bankAccountMasked')
        .maxTimeMS(SELLER_QUERY_MAX_TIME_MS)
        .lean(),
      Product.find({ sellerId, status: { $ne: 'archived' } })
        .select('title status price floorPrice category identityTier decoration.aPlusContent stats.sales averageRating reviewCount')
        .sort({ 'stats.sales': -1, createdAt: -1 })
        .limit(100)
        .maxTimeMS(SELLER_QUERY_MAX_TIME_MS)
        .lean(),
      SellerFeedback.find({ sellerId })
        .populate('buyerId', 'username name')
        .sort({ createdAt: -1 })
        .limit(20)
        .maxTimeMS(SELLER_QUERY_MAX_TIME_MS)
        .lean(),
      OrderReturn.find({ sellerId })
        .sort({ createdAt: -1 })
        .limit(30)
        .select('_id orderNumber title reasonLabel resolution status quantity createdAt')
        .maxTimeMS(SELLER_QUERY_MAX_TIME_MS)
        .lean(),
      Order.aggregate([
        { $match: { 'items.sellerId': sellerObjectId } },
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 },
          },
        },
      ]).option({ maxTimeMS: SELLER_QUERY_MAX_TIME_MS }),
      Order.aggregate([
        {
          $match: {
            'items.sellerId': sellerObjectId,
            status: { $in: ['paid', 'processing', 'shipped', 'delivered', 'completed'] },
            createdAt: { $gte: oneYearAgo, $lte: now },
          },
        },
        { $unwind: '$items' },
        { $match: { 'items.sellerId': sellerObjectId } },
        {
          $project: {
            createdAt: 1,
            quantity: { $ifNull: ['$items.quantity', 1] },
          },
        },
      ]).option({ maxTimeMS: SELLER_QUERY_MAX_TIME_MS }),
    ]);

    const statusCounts = {};
    for (const row of orderOutcomeRows) {
      statusCounts[row._id] = Number(row.count || 0);
    }
    const fulfilledCount = (statusCounts.shipped || 0) + (statusCounts.delivered || 0) + (statusCounts.completed || 0);
    const cancelledOrRefunded = (statusCounts.cancelled || 0) + (statusCounts.refunded || 0);
    const evaluatedOrders = fulfilledCount + cancelledOrRefunded;
    const fulfillmentReliabilityPct = evaluatedOrders > 0
      ? Math.round((fulfilledCount / evaluatedOrders) * 1000) / 10
      : null;

    const feedbackCount = feedbackRows.length;
    const serviceRating = feedbackCount > 0
      ? Math.round((feedbackRows.reduce((sum, f) => sum + Number(f.rating || 0), 0) / feedbackCount) * 10) / 10
      : null;
    const onTimeCount = feedbackRows.filter((f) => f.arrivedOnTime === 'Yes').length;
    const asDescribedCount = feedbackRows.filter((f) => f.asDescribed === 'Yes').length;

    const totalReturns = returnRows.length;
    const openReturns = returnRows.filter((r) => ['requested', 'under_review', 'approved'].includes(r.status)).length;
    const returnRatePct = fulfilledCount > 0 ? Math.min(100, (totalReturns / fulfilledCount) * 100) : 0;

    const hasPayoutConfigured = Boolean(
      application?.payoutMethod?.upiId || application?.payoutMethod?.bankAccountMasked
    );

    const trustBadge = computeTrustBadgeStanding({
      isVerified: Boolean(sellerUser?.isVerified),
      applicationApproved: Boolean(sellerUser?.isSeller || application?.status === 'approved'),
      hasPayoutConfigured,
      sellerApprovedAt: sellerUser?.sellerApprovedAt,
      accountCreatedAt: sellerUser?.createdAt,
      fulfillmentReliabilityPct,
      fulfilledOrdersCount: evaluatedOrders,
      serviceRating,
      feedbackCount,
      returnRatePct,
      now,
    });

    const nowMs = now.getTime();
    const salesByWindow = { weekly: 0, monthly: 0, sixMonth: 0, twelveMonth: 0 };
    for (const row of windowSalesRows) {
      const ageMs = nowMs - new Date(row.createdAt).getTime();
      const qty = Number(row.quantity || 1);
      if (ageMs <= 7 * DAY_MS) salesByWindow.weekly += qty;
      if (ageMs <= 30 * DAY_MS) salesByWindow.monthly += qty;
      if (ageMs <= 180 * DAY_MS) salesByWindow.sixMonth += qty;
      if (ageMs <= 365 * DAY_MS) salesByWindow.twelveMonth += qty;
    }

    const activeProducts = products.filter((p) => p.status === 'active');
    const topProduct = activeProducts[0] || products[0] || null;
    const primaryCategory = Array.isArray(topProduct?.category) && topProduct.category.length > 0
      ? topProduct.category[0]
      : 'Marketplace';

    const badges = computePerformanceBadges({
      salesByWindow,
      topProductTitle: topProduct?.title || '',
      primaryCategory,
      serviceRating: serviceRating || 0,
    });

    const withFloorPrice = activeProducts.filter(
      (p) => p.floorPrice !== null && p.floorPrice !== undefined && Number(p.floorPrice) >= 0
    ).length;
    const missingAPlus = activeProducts.filter(
      (p) => !Array.isArray(p.decoration?.aPlusContent) || p.decoration.aPlusContent.length === 0
    );

    res.json({
      success: true,
      standing: {
        trustBadge,
        badges,
        feedback: {
          averageRating: serviceRating,
          totalCount: feedbackCount,
          onTimePct: feedbackCount > 0 ? Math.round((onTimeCount / feedbackCount) * 100) : null,
          asDescribedPct: feedbackCount > 0 ? Math.round((asDescribedCount / feedbackCount) * 100) : null,
          recent: feedbackRows.slice(0, 10).map((f) => ({
            _id: f._id,
            rating: f.rating,
            arrivedOnTime: f.arrivedOnTime,
            asDescribed: f.asDescribed,
            comments: f.comments,
            buyerName: f.buyerId?.name || f.buyerId?.username || 'Verified buyer',
            createdAt: f.createdAt,
          })),
        },
        returns: {
          totalReturns,
          openReturns,
          returnRatePct: Math.round(returnRatePct * 10) / 10,
          items: returnRows,
        },
        campaignReadiness: {
          totalActive: activeProducts.length,
          withFloorPrice,
          missingFloorPrice: Math.max(0, activeProducts.length - withFloorPrice),
        },
        richContent: {
          totalActive: activeProducts.length,
          missingAPlusCount: missingAPlus.length,
          eligibleProducts: missingAPlus.slice(0, 5).map((p) => ({
            _id: p._id,
            title: p.title,
          })),
        },
        advertising: {
          eligible: Boolean(trustBadge.isVerified),
          tier: trustBadge.tier,
          tierLabel: trustBadge.tierLabel,
          campaigns: [],
          attributionNote: 'Attributed orders use click-based attribution within 7 days of an ad click.',
        },
        platformEvents: [],
      },
    });
  } catch (error) {
    return sendSellerServerError(res, error);
  }
};

// PATCH /api/seller/products/floor-prices
exports.updateProductFloorPrices = async (req, res) => {
  try {
    const rawUpdates = Array.isArray(req.body?.updates) ? req.body.updates : [];
    if (rawUpdates.length === 0 || rawUpdates.length > 50) {
      return res.status(400).json({
        success: false,
        message: 'Provide between 1 and 50 floor price updates.',
      });
    }

    const normalized = [];
    for (const entry of rawUpdates) {
      const productId = String(entry?.productId || '');
      if (!mongoose.isValidObjectId(productId)) {
        return res.status(400).json({ success: false, message: 'Invalid product ID.' });
      }
      const rawFloor = entry?.floorPrice;
      const isClearing = rawFloor === null || rawFloor === '' || rawFloor === undefined;
      const numericFloor = isClearing ? null : Number(rawFloor);
      if (!isClearing && (!Number.isFinite(numericFloor) || numericFloor < 0)) {
        return res.status(400).json({
          success: false,
          message: 'Floor price must be a non-negative number.',
        });
      }
      normalized.push({ productId, floorPrice: numericFloor });
    }

    const ids = normalized.map((u) => u.productId);
    const ownedProducts = await Product.find({
      _id: { $in: ids },
      sellerId: req.user._id,
      status: { $ne: 'archived' },
    })
      .select('_id price title')
      .maxTimeMS(SELLER_QUERY_MAX_TIME_MS)
      .lean();

    const byId = new Map(ownedProducts.map((p) => [String(p._id), p]));
    if (byId.size !== new Set(ids).size) {
      return res.status(403).json({
        success: false,
        message: 'You can only update floor prices on your own listings.',
      });
    }

    for (const u of normalized) {
      const product = byId.get(u.productId);
      if (u.floorPrice !== null && u.floorPrice > Number(product.price || 0)) {
        return res.status(400).json({
          success: false,
          message: `Floor price for "${product.title}" cannot exceed its current listing price (₹${product.price}).`,
        });
      }
    }

    const bulkOps = normalized.map((u) => ({
      updateOne: {
        filter: { _id: u.productId, sellerId: req.user._id },
        update: { $set: { floorPrice: u.floorPrice } },
      },
    }));

    await Product.bulkWrite(bulkOps);
    res.json({
      success: true,
      updatedCount: normalized.length,
      updates: normalized,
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
  try {
    const { status = 'pending', page = 1, limit = 20 } = req.query;
    const normalizedStatus = String(status || 'pending').trim().toLowerCase();
    if (normalizedStatus !== 'all' && !SELLER_APPLICATION_STATUSES.has(normalizedStatus)) {
      return res.status(400).json({ success: false, message: 'Invalid seller application status.' });
    }
    const pagination = boundedPage({ page, limit }, MAX_SELLER_APP_PAGE_LIMIT);
    const query = normalizedStatus === 'all' ? {} : { status: normalizedStatus };

    const [applications, total] = await Promise.all([
      SellerApplication.find(query)
        .populate('userId', SELLER_APPLICATION_USER_SELECT)
        .populate('reviewedBy', 'username name')
        .sort({ createdAt: -1 })
        .skip(pagination.skip)
        .limit(pagination.limit)
        .maxTimeMS(SELLER_QUERY_MAX_TIME_MS),
      SellerApplication.countDocuments(query).maxTimeMS(SELLER_QUERY_MAX_TIME_MS),
    ]);

    const safe = applications.map(sanitizeApplication);

    res.json({ success: true, applications: safe, total, page: pagination.page });
  } catch (error) {
    return sendSellerServerError(res, error);
  }
};

// PUT /api/admin/seller-applications/:id/approve
// PUT /api/admin/seller-applications/:id/reject
exports.reviewSellerApplication = async (req, res) => {
  try {
    const action     = req.path.includes('approve') ? 'approved' : 'rejected';
    const reviewNote = String(req.body.reviewNote || '').trim().slice(0, 1000);
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid application id.' });
    }

    const application = await SellerApplication.findById(req.params.id)
      .populate('userId', SELLER_APPLICATION_USER_SELECT)
      .maxTimeMS(SELLER_QUERY_MAX_TIME_MS);
    if (!application) return res.status(404).json({ success: false, message: 'Application not found.' });
    if (application.status !== 'pending') {
      return res.status(400).json({ success: false, message: `Application already ${application.status}.` });
    }

    const applicantId = application.userId?._id || application.userId;
    const applicant = applicantId
      ? await User.findById(applicantId)
        .select('username email isVerified isSeller isGuest role guestExpiresAt isActive suspendedUntil')
        .maxTimeMS(SELLER_QUERY_MAX_TIME_MS)
      : null;
    if (!applicant) {
      return res.status(409).json({ success: false, message: 'Applicant account no longer exists.' });
    }

    if (action === 'approved') {
      const ineligibleReason = getSellerApprovalIneligibility(applicant);
      if (ineligibleReason) {
        return res.status(409).json({ success: false, message: ineligibleReason });
      }
    }

    application.status     = action;
    application.reviewedBy = req.user._id;
    application.reviewNote = reviewNote;
    application.reviewedAt = new Date();
    await application.save();

    if (action === 'approved') {
      applicant.isSeller = true;
      applicant.sellerApprovedAt = new Date();
      await applicant.save();
      // Ensure store settings document exists
      await StoreSettings.findOneAndUpdate(
        { sellerId: applicant._id },
        {
          $setOnInsert: {
            sellerId:  applicant._id,
            storeName: application.businessName || application.legalName,
          },
        },
        { upsert: true, new: true }
      ).maxTimeMS(SELLER_QUERY_MAX_TIME_MS);
    }

    // Real-time socket notification
    const io        = req.app.get('io');
    const socketEvt = action === 'approved' ? 'notification:seller_approved' : 'notification:seller_rejected';
    if (io) io.to(`user:${applicant._id}`).emit(socketEvt, {
      message: action === 'approved'
        ? 'Your seller application has been approved! You can now list products.'
        : `Your seller application was not approved. ${reviewNote ? 'Reason: ' + reviewNote : 'Please contact support.'}`,
    });

    // Queue email (add cases to queueService switch — see patches/queueService.patch.js)
    await enqueueEmailJob(action === 'approved' ? 'seller-approved' : 'seller-rejected', {
      email:      applicant.email,
      username:   applicant.username,
      reviewNote,
    });

    res.json({ success: true, message: `Application ${action}.`, application: sanitizeApplication(application) });
  } catch (error) {
    return sendSellerServerError(res, error);
  }
};

// PATCH /api/seller/application/withdraw
exports.withdrawMyApplication = async (req, res) => {
  try {
    const application = await SellerApplication.findOne({ userId: req.user._id })
      .maxTimeMS(SELLER_QUERY_MAX_TIME_MS);
    if (!application) {
      return res.status(404).json({ success: false, message: 'No seller application found.' });
    }
    if (application.status !== 'pending') {
      return res.status(400).json({ success: false, message: `Only pending applications can be withdrawn. Current status: ${application.status}.` });
    }

    application.status = 'withdrawn';
    application.reviewNote = 'Withdrawn by applicant.';
    application.reviewedAt = new Date();
    await application.save();

    await User.findByIdAndUpdate(req.user._id, { sellerAppliedAt: null })
      .maxTimeMS(SELLER_QUERY_MAX_TIME_MS);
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
