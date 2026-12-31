// Campaign management is available to the development seller dashboard.
// Auction, funding, click and attribution transactions remain test-only.
const { createHash } = require('node:crypto');
const { ObjectId } = require('mongoose').mongo;
const { normalizeSearchTerm } = require('../utils/productSearchRank');
const { validId, validBid } = require('./adAuction');
const { simulationIndexes } = require('../utils/simulationIndexes');
const { isolated, eligibleScope, budgetDay, remaining } = require('./adPreview');

function requireThat(ok, status = 400, code = 'invalid_request') {
  if (!ok) throw Object.assign(new Error(code), { status, reason: code });
}

function fields(value, allowed) {
  requireThat(value && Object.getPrototypeOf(value) === Object.prototype &&
    Object.keys(value).every(key => allowed.includes(key)));
}

const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');

async function transaction(db, run) {
  requireThat(isolated(db), 403, 'simulation_disabled');
  return managementTransaction(db, run);
}

function checkManagementDatabase(db) {
  requireThat(isolated(db) || (process.env.NODE_ENV === 'development' &&
    db && db === require('mongoose').connection.db), 403, 'simulation_disabled');
}

// Read-only pages need a consistent point in time, without a write
// transaction or commit round trip. Campaign writes still use transactions.
async function managementSnapshot(db, read) {
  checkManagementDatabase(db);
  return db.client.withSession({ snapshot: true }, session => read(session, new Date()));
}

async function managementTransaction(db, run) {
  checkManagementDatabase(db);
  // Retry a unique-key race against a fresh snapshot. Every event has a
  // deterministic identity. Other failures escape without a partial commit.
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.client.withSession(session => session.withTransaction(
        () => run(session, new Date()),
        { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, maxCommitTimeMS: 2000 }
      ));
    } catch (err) {
      if (err.code !== 11000 || attempt >= 2) throw err;
    }
  }
}

async function setup(db) {
  requireThat(isolated(db), 403, 'simulation_disabled');
  const indexes = [
    ...simulationIndexes(),
    ['adSimActors', { expiresAt: 1 }, { expireAfterSeconds: 0 }],
    ['adSimClicks', { sellerId: 1, outcome: 1 }],
    ['adSimFlags', { status: 1, createdAt: 1 }],
  ];
  for (const [key, spec, options] of indexes) await db.collection(key).createIndex(spec, options);
}

function terms(input) {
  fields(input, ['name', 'placement', 'campaignType', 'scope', 'startsAt', 'endsAt', 'dailyBudgetPaise',
    'defaultBidPaise', 'keywords', 'pacing']);
  const { placement, campaignType, dailyBudgetPaise } = input;
  requireThat(['search', 'category_browse', 'pdp_banner', 'pdp_related'].includes(placement));
  requireThat(Number.isSafeInteger(dailyBudgetPaise) && dailyBudgetPaise >= 100);
  const date = s => {
    requireThat(typeof s === 'string' && Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s);
    return new Date(s);
  };
  const startsAt = date(input.startsAt), endsAt = date(input.endsAt);
  requireThat(startsAt < endsAt && Array.isArray(input.scope) && input.scope.length && input.scope.length <= 50);
  const seen = new Set();
  const scope = input.scope.map(item => {
    fields(item, ['productId', 'offerId', 'listingId']);
    const { productId, listingId, offerId } = item;
    requireThat(typeof productId === 'string' && /^[a-f0-9]{24}$/.test(productId) &&
      validId(offerId) && validId(listingId) && !seen.has(offerId));
    seen.add(offerId);
    return { productId: new ObjectId(productId), offerId, listingId };
  });
  const pacing = input.pacing === undefined ? 'standard' : input.pacing;
  requireThat(['standard', 'even'].includes(pacing));
  const config = { placement, campaignType, startsAt, endsAt, dailyBudgetPaise, scope, pacing };
  if (input.name !== undefined) {
    requireThat(typeof input.name === 'string' && input.name.trim() && input.name.length <= 80 &&
      !/[\p{Cc}\p{Cf}]/u.test(input.name));
    config.name = input.name.trim();
  }
  const fundedBid = n => validBid(n) && n <= dailyBudgetPaise;
  if (campaignType === 'automatic') {
    requireThat(fundedBid(input.defaultBidPaise) && input.keywords === undefined);
    return { ...config, defaultBidPaise: input.defaultBidPaise };
  }
  requireThat(campaignType === 'manual' && placement === 'search' && input.defaultBidPaise === undefined &&
    Array.isArray(input.keywords) && input.keywords.length && input.keywords.length <= 100);
  const keys = new Set();
  const keywords = input.keywords.map(row => {
    fields(row, ['term', 'bidPaise']);
    requireThat(typeof row.term === 'string' && row.term.length <= 120 && fundedBid(row.bidPaise));
    const term = normalizeSearchTerm(row.term);
    requireThat(term && !keys.has(term));
    keys.add(term);
    return { term, bidPaise: row.bidPaise };
  });
  return { ...config, keywords };
}

