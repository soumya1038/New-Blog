const router = require('express').Router();
const multer = require('multer');
const { protect, sellerAuth } = require('../middleware/auth');
const { mediaUploadLimiter } = require('../middleware/uploadLimiters');
const { requireSensitiveActionToken, requireTwoFactorForAction } = require('../utils/twoFactor');
const { runCatalogTransaction: transaction } = require('../services/catalogFoundationService');
const { enabled, blocks, settings, audit, legacyReview } = require('../services/moderationListing');
const { eligibility, currentEvidence } = require('../services/moderationEvidence');
const { role, staffCase, sellerAction, decide, invalidate, note, setPublication } = require('../services/moderationService');
const { fail } = require('../utils/catalogSchemaRules');
const {
  ModerationFlag: Flag,
  ModerationWork: Work,
  ModerationEvent: Event,
  ModerationGrant: Grant,
  ModerationSettings: Settings,
  ModerationSample: Sample,
  ModerationPhoto: Photo,
} = require('../models/marketplaceModeration');
const User = require('../models/User');
const Product = require('../models/Product');
const storage = require('../services/moderationStorage');
const metrics = require('../services/moderationMetrics');
router.use(metrics.timing);
const step = (key) => [requireSensitiveActionToken(key), requireTwoFactorForAction(key)];
const handle = (fn) => async (req, res, next) => {
  try {
    const data = await fn(req, res);
    if (!res.headersSent) res.json({ success: true, ...data });
  } catch (error) {
    next(error);
  }
};
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { files: 1, fileSize: 4194304, fields: 4, fieldSize: 4096 },
});
const summary =
  'productId title source tier severity status outcome assignedTo createdAt updatedAt resolvedAt slaDeadline revision appealOf flagType';
// Revocation is an append-only event. Preserve the decision and distinguish
// the specific revoked revision even after a later revision is approved.
async function revokedCases(items) {
  const ids = items.filter(item => item.outcome === 'approve').map(item => item._id);
  if (!ids.length) return new Set();
  const events = await Event.find({ flagId: { $in: ids }, action: 'revoke' })
    .select('flagId').lean().maxTimeMS(2000);
  return new Set(events.map(event => String(event.flagId)));
}
router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  if (!enabled()) return res.sendStatus(404);
  next();
});
router.use(async (req, res, next) => {
  if (req.method === 'GET') return next();
  try {
    await storage.requireStorage();
    next();
  } catch (error) {
    next(error);
  }
});
router.get(
  '/regions',
  sellerAuth,
  handle(async () => ({ states: require('../utils/catalogPostalDirectory').deliveryStates,
    categoryRules: require('../utils/marketplaceCategoryQc').rules }))
);
router.post('/seller/publication/:id', sellerAuth, handle(req => setPublication(req.params.id, req.user._id, req.body)));
router.get('/seller/legacy/:id', sellerAuth, handle(req => legacyReview(req.params.id, req.user._id)));
router.post('/seller/legacy/:id', sellerAuth, handle(req => legacyReview(req.params.id, req.user._id, req.body || {})));
router.get(
  '/seller',
  sellerAuth,
  handle(async (req) => {
    const filter = { sellerId: req.user._id };
    if (req.query.before) filter._id = { $lt: req.query.before };
    const items = await Flag.find(filter)
      .sort({ _id: -1 })
      .limit(30)
      .select(
        'productId title source status message reasonCode policyReference outcome appealOf revision resolvedAt updatedAt __v'
      )
      .lean();
    const current = await Work.find({ sellerId: req.user._id, current: { $in: items.map((f) => f._id) } })
      .select('current published')
      .lean();
    const revoked = await revokedCases(items);
    return {
      items: items.map((f) => ({
        ...f,
        reasonCode: f.status === 'hold' ? undefined : f.reasonCode,
        current: current.some((w) => w.current.equals(f._id)),
        paused: revoked.has(String(f._id)),
      })),
    };
  })
);
router.post(
  '/seller/:id',
  sellerAuth,
  mediaUploadLimiter,
  upload.single('photo'),
  handle((req) => sellerAction(req.params.id, req.user._id, req.body, req.file))
);

router.get(
  '/access',
  protect,
  handle(async (req) => ({
    reviewer: req.user.role === 'admin' || Boolean(await Grant.exists({ _id: req.user._id, enabled: true })),
  }))
);
router.use(protect, async (req, res, next) => {
  try {
    req.tier = await role(req.user._id);
    next();
  } catch (error) {
    next(error);
  }
});
const senior = (req, res, next) =>
  req.tier === 'senior' ? next() : res.status(403).json({ success: false, message: 'Admin access required.' });
