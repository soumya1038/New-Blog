const { randomInt, createHash } = require('node:crypto');
const mongoose = require('mongoose');
const User = require('../models/User');
const Product = require('../models/Product');
const Notification = require('../models/Notification');
const { CatalogQcDecision } = require('../models/catalogFoundation');
const {
  ModerationFlag: Flag,
  ModerationEvent: Event,
  ModerationWork: Work,
  ModerationGrant: Grant,
  ModerationEvidence: Evidence,
  ModerationSample: Sample,
  ModerationPhoto: Photo,
} = require('../models/marketplaceModeration');
const { runCatalogTransaction: transaction } = require('./catalogFoundationService');
const { canonicalHash, fail } = require('../utils/catalogSchemaRules');
const { policy, settings, blocks, audit, deadline, publish } = require('./moderationListing');
const { prepare, register, currentEvidence } = require('./moderationEvidence');
const metrics = require('./moderationMetrics');

const activeUser = () => ({
  isActive: true,
  isGuest: { $ne: true },
  $or: [{ suspendedUntil: null }, { suspendedUntil: { $lte: new Date() } }],
});
const seniorUsers = (sellerId, session) =>
  User.find({ ...activeUser(), role: 'admin', _id: { $ne: sellerId } })
    .select('_id')
    .session(session)
    .lean();