function publicCampaign(c, now) {
  const { _id, revision, status, startsAt, endsAt, placement, campaignType, dailyBudgetPaise,
    scope, defaultBidPaise, keywords } = c;
  const lowestBidPaise = campaignType === 'automatic' ? defaultBidPaise :
    Math.min(...(keywords || []).map(row => row.bidPaise));
  return { id: _id, name: c.name, revision, status, startsAt, endsAt, placement, campaignType, dailyBudgetPaise,
    lowestBidPaise: validBid(lowestBidPaise) ? lowestBidPaise : null,
    phase: status === 'ended' || endsAt <= now ? 'ended' : c.reviewHold ? 'review' :
      status === 'paused' ? 'paused' : startsAt > now ? 'scheduled' : 'active',
    scope, defaultBidPaise, keywords, pacing: c.pacing || 'standard',
    reviewHold: Boolean(c.reviewHold), remainingPaise: remaining(c, now) };
}

async function saveCampaign(db, sellerId, input, id) {
  const create = id === undefined;
  fields(input, create ? ['requestId', 'terms'] : ['revision', 'status', 'terms']);
  if (create) requireThat(validId(input.requestId));
  else requireThat(validId(id) && Number.isSafeInteger(input.revision) && input.revision > 0 &&
    ['active', 'paused', 'ended'].includes(input.status));
  const campaignId = create ? digest([sellerId, input.requestId]) : id;
  const config = create || input.terms !== undefined ? terms(input.terms) : null;
  return managementTransaction(db, async (session, now) => {
    const collection = db.collection('adPreviewCampaigns');
    const prior = await collection.findOne({ _id: campaignId, sellerId }, { session });
    if (create && prior) {
      requireThat(prior.initialHash === digest(config), 409, 'request_conflict');
      return publicCampaign(prior, now);
    }
    if (!create) {
      requireThat(prior, 404, 'campaign_missing');
      requireThat(prior.revision === input.revision && prior.status !== 'ended' &&
        (prior.endsAt > now || input.status === 'ended'), 409, 'revision_conflict');
    }
    const next = { ...prior, ...config, _id: campaignId, sellerId, calendar: 'IST',
      revision: (prior?.revision || 0) + 1, status: create ? 'paused' : input.status, updatedAt: now };
    if (create) Object.assign(next, { initialHash: digest(config), createdAt: now, spentPaise: 0, ...budgetDay(now) });
    if (prior && now >= prior.budgetUntil) Object.assign(next, budgetDay(now), { spentPaise: 0 });
    if (next.campaignType === 'automatic') delete next.keywords;
    else delete next.defaultBidPaise;
    if (config || next.status === 'active') {
      requireThat(!next.reviewHold && next.endsAt > now, 409, 'held_or_expired');
      requireThat(await eligibleScope(db, session, sellerId, next.scope, now), 403, 'ineligible');
      requireThat(now >= next.budgetUntil || next.dailyBudgetPaise >= next.spentPaise, 409, 'below_spend');
    }
    if (create) await collection.insertOne(next, { session });
    else {
      const saved = await collection.replaceOne({ _id: campaignId, sellerId, revision: prior.revision }, next, { session });
      requireThat(saved.matchedCount === 1, 409, 'revision_conflict');
    }
    await db.collection('adSimHistory').insertOne({
      campaignId, sellerId, revision: next.revision, at: now, snapshot: publicCampaign(next, now),
    }, { session });
    return publicCampaign(next, now);
  });
}

async function campaignPage(db, sellerId, after) {
  requireThat(after === undefined || validId(after));
  return managementSnapshot(db, async (session, now) => {
    const query = { sellerId, ...(after && { _id: { $gt: after } }) };
    const campaigns = await db.collection('adPreviewCampaigns').find(query, { session, maxTimeMS: 1000 })
      .sort({ _id: 1 }).limit(51).toArray();
    return { items: campaigns.slice(0, 50).map(c => publicCampaign(c, now)),
      after: campaigns.length > 50 ? campaigns[49]._id : null };
  });
}

async function listCampaigns(db, sellerId, after) {
  return (await campaignPage(db, sellerId, after)).items;
}

module.exports = { requireThat, fields, transaction, managementTransaction, managementSnapshot, setup, saveCampaign, listCampaigns, campaignPage };