router.get(
  '/cases',
  handle(async (req) => {
    const { view, q, before, status, source } = req.query;
    if (
      [view, q, before, status, source].some(
        (value) => value != null && (typeof value !== 'string' || value.length > 100)
      )
    )
      fail(400, 'Invalid search filter.');
    const active = ['pending', 'in_review', 'hold', 'escalated'];
    const unresolved = { $in: [...active, 'awaiting_seller'] };
    const base = { sellerId: { $ne: req.user._id } };
    if (req.tier === 'junior')
      Object.assign(base, { tier: 'junior', $or: [{ assignedTo: null }, { assignedTo: req.user._id }] });
    const filter = { ...base };
    if (view === 'mine') filter.assignedTo = req.user._id;
    if (view === 'appeals') filter.appealOf = { $exists: true };
    if (view === 'escalated') filter.tier = req.tier === 'senior' ? 'senior' : 'junior';
    if (view === 'quality') {
      if (req.tier !== 'senior') fail(403, 'Admin only.');
      filter._id = {
        $in: (await Sample.find({ checkedBy: null }).sort({ _id: 1 }).limit(100).lean()).map((s) => s._id),
      };
    } else if (view !== 'history')
      filter.status = view === 'waiting' ? 'awaiting_seller' : view === 'holds' ? 'hold' : unresolved;
    if (typeof status === 'string' && status) filter.status = status;
    if (source) filter.source = String(source);
    if (before) filter._id = { ...filter._id, $lt: String(before) };
    if (q && /^[0-9a-f]{24}$/i.test(q)) filter.$and = [{ $or: [{ _id: q }, { productId: q }, { sellerId: q }] }];
    else if (q) filter.$text = { $search: String(q).slice(0, 100) };
    const open = { ...base, status: unresolved };
    const [items, pending, overdue, escalated] = await Promise.all([
      Flag.find(filter).select(summary).sort({ _id: -1 }).limit(30).maxTimeMS(4000).lean(),
      Flag.countDocuments(open),
      Flag.countDocuments({ ...open, slaDeadline: { $lte: new Date() }, status: { $in: active } }),
      req.tier === 'senior' ? Flag.countDocuments({ ...open, tier: 'senior' }) : 0,
    ]);
    const revoked = await revokedCases(items);
    return {
      items: items.map(f => ({ ...f, revoked: revoked.has(String(f._id)) })),
      tier: req.tier,
      pending,
      overdue,
      escalated,
      storageReady: await storage.available(),
      registrar: Boolean(process.env.MODERATION_REGISTRAR_URI),
    };
  })
);
router.get(
  '/cases/:id',
  handle((req) =>
    transaction(async (session) => {
      const { flag: f, tier } = await staffCase(req.params.id, req.user._id, session);
      if (tier === 'junior' && !f.assignedTo)
        return { claimOnly: true, version: f.__v, title: f.title, awaiting: f.status === 'awaiting_seller' };
      const seller = await eligibility(f.sellerId, session);
      const proof = await currentEvidence(f, session);
      const history = await Event.find({
        productId: f.productId,
        revision: { $lte: f.revision },
        ...(tier === 'junior' && { flagId: f._id }),
      })
        .session(session)
        .sort({ createdAt: -1 })
        .limit(60)
        .select(
          'action actor revision createdAt detail.reason detail.code detail.exception detail.listings detail.answer'
        )
        .lean();
      const previous = await Flag.findOne({
        productId: f.productId,
        revision: { $lt: f.revision },
        outcome: 'approve',
      })
        .sort({ revision: -1 })
        .session(session)
        .select('snapshot.product snapshot.declarations')
        .lean();
      const sample = tier === 'senior' && (await Sample.findById(f._id).session(session).lean());
      const publication = await Product.findOne({ _id: f.productId, qcApproval: f._id })
        .select('status qcBlocked qcValidUntil qcSellerPaused').session(session).lean();
      return {
        flag: f,
        tier,
        seller,
        history,
        previous: previous?.snapshot,
        sample,
        published: Boolean(publication?.qcBlocked === false && publication.status !== 'archived' &&
          publication.qcValidUntil > new Date()),
        revoked: publication?.qcBlocked === true || (!publication && f.outcome === 'approve' &&
          Boolean(await Event.exists({ flagId: f._id, action: 'revoke' }).session(session))),
        sellerPaused: publication?.qcSellerPaused === true,
        blocks: blocks(f.snapshot),
        evidence: proof && { checks: proof.checks, validUntil: proof.validUntil,
          categoryReviews: proof.verifiedOffers.map(({ variantId, ruleVersion, categoryReference }) =>
            ({ variantId, ruleVersion, categoryReference })) },
        registrar: Boolean(process.env.MODERATION_REGISTRAR_URI),
      };
    })
  )
);
router.get(
  '/cases/:id/photo',
  handle(async (req, res) => {
    const { flag } = await staffCase(req.params.id, req.user._id);
    if (req.tier === 'junior' && !flag.assignedTo) fail(403, 'Claim the case first.');
    const photo = await Photo.findOne({
      _id: flag.proofId || null,
      flagId: flag.appealOf ? { $in: [flag.appealOf, flag._id] } : flag._id,
      sellerId: flag.sellerId,
    }).select('+content');
    if (!photo) fail(404, 'Photo unavailable.');
    res.set('X-Content-Type-Options', 'nosniff').type('image/jpeg').send(photo.content);
  })
);
router.post(
  '/cases/:id/claim',
  handle((req) => decide(req.params.id, req.user._id, { version: req.body.version, action: 'claim' }))
);
router.post(
  '/cases/:id/escalate',
  handle((req) => decide(req.params.id, req.user._id, { version: req.body.version, action: 'escalate' }))
);
router.post(
  '/cases/:id/decide',
  ...step('moderate_listing'),
  handle((req) => decide(req.params.id, req.user._id, req.body))
);
router.post(
  '/cases/:id/revoke',
  senior,
  ...step('moderate_listing'),
  handle(async (req) => {
    const { flag } = await staffCase(req.params.id, req.user._id);
    if (req.body?.confirmRevoke !== true) fail(400, 'Confirm removal from sale and the need for a new review.');
    await invalidate(flag.productId, req.user._id, note(req.body.message), flag._id);
  })
);
router.post(
  '/cases/:id/qa',
  senior,
  ...step('moderate_listing'),
  handle((req) =>
    transaction(async (session) => {
      const actor = req.user._id;
      const { flag, tier } = await staffCase(req.params.id, actor, session, true);
      if (tier !== 'senior' || typeof req.body.agrees !== 'boolean') fail(400, 'Choose a QA result.');
      const reason = note(req.body.message);
      const result = await Sample.updateOne(
        { _id: flag._id, checkedBy: null, reviewer: { $ne: actor } },
        { $set: { agrees: req.body.agrees, reason, checkedBy: actor } },
        { session }
      );
      if (!result.modifiedCount) fail(409, 'Sample unavailable.');
      await audit(flag, actor, 'qa', { reason, agrees: req.body.agrees }, session);
    })
  )
);
router.get(
  '/metrics',
  senior,
  handle(async () => {
    const oldest = await Flag.findOne({ status: { $in: ['pending', 'in_review', 'hold', 'escalated'] } })
      .sort({ _id: 1 })
      .select('createdAt')
      .lean();
    return {
      ...metrics.snapshot(),
      oldestOpenSeconds: oldest ? Math.floor((Date.now() - oldest.createdAt) / 1000) : 0,
    };
  })
);
router.get(
  '/settings',
  senior,
  handle(async () => {
    const grants = await Grant.find({ enabled: true }).limit(100).lean();
    const accounts = await User.find({ _id: { $in: grants.map((g) => g._id) } })
      .select('username')
      .lean();
    const accuracy = await Sample.aggregate([
      { $match: { checkedBy: { $ne: null } } },
      { $group: { _id: '$reviewer', total: { $sum: 1 }, correct: { $sum: { $cond: ['$agrees', 1, 0] } } } },
    ]);
    return { config: await settings(), accounts, accuracy };
  })
);
router.put(
  '/settings',
  senior,
  ...step('manage_reviewers'),
  handle((req) =>
    transaction(async (session) => {
      const actor = req.user._id;
      if ((await role(actor, session, true)) !== 'senior') fail(403, 'Admin only.');
      const { username, enabled: grant, hours, samplePercent } = req.body;
      let detail;
      if (username) {
        const account = await User.findOne({ username: note(username), role: { $in: ['user', 'coAdmin'] } })
          .session(session)
          .select('_id');
        if (!account || typeof grant !== 'boolean') fail(400, 'Enter the exact username of an eligible account.');
        await Grant.updateOne(
          { _id: account._id },
          { $set: { enabled: grant, grantedBy: actor } },
          { upsert: true, session }
        );
        if (!grant)
          await Flag.updateMany(
            { assignedTo: account._id, status: { $ne: 'resolved' } },
            { $unset: { assignedTo: 1 }, $inc: { __v: 1 } },
            { session }
          );
        detail = { account: account._id, enabled: grant };
      } else {
        if (
          !Number.isInteger(samplePercent) ||
          samplePercent < 0 ||
          samplePercent > 100 ||
          !['low', 'medium', 'high', 'critical'].every(
            (k) => Number.isInteger(hours?.[k]) && hours[k] >= 1 && hours[k] <= 720
          )
        )
          fail(400, 'Use whole hours from 1 to 720 and a sample rate of 0–100%.');
        detail = { hours, samplePercent };
        await Settings.updateOne({ _id: 'default' }, { $set: detail }, { upsert: true, session });
      }
      await new Event({
        action: 'settings',
        eventKey: 'settings:' + new (require('mongoose').Types.ObjectId)(),
        actor,
        detail,
      }).save({ session });
    })
  )
);
router.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const invalid = err instanceof multer.MulterError || err.name === 'CastError';
  const status = invalid ? 400 : err.code === 11000 || err.name === 'VersionError' ? 409 : err.statusCode || 500;
  if (status >= 500) console.warn('[moderation]', err.name, Number(err.code) || status);
  res.status(status).json({
    success: false,
    message: invalid
      ? 'Invalid file or identifier.'
      : status === 409 && !err.statusCode
        ? 'Listing changed or SKU already in use. Refresh and check the submission.'
        : err.statusCode
          ? err.message
          : 'Review unavailable. Refresh and retry.',
  });
});
module.exports = router;
