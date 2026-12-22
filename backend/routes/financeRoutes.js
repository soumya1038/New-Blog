const router = require('express').Router();
const { createHash } = require('node:crypto');
const { financeAdminAuth } = require('../middleware/auth');
const { encrypt, decrypt } = require('../utils/encryption');
const { Report, scopes, closeFinding, recheck } = require('../services/offerReconciliation');
const provider = require('../services/offerProviderCheck');
const Order = require('../models/Order');
const { createRedisBackedRateLimiter, getUserOrIpRateLimitKey } = require('../utils/rateLimiterFactory');
const limiter = createRedisBackedRateLimiter({ windowMs: 60000, max: 20, prefix: 'finance-provider',
  keyGenerator: getUserOrIpRateLimitKey, message: 'Please retry later.' });
const { Review } = require('../models/OfferReconciliation');
const mongoose = require('mongoose');
const { requireSensitiveActionToken, requireTwoFactorForAction } = require('../utils/twoFactor');
const verify = [requireSensitiveActionToken('review_finance'), requireTwoFactorForAction('review_finance')];
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);
const stale = res => res.status(409).json({ message: 'This case changed. Refresh and review it again.' });
const allScopes = [...scopes, 'payment', 'transfer', 'event'];
const tag = value => createHash('sha256').update(String(value)).digest('hex').slice(0, 12);
const wrap = id => Buffer.from(encrypt('finance/' + id)).toString('base64url');
function unwrap(token) {
  if (typeof token !== 'string' || !/^[\w-]{50,400}$/.test(token)) return null;
  const text = Buffer.from(token, 'base64url').toString();
  if (!text.startsWith('enc:v2:')) return null;
  try {
    const decoded = decrypt(text);
    if (!/^finance\/(?:[a-z]+:[a-f0-9]{24}|event:[a-f0-9]{64})$/.test(decoded)) return null;
    return decoded.slice(8);
  } catch { return null; }
}
const handle = fn => async (req, res) => {
  try { await fn(req, res); } catch (error) {
    console.error('[finance] Request failed', { code: Number(error.code) || 0 });
    res.status(503).json({ message: 'The review service is unavailable. Retry shortly.' });
  }
};
const bad = res => res.status(400).json({ message: 'Invalid review request.' });
const summary = (row, actor) => ({
  id: wrap(row._id), reference: tag(row._id), scope: row.scope, issues: row.issues,
  state: !row.open ? 'resolved' : row.reviewer ? 'reviewing' : row.escalated ? 'escalated' : 'open',
  mine: String(row.reviewer) === String(actor), revision: row.revision || 0,
  checkedAt: row.checkedAt, firstSeenAt: row.firstSeenAt, resolvedAt: row.resolvedAt,
});
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); }, financeAdminAuth);
router.get('/operations', (req, res) => {
  const state = require('../jobs/financialMonitor').snapshot();
  if (!state) return res.status(404).end();
  res.status(state.ready ? 200 : 503).json(state);
});
async function readPage(filter) {
  // One pool checkout for all three indexed reads. Keep the limit before
  // the unions so an empty page still gets an exact total and worker status.
  const coll = Report.collection.name;
  const records = await Report.aggregate([
    { $match: filter }, { $sort: { _id: 1 } }, { $limit: 21 },
    { $project: { scope: 1, issues: 1, open: 1, reviewer: 1, escalated: 1, revision: 1,
      checkedAt: 1, firstSeenAt: 1, resolvedAt: 1 } },
    { $unionWith: { coll, pipeline: [{ $match: { open: true } }, { $count: 'total' }] } },
    { $unionWith: { coll, pipeline: [
      { $match: { _id: { $in: scopes.map(key => 'cursor:' + key) } } },
      { $project: { scope: 1, after: 1, checkedAt: 1, lastCompletedAt: 1 } },
    ] } },
  ]).option({ maxTimeMS: 3000 });
  const open = records.find(row => row.total !== undefined)?.total ?? 0;
  const rows = records.filter(row => row.open !== undefined).sort((a, b) => a._id < b._id ? -1 : a._id > b._id ? 1 : 0);
  const cursors = records.filter(row => row._id?.startsWith('cursor:'));
  return { open, cases: rows.slice(0, 20).map(row => ({ reviewer: row.reviewer, item: summary(row, null) })),
    next: rows.length > 20 ? wrap(rows[19]._id) : null,
    scans: scopes.map(scope => {
      const row = cursors.find(r => r.scope === scope);
      return { scope, complete: Boolean(row?.lastCompletedAt), lastCompletedAt: row?.lastCompletedAt,
        inProgress: Boolean(row?.after), checkedAt: row?.checkedAt };
    }),
  };
}