async function role(actor, session, write = false) {
  const criteria = { _id: actor, ...activeUser() };
  const account = await (
    write
      ? User.findOneAndUpdate(criteria, { $inc: { moderationWriteFence: 1 } }, { timestamps: false })
      : User.findOne(criteria)
  )
    .select('role')
    .session(session)
    .lean();
  if (account?.role === 'admin') return 'senior';
  const filter = { _id: actor, enabled: true };
  if (
    account &&
    (write
      ? await Grant.findOneAndUpdate(filter, { $inc: { fence: 1 } }, { session })
      : await Grant.exists(filter).session(session))
  )
    return 'junior';
  fail(403, 'Reviewer access required.');
}
function note(v) {
  if (typeof v !== 'string' || !v.trim() || v.length > 800) fail(400, 'Enter a reason of up to 800 characters.');
  return v.trim();
}
const same = (a, b) => String(a) === String(b);
async function staffCase(id, actor, session, write = false) {
  const tier = await role(actor, session, write);
  const flag = await Flag.findById(id).session(session);
  if (
    !flag ||
    same(flag.sellerId, actor) ||
    (tier === 'junior' && (flag.tier !== tier || (flag.assignedTo && !same(flag.assignedTo, actor))))
  )
    fail(404, 'Review unavailable.');
  return { flag, tier };
}
async function notify(f, message, session, staff = false) {
  const users = staff ? await seniorUsers(f.sellerId, session) : [{ _id: f.sellerId }];
  for (const { _id } of users) {
    // No staff identities or internal comments in seller-facing notifications.
    await new Notification({
      recipient: _id,
      sender: staff ? f.sellerId : _id,
      type: 'moderation',
      message: message + ' — ' + f.title,
      moderationPath: staff ? '/admin/moderation/' + f.id : '/seller/verification',
    }).save({ session });
  }
}
async function recordDecision(f, actor, action, reason, session, evidence) {
  const approved = action === 'approve';
  return new CatalogQcDecision({
    eventKey: 'marketplace:' + f.id + ':' + f.__v + ':' + action,
    scope: 'marketplace',
    subjectId: f.productId,
    revision: f.revision,
    policyVersion: f.policyReference,
    actorRef: String(actor),
    fingerprint: f.fingerprint,
    outcome: approved ? 'approved' : ['reject', 'changes'].includes(action) ? 'rejected' : 'required',
    reason,
    evidenceRef: evidence?.evidenceHash,
    storeAndPayoutConfirmed: approved,
    marketplaceReview: {
      flagId: f._id,
      action,
      snapshot: f.snapshot,
      answer: f.answer,
      proofId: f.proofId,
      evidenceId: evidence?._id,
      checks: evidence?.checks,
      eligibility: evidence?.eligibility,
      appealOf: f.appealOf,
      coverage: evidence?.coverage,
      verifiedOffers: evidence?.verifiedOffers,
    },
  }).save({ session });
}
async function assignable(f, actor, tier, body, session) {
  if (f.__v !== body.version || f.status === 'resolved') fail(409, 'Review changed. Reload before deciding.');
  if (f.policyReference !== policy || canonicalHash(f.snapshot) !== f.fingerprint)
    fail(409, 'Review snapshot changed.');
  if (f.appealOf) {
    const original = await Flag.findById(f.appealOf).session(session);
    if (same(original.resolvedBy, actor)) {
      const admins = await seniorUsers(f.sellerId, session);
      if (admins.some((u) => !same(u._id, actor))) fail(403, 'A different admin must decide this appeal.');
      if (['reject', 'changes', 'approve', 'verify'].includes(body.action)) note(body.exception);
      if (['reject', 'changes'].includes(body.action) && body.confirmed !== true)
        fail(409, 'Confirm a fresh review of the appeal and all offers.');
    }
  }
  if (tier === 'junior' && !f.assignedTo && !['claim', 'escalate'].includes(body.action))
    fail(409, 'Claim this case before reviewing.');
  if (
    f.assignedTo &&
    !same(f.assignedTo, actor) &&
    !(tier === 'senior' && ['claim', 'verify'].includes(body.action))
  )
    fail(409, 'Claim this case before reviewing.');
  if (f.status === 'awaiting_seller' && body.action !== 'escalate') fail(409, 'Awaiting a seller response.');
}
async function decide(id, actor, body) {
  const action = body.action;
  let registration;
  if (action === 'verify') {
    registration = await transaction(async (session) => {
      const { flag, tier } = await staffCase(id, actor, session);
      if (tier !== 'senior') fail(403, 'Admin confirmation required.');
      await assignable(flag, actor, tier, body, session);
      return prepare(flag, actor, body, session);
    });
    await register(registration);
  }
  return transaction(async (session) => {
    const { flag: f, tier } = await staffCase(id, actor, session, true);
    const work = await Work.findOne({ _id: f.productId, current: f._id, revision: f.revision }).session(session);
    if (!work) fail(409, 'Superseded review.');
    await assignable(f, actor, tier, body, session);
    const detail = {};
    if (f.appealOf && body.exception) detail.exception = note(body.exception);
    if (f.appealOf && ['approve', 'changes', 'reject'].includes(action))
      detail.freshReview = body.confirmed === true;
    if (action === 'claim') {
      f.assignedTo = actor;
      if (f.status !== 'hold') f.status = 'in_review';
    } else if (action === 'escalate') {
      if (f.tier === 'senior') fail(409, 'Already with senior review.');
      f.tier = 'senior';
      f.assignedTo = undefined;
      if (f.status !== 'awaiting_seller') f.status = 'escalated';
      await notify(f, 'Product review escalated', session, true);
    } else if (action === 'verify') {
      if (tier !== 'senior') fail(403, 'Admin confirmation required.');
      const entry = await Evidence.findOne({ flagId: f._id, evidenceHash: registration.evidenceHash }).session(
        session
      );
      if (!entry) fail(503, 'Evidence registration could not be confirmed.');
      f.evidenceId = entry._id;
      detail.evidenceId = entry._id;
      if (f.tier === 'junior' && (!f.assignedTo || same(f.assignedTo, actor))) {
        f.assignedTo = undefined;
        f.status = 'pending';
      }
    } else if (['request', 'hold', 'approve', 'changes', 'reject'].includes(action)) {
      const approve = action === 'approve';
      const reason = approve ? undefined : note(body.message);
      const code = approve ? undefined : note(body.reasonCode);
      const evidence = approve && (await currentEvidence(f, session));
      if (approve && (!evidence || blocks(f.snapshot).length || body.confirmed !== true))
        fail(409, 'Complete mandatory evidence and review checks first.');
      const decision = await recordDecision(f, actor, action, reason, session, evidence || undefined);
      Object.assign(detail, { reason, code, decisionId: decision._id });
      f.reasonCode = code;
      f.message = action === 'hold' ? undefined : reason;
      if (['hold', 'request'].includes(action)) {
        f.status = action === 'hold' ? 'hold' : 'awaiting_seller';
        f.evidenceId = undefined;
        if (action === 'request') await notify(f, 'Information requested', session);
      } else {
        if (approve) detail.listings = await publish(f, work, decision, evidence, session);
        f.status = 'resolved';
        f.outcome = action;
        f.resolvedAt = new Date();
        f.resolvedBy = actor;
        f.resolutionType = 'manual';
        f.assignedTo = actor;
        if (tier === 'junior' && randomInt(100) < (await settings(session)).samplePercent)
          await new Sample({ _id: f._id, reviewer: actor }).save({ session });
        await notify(
          f,
          (f.appealOf ? 'Appeal decided · ' : '') +
            { approve: 'Published', changes: 'Changes requested', reject: 'Rejected' }[action],
          session
        );
      }
    } else fail(400, 'Unknown action.');
    await f.save({ session });
    await audit(f, actor, action, detail, session);
    return { status: f.status, version: f.__v };
  });
}
async function sellerAction(id, actor, body, file) {
  let content;
  if (file) {
    const start = performance.now();
    if (body.action !== 'respond' || !['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype))
      fail(400, 'Use a JPEG, PNG or WebP photo.');
    try {
      const image = require('sharp')(file.buffer, { limitInputPixels: 16000000, failOn: 'warning' });
      const meta = await image.metadata();
      if (file.mimetype !== 'image/' + meta.format || meta.pages > 1) throw new Error();
      content = await image
        .rotate()
        .resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true })
        .jpeg()
        .toBuffer();
    } catch {
      fail(400, 'Photo could not be safely decoded.');
    } finally {
      metrics.record('photo decode', performance.now() - start, !content, content?.length);
    }
  }
  return transaction(async (session) => {
    const f = await Flag.findOne({ _id: id, sellerId: actor }).session(session);
    if (!f) fail(404, 'Listing unavailable.');
    const work = await Work.findOne({ _id: f.productId, current: f._id }).session(session);
    if (!work || Number(body.version) !== f.__v) fail(409, 'Reload the latest review.');
    if (body.action === 'appeal' && f.outcome === 'reject' && !f.appealOf) {
      const appeal = await new Flag({
        sellerId: actor,
        productId: f.productId,
        revision: f.revision,
        title: f.title,
        source: f.source,
        flagType: f.flagType,
        policyReference: policy,
        snapshot: f.snapshot,
        fingerprint: f.fingerprint,
        appealOf: f._id,
        appealReason: note(body.message),
        tier: 'senior',
        severity: 'high',
        status: 'pending',
        proofId: f.proofId,
        answer: f.answer,
        slaDeadline: await deadline('high', session),
      }).save({ session });
      work.current = appeal._id;
      await work.save({ session });
      await audit(appeal, actor, 'appeal', { original: f._id }, session);
      await notify(appeal, 'Appeal submitted', session, true);
      return { status: appeal.status };
    }
    if (body.action !== 'respond' || f.status !== 'awaiting_seller') fail(409, 'No open request.');
    if (content) {
      const photo = await new Photo({
        flagId: f._id,
        sellerId: actor,
        content,
        digest: createHash('sha256').update(content).digest('hex'),
      }).save({ session });
      f.proofId = photo._id;
    }
    f.answer = content && !body.message ? 'Photo supplied' : note(body.message);
    f.status = 'pending';
    f.slaDeadline = await deadline(f.severity, session);
    f.alerted = false;
    await f.save({ session });
    await audit(f, actor, 'respond', { proofId: f.proofId, answer: f.answer }, session);
    return { status: f.status };
  });
}
async function invalidate(productId, actor, reason, expectedId) {
  return transaction(async (session) => {
    const live = await Product.findOne({
      _id: productId,
      qcManaged: true,
      qcBlocked: { $ne: true },
      qcApproval: { $exists: true },
    }).session(session);
    if (!live) return;
    if (actor && !same(live.qcApproval, expectedId)) fail(409, 'Publication changed. Reload the review.');
    const original = await Flag.findById(live.qcApproval).session(session);
    if (actor && ((await role(actor, session, true)) !== 'senior' || same(actor, live.sellerId)))
      fail(403, 'Admin required.');
    if (!actor && live.qcValidUntil > new Date()) return;
    live.status = 'paused';
    live.qcBlocked = true;
    live.qcSellerPaused = undefined;
    await live.save({ session });
    const decision = await recordDecision(original, actor || 'expiry', 'revoke', note(reason), session);
    await audit(original, actor, 'revoke', { reason, decisionId: decision._id }, session);
    const work = await Work.findById(productId).session(session);
    if (work?.current && !same(work.current, original._id)) {
      const open = await Flag.findById(work.current).session(session);
      if (open && open.status !== 'resolved') {
        open.status = 'resolved';
        open.outcome = 'changes';
        open.resolvedAt = new Date();
        open.resolvedBy = actor || undefined;
        open.reasonCode = 'eligibility';
        open.message = 'Publication paused. Recheck the listing and submit a new revision.';
        open.evidenceId = undefined;
        const superseded = await recordDecision(open, actor || 'expiry', 'changes', open.message, session);
        await open.save({ session });
        await audit(open, actor, 'changes', { decisionId: superseded._id, reason: open.message }, session);
      }
    }
    await notify(original, 'Publication paused. Submit a new revision for review', session);
  });
}
// A voluntary pause retains the approved revision. A compliance or account
// hold clears the marker, so a seller can never undo it with this operation.
async function setPublication(id, sellerId, body) {
  const { status, approval, version } = body || {};
  if (!mongoose.isObjectIdOrHexString(id) || !mongoose.isObjectIdOrHexString(approval) ||
      !['active', 'paused'].includes(status) || !Number.isSafeInteger(version) || version < 0 ||
      Object.keys(body).some(key => !['status', 'approval', 'version'].includes(key)))
    fail(400, 'Use the current listing and choose Pause or Activate.');
  return transaction(async session => {
    const product = await Product.findOne({ _id: id, sellerId, qcManaged: true }).session(session).lean();
    if (!product) fail(404, 'Listing not found.');
    if (product.qcBlocked !== false || !(product.qcValidUntil > new Date()) ||
        !same(product.qcApproval, approval) || !['active', 'paused'].includes(product.status) ||
        (product.status === 'paused' && product.qcSellerPaused !== true))
      fail(409, 'Publication is on hold. Submit a revised listing for quality review.');
    if (product.status === status && product.__v === version + 1)
      return { status, version: product.__v };
    if (product.status === status || product.__v !== version) fail(409, 'Listing changed. Refresh and try again.');
    const work = await Work.findOne({ _id: id, sellerId, published: approval }).session(session).lean();
    if (!work || (work.current && !same(work.current, approval) &&
        await Flag.exists({ _id: work.current, status: { $ne: 'resolved' } }).session(session)))
      fail(409, 'Check the current review before changing publication.');
    const flag = await Flag.findOne({ _id: approval, productId: id, sellerId, status: 'resolved',
      outcome: 'approve', policyReference: policy }).session(session).lean();
    if (!flag) fail(409, 'Approval changed. Reload the listing.');
    if (status === 'active') {
      const proof = await currentEvidence(flag, session);
      if (!proof || canonicalHash(flag.snapshot) !== flag.fingerprint ||
          proof.validUntil.getTime() !== product.qcValidUntil.getTime())
        fail(409, 'Verification has changed. Submit a revised listing for quality review.');
      const rows = await require('./approvedInventory').inventoryRows(mongoose.connection.db, sellerId, [product],
        projection => ({ projection, session, maxTimeMS: 2500 }));
      if (!rows.some(row => row.valid) || rows.some(row => !row.valid && row.offer?.stock !== 0))
        fail(409, 'Check the approved price, available stock and delivery details before activating.');
    }
    await require('./offerCampaignPricing').checkPublication(product, session);
    const changed = await Product.updateOne({ _id: id, sellerId, qcApproval: approval, qcBlocked: false,
      qcValidUntil: { $gt: new Date() }, status: product.status, __v: version },
    { $set: { status, qcSellerPaused: status === 'paused' }, $inc: { __v: 1 } }, { session });
    if (changed.modifiedCount !== 1) fail(409, 'Publication changed. Reload the listing.');
    await Event.create([{ eventKey: [approval, 'visibility', version].join(':'), productId: id, flagId: approval,
      action: status === 'paused' ? 'seller_pause' : 'seller_resume', actor: sellerId, revision: flag.revision,
      policyReference: policy, fingerprint: flag.fingerprint }], { session });
    return { status, version: version + 1 };
  });
}