// Share only first-page requests received before the query starts. No cached
// results, no shared authentication, and no unbounded per-cursor keys.
const waiting = new Map();
function loadPage(filter, cursor) {
  if (cursor) return readPage(filter);
  const key = JSON.stringify(filter);
  if (!waiting.has(key)) {
    waiting.set(key, new Promise(resolve => setImmediate(() => {
      waiting.delete(key);
      resolve(readPage(filter));
    })));
  }
  return waiting.get(key);
}
router.get('/', handle(async (req, res) => {
  const { scope, state = 'open', after } = req.query;
  if ((scope !== undefined && !allScopes.includes(scope)) || !['open', 'resolved'].includes(state)) return bad(res);
  const cursor = after && unwrap(after);
  if (after !== undefined && !cursor) return bad(res);
  const filter = { open: state === 'open', ...(scope && { scope }), ...(cursor && { _id: { $gt: cursor } }) };
  const { cases, ...page } = await loadPage(filter, cursor);
  res.json({ ...page, providerEnabled: provider.enabled(),
    cases: cases.map(({ reviewer, item }) => ({ ...item, mine: String(reviewer) === String(req.user._id) })) });
}));
router.get('/:token', handle(async (req, res) => {
  const report = unwrap(req.params.token);
  if (!report) return bad(res);
  const row = await Report.findById(report).lean().maxTimeMS(3000);
  if (!row) return res.status(404).json({ message: 'Case unavailable.' });
  const history = await Review.find({ report }).sort({ _id: -1 }).limit(20).lean().maxTimeMS(3000);
  const id = report.split(':')[1];
  let lookup;
  if (['order', 'payment'].includes(row.scope)) {
    const order = await Order.findById(id).select('orderNumber').lean().maxTimeMS(3000);
    if (order) lookup = { target: 'payment', reference: order.orderNumber };
  } else if (['payout', 'transfer'].includes(row.scope)) {
    lookup = { target: 'transfer', reference: id };
  }
  const recovery = row.scope === 'event' ? await require('../models/FinancialEvent').findById(id)
    .select('lane attempts dueAt finishedAt -_id').lean().maxTimeMS(3000) : undefined;
  res.json({ finding: summary(row, req.user._id), lookup, recovery, amounts: row.amounts || [], events: history.map(event => ({
    action: event.action, outcome: event.outcome, at: event.at,
    reviewer: String(event.actor) === String(req.user._id) ? 'You' : 'Admin ' + tag(event.actor),
  })) });
}));

router.post('/provider', ...verify, limiter, handle(async (req, res) => {
  const { target, reference, requestId } = req.body || {};
  if (!uuid(requestId) || typeof reference !== 'string' || !(target === 'payment'
    ? /^LEK-\d{4}-\d{4,12}$/.test(reference) : target === 'transfer' && /^[a-f0-9]{24}$/.test(reference))) return bad(res);
  try {
    res.json(await provider.checkProvider({ target, reference, requestId, actor: req.user._id }));
  } catch (error) {
    if (error.reviewConflict) return res.status(409).json({ message: error.message });
    throw error;
  }
}));
router.post('/:token', ...verify, handle(async (req, res) => {
  const report = unwrap(req.params.token);
  const { requestId, action, revision } = req.body || {};
  if (!report || !uuid(requestId) || !['claim', 'escalate', 'recheck'].includes(action) ||
      !Number.isSafeInteger(revision) || revision < 0) return bad(res);
  const actor = req.user._id;
  const result = await mongoose.connection.transaction(async session => {
    const previous = await Review.findOne({ actor, requestId }).session(session).lean();
    const row = await Report.findById(report).session(session).lean();
    if (!row) return null;
    if (previous) {
      return previous.action === action && previous.report === report && previous.revision === revision
        ? { finding: summary(row, actor), reused: true } : null;
    }
    if (!row.open || (row.revision || 0) !== revision) return null;
    const at = new Date();
    let update, outcome, evidence = row;
    if (action === 'claim') {
      if (row.reviewer) return null;
      update = { $set: { reviewer: actor }, $inc: { revision: 1 } };
      outcome = 'reviewing';
    } else if (action === 'escalate') {
      if (String(row.reviewer) !== String(actor)) return null;
      update = { $set: { escalated: true }, $unset: { reviewer: '', alertedAt: '' }, $inc: { revision: 1 } };
      outcome = 'escalated';
    } else {
      if (!scopes.includes(row.scope)) return null;
      evidence = await recheck(row, session);
      update = evidence.issues.length ? { $set: { ...evidence, checkedAt: at }, $inc: { revision: 1 } } : closeFinding(at);
      outcome = evidence.issues.length ? 'mismatch' : 'resolved';
    }
    const changed = await Report.findByIdAndUpdate(report, update, { session, returnDocument: 'after' }).lean();
    await Review.create([{ actor, requestId, action, outcome, report, revision,
      issues: evidence.issues, amounts: evidence.amounts, at }], { session });
    return { finding: summary(changed, actor) };
  }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
  if (!result) return stale(res);
  res.json(result);
}));
module.exports = router;