async function sweep() {
  await require('./moderationStorage').requireStorage();
  const now = new Date();
  const due = await Flag.find({
    status: { $in: ['pending', 'in_review', 'hold', 'escalated'] },
    slaDeadline: { $lte: now },
    alerted: { $ne: true },
  })
    .select('_id')
    .sort({ slaDeadline: 1 })
    .limit(50)
    .lean();
  for (const row of due)
    await transaction(async (session) => {
      const f = await Flag.findOne({
        _id: row._id,
        alerted: { $ne: true },
        slaDeadline: { $lte: now },
        status: { $nin: ['resolved', 'awaiting_seller'] },
      }).session(session);
      if (!f) return;
      if (f.tier === 'junior') {
        f.tier = 'senior';
        f.status = 'escalated';
        f.assignedTo = undefined;
      }
      f.alerted = true;
      await f.save({ session });
      await notify(f, 'Review overdue', session, true);
      await audit(f, null, 'overdue', {}, session);
    });
  const expired = await Product.find({ qcManaged: true, qcBlocked: false, qcValidUntil: { $lte: now } })
    .select('_id')
    .limit(50)
    .lean();
  for (const p of expired) await invalidate(p._id, null, 'Evidence expired');
  return { due: due.length, expired: expired.length };
}
module.exports = { staffCase, role, decide, sellerAction, note, sweep, invalidate, setPublication };
