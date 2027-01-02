// Read-only auction. Quotes stay isolated. Only the development storefront
// can request the separate, allowlisted product card projection.
const { ObjectId, BSON } = require('mongoose').mongo;
const { normalizeSearchTerm, prepareProduct, prepareSearch, preparedRank } = require('../utils/productSearchRank');
const { auction, rankCandidates, validId, validBid } = require('./adAuction');
const { policy } = require('./moderationListing');
const { OFFER_PINCODE } = require('../utils/catalogQcPolicy');

const LIMIT = 1000;
const DEADLINE_MS = 250;
// A product request waits on two separate placement results. The cap on
// distinct pending auctions stays at eight, regardless of shared waiters.
const MAX_SHARED_WAITERS = 96;
// A large group of identical cards is already worth a snapshot. Leave
// headroom for paired PDP requests while the current turn finishes.
const FULL_PAGE_BATCH = 64;
const waiting = new WeakMap();
const timing = require('node:diagnostics_channel').channel('lekhon.adPreview.timing');
const pendingMetrics = new WeakMap();

// Cursor time includes the driver and network. Read commands in a snapshot
// run sequentially. Never publish search terms, IDs or campaign information.
function fetchRows(cursor, signal) {
  const metrics = pendingMetrics.get(signal);
  if (!metrics) return cursor.toArray();
  const start = performance.now();
  return cursor.toArray().finally(() => { metrics.cursorMs += performance.now() - start; });
}
const indicesByRows = new WeakMap();
const normalized = new WeakMap();

function index(rows) {
  if (indicesByRows.has(rows)) return indicesByRows.get(rows);
  const result = new Map();
  for (const row of rows) result.set(String(row._id), row);
  indicesByRows.set(rows, result);
  return result;
}
const same = (a, b) => a instanceof ObjectId && b instanceof ObjectId && a.equals(b);
const term = value => typeof value === 'string' && value.length <= 120 ? normalizeSearchTerm(value) : '';
// Match the catalogue's first meaningful category. A generic fallback or
// arbitrary secondary tag must not target an unrelated sponsored placement.
const placementCategory = product => Array.isArray(product?.category)
  ? term(product.category.slice(0, 8).find(c => term(c) && term(c) !== 'other')) : '';
const active = { status: 'active', currency: 'INR', type: 'physical', qcManaged: true, qcBlocked: false,
  qcApproval: { $type: 'objectId' } };

function validContext(ctx) {
  if (!ctx || !Number.isInteger(ctx.slots) || ctx.slots < 1 || ctx.slots > 10 ||
      typeof ctx.placement !== 'string') return false;
  const field = new Map([['search', 'query'], ['category_browse', 'category'],
    ['pdp_related', 'productId'], ['pdp_banner', 'productId']]).get(ctx.placement);
  if (!field || Object.keys(ctx).some(key => !['placement', 'slots', field].includes(key))) return false;
  if (field !== 'productId') return Boolean(term(ctx[field]));
  return (ctx.placement !== 'pdp_banner' || ctx.slots === 1) &&
    typeof ctx.productId === 'string' && /^[0-9a-f]{24}$/.test(ctx.productId);
}

const { budgetDay, remaining, spendable } = require('./adDeliveryPolicy');

function campaignBids(c, contexts, searches, now) {
  if (c.status !== 'active' ||
      ![c.startsAt, c.endsAt, c.budgetFrom, c.budgetUntil].every(d => d instanceof Date) ||
      !remaining(c, now) || c.reviewHold) return;
  if (c.campaignType === 'automatic') {
    if (!validBid(c.defaultBidPaise)) return;
    return contexts.map(ctx => ctx.placement === c.placement ? c.defaultBidPaise : undefined);
  }
  if (c.campaignType !== 'manual' || c.placement !== 'search' || !searches ||
      !Array.isArray(c.keywords) || c.keywords.length > 100) return;
  // Validate all keywords once per campaign in this snapshot, including
  // duplicates outside the current set of searches.
  const bids = new Map();
  for (const row of c.keywords) {
    const key = term(row?.term);
    if (!key || bids.has(key) || !validBid(row.bidPaise)) return;
    bids.set(key, row.bidPaise);
  }
  return searches.map(search => bids.get(search.term));
}

// Fresh snapshot on every auction. Keep one previous encoding per collection
// purely to skip BSON parsing when every byte still matches. Private to this
// reader: callers receive projected primitives, never the decoded documents.
const previous = new WeakMap();
const MAX_BYTES = 1024 * 1024;

function decode(db, name, rows) {
  let cache = previous.get(db);
  if (!cache) previous.set(db, cache = new Map());
  if (!rows.length || !Buffer.isBuffer(rows[0])) {
    cache.delete(name);
    return rows;
  }
  const prior = cache.get(name);
  if (prior?.raw.length === rows.length && rows.every((row, i) => row.equals(prior.raw[i]))) {
    return prior.docs;
  }
  const docs = rows.map((row, i) => prior?.raw[i]?.equals(row) ? prior.docs[i] : BSON.deserialize(row));
  if (rows.reduce((bytes, row) => bytes + row.length, 0) <= MAX_BYTES) {
    // Copy slices so a small row cannot keep an entire wire response alive.
    cache.set(name, { raw: rows.map(row => Buffer.from(row)), docs });
  } else cache.delete(name);
  return docs;
}

async function readCampaigns(db, placements, now, session, signal) {
  signal.throwIfAborted();
  return decode(db, 'adPreviewCampaigns', await fetchRows(db.collection('adPreviewCampaigns').find({
    placement: placements.length > 1 ? { $in: placements } : placements[0],
    status: 'active', startsAt: { $lte: now }, endsAt: { $gt: now },
  }, { session, signal, raw: true, maxTimeMS: 200, batchSize: LIMIT + 1,
    projection: { sellerId: 1, revision: 1, status: 1, placement: 1, startsAt: 1, endsAt: 1,
      budgetFrom: 1, budgetUntil: 1, calendar: 1, pacing: 1, dailyBudgetPaise: 1, spentPaise: 1,
      reviewHold: 1, campaignType: 1, defaultBidPaise: 1, keywords: 1, scope: 1 },
  }).limit(LIMIT + 1), signal));
}

async function select(db, requests, session, signal, cards, inventory) {
  // Same normalized search in this snapshot needs one candidate scan. Keep
  // enough competitors for the largest requested slot count. Nothing survives
  // the snapshot. Each request still receives its own auction and quotes.
  const contexts = [];
  const positions = new Map();
  const indices = requests.map(ctx => {
    const key = ctx.placement + ':' + term(ctx.query);
    if (!positions.has(key)) {
      positions.set(key, contexts.length);
      contexts.push({ ...ctx });
    }
    const i = positions.get(key);
    contexts[i].slots = Math.max(contexts[i].slots, ctx.slots);
    return i;
  });
  const [context] = contexts;
  const placements = [...new Set(contexts.map(ctx => ctx.placement))];
  const combined = placements.length > 1;
  const skip = status => requests.map(() => ({ status, sponsored: [] }));
  // Keep each placement's full candidate limit and price setters if the
  // combined read would truncate them. Use the same session sequentially.
  async function overflow() {
    if (!combined) return skip('capacity');
    const results = new Map();
    for (const placement of placements) {
      const group = requests.filter(ctx => ctx.placement === placement);
      results.set(placement, await select(db, group, session, signal, cards));
    }
    return requests.map(ctx => results.get(ctx.placement).shift());
  }
  const now = inventory?.now ?? new Date();
  const read = (name, filter, projection) => {
    signal.throwIfAborted();
    const raw = (name === 'products' || name === 'adPreviewSellers') && filter._id?.$in?.length >= 128;
    const data = fetchRows(db.collection(name)
      .find(filter, { session, signal, projection, raw, maxTimeMS: 200, batchSize: LIMIT + 1 }).limit(LIMIT + 1), signal);
    return raw ? data.then(rows => decode(db, name, rows)) : data;
  };
  const byId = async (name, ids, fields, filter = {}) => index(await read(name, { ...filter, _id: { $in: ids } }, fields));
  const visible = { ...active, qcValidUntil: { $gt: now } };
  const campaigns = inventory?.campaigns ?? await readCampaigns(db, placements, now, session, signal);
  if (campaigns.length > LIMIT) return overflow();

  const searches = context.placement === 'search' && contexts.map(ctx => prepareSearch(ctx.query));
  const entries = [];
  for (const campaign of campaigns) {
    const prices = campaignBids(campaign, contexts, searches, now);
    if (!prices?.some(validBid) || !(campaign.sellerId instanceof ObjectId) ||
        !Array.isArray(campaign.scope) || !campaign.scope.length || campaign.scope.length > 50) continue;
    const remainingPaise = spendable(campaign, now);
    for (const item of campaign.scope) {
      if (item?.productId instanceof ObjectId && validId(item.offerId) && validId(item.listingId)) {
        entries.push({ campaign, item, prices, remainingPaise });
      }
    }
    if (entries.length > LIMIT) return overflow();
  }

  if (!entries.length) return skip('empty');
  let category = term(context.category);
  if (context.productId) {
    const [viewed] = await read('products', { ...visible, _id: new ObjectId(context.productId) }, { category: 1 });
    category = placementCategory(viewed);
    if (!category) return skip('empty');
  }
  // Keep overflow detection above independent of wallet state. Discard a
  // row only when it cannot fund ANY bid, including a losing price setter.
  const sellers = [...new Set(entries.map(e => e.campaign.sellerId))];
  const evidence = await byId('adPreviewSellers', sellers, evidenceFields);
  const credits = require('./lekhorin').enabled(db);
  const wallets = credits && await byId('lekhorinWallets', sellers, { availablePaise: 1, paused: 1 });
  const missing = credits && sellers.filter(id => !evidence.has(String(id)) && wallets.has(String(id)));
  const reviewed = new Map();
  if (missing?.length) {
    const apps = await read('sellerapplications', { userId: { $in: missing }, status: 'approved',
      advertisingReviewId: { $type: 'objectId' } }, applicationFields);
    for (const app of apps) reviewed.set(String(app.userId), app._id);
  }
  const funded = [];
  for (const entry of entries) {
    const sellerId = String(entry.campaign.sellerId);
    let seller = evidence.get(sellerId);
    if (credits) {
      const wallet = wallets.get(sellerId);
      if (!wallet || wallet.paused !== false) continue;
      // Review-only sellers still have to pass the actual signed-off review
      // below. Use minimum ranking weight, never manufacture verification.
      if (!seller && reviewed.has(sellerId)) seller = { _id: entry.campaign.sellerId,
        applicationId: reviewed.get(sellerId), reviewOnly: true, trustScore: 1 };
      if (!seller) continue;
      seller = { ...seller, availablePaise: wallet.availablePaise };
    }
    if (!Number.isSafeInteger(seller?.availablePaise)) continue;
    const available = Math.min(seller.availablePaise, entry.remainingPaise);
    if (entry.prices.some(bid => bid <= available)) funded.push({ ...entry, sellerId, seller });
  }
  if (!funded.length) return skip('empty');
  const products = await byId('products', funded.map(e => e.item.productId), {
    title: 1, slug: 1, category: 1, tags: 1, description: 1, price: 1, sellerId: 1,
    qcApproval: 1, qcValidUntil: 1, 'physical.stock': 1, 'physical.minimumOrderQuantity': 1, 'variantListings.id': 1,
    'variantListings.active': 1, 'variantListings.price': 1, 'variantListings.stock': 1,
  }, visible);
  // A lower-ranked row can only affect price if we have not yet found
  // slots + 1 distinct verified sellers. Expand to the full tail if required.
  const candidates = contexts.map(() => []);
  for (const { campaign: c, item, prices, sellerId, seller, remainingPaise } of funded) {
    const product = products.get(String(item.productId));
    if (!product || !same(product.sellerId, c.sellerId) ||
        (context.productId && context.productId === String(product._id))) continue;
    if (searches && !normalized.has(product)) normalized.set(product, prepareProduct(product));
    const searchable = searches && normalized.get(product);
    for (let i = 0; i < contexts.length; i++) {
      if (!validBid(prices[i])) continue;
      const relevance = searches ? preparedRank(searchable, searches[i])
        : placementCategory(product) === category ? 100 : 0;
      if (!relevance) continue;
      candidates[i].push({ sellerId, campaignId: c._id, revision: c.revision, offerId: item.offerId,
        listingId: item.listingId, trust: seller.trustScore, availablePaise: seller.availablePaise,
        remainingPaise, bidPaise: prices[i], relevance, product, seller });
    }
  }
  const ranked = candidates.map(rankCandidates);
  const checked = contexts.map(() => []);
  const verified = cards ? new Map() : null;
  // Expand geometrically only for auctions still missing a price setter.
  // Every page uses the original snapshot, including the last losing bid.
  for (let start = 0, end = 16; start < LIMIT; start = end, end = Math.min(LIMIT, end * 3)) {
    const groups = ranked.map((rows, i) =>
      new Set(checked[i].map(b => b.sellerId)).size > contexts[i].slots ? [] : rows.slice(start, end));
    const batch = groups.flat();
    if (!batch.length) break;
    const allowed = await checkRows(byId, batch, now, verified);
    groups.forEach((rows, i) => checked[i].push(...rows.filter(allowed)));
  }

  const results = requests.map((ctx, requestIndex) => {
    const i = indices[requestIndex];
    const quotes = auction(checked[i], ctx.slots);
    const sponsored = quotes.map(({ offerId, listingId }) => ({
      label: 'Sponsored', placement: ctx.placement,
      productId: String(checked[i].find(b => b.offerId === offerId).product._id), offerId, listingId,
    }));
    return { status: sponsored.length ? 'ok' : 'empty', sponsored, quotes };
  });
  if (!cards) return results;
  // Fetch media for winners only and keep it in the eligibility snapshot.
  const ids = new Set(results.flatMap(result => result.sponsored.map(slot => slot.productId)));
  if (!ids.size) return results;
  const media = await byId('products', Array.from(ids, id => new ObjectId(id)), {
    thumbnail: 1, 'variantListings.id': 1, 'variantListings.images': 1, 'variantListings.title': 1,
  });
  return results.map(result => {
    const priced = [];
    const sponsored = result.sponsored.flatMap((slot, i) => {
      const item = verified.get(slot.offerId);
      const product = products.get(slot.productId);
      const images = media.get(slot.productId);
      if (!item || item.listingId !== slot.listingId || !images || !product ||
          typeof product.title !== 'string' || !product.title.trim() ||
          typeof product.slug !== 'string' || product.slug.length > 220 ||
          !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(product.slug)) return [];
      const variant = images.variantListings?.find(v => v.id === item.variantId);
      if (item.variantId !== null && !variant) return [];
      const image = variant?.images?.[0] || images.thumbnail;
      priced.push({ ...result.quotes[i], productId: slot.productId });
      return [{ label: 'Sponsored', placement: slot.placement, slug: product.slug,
        title: (variant?.title || product.title).slice(0, 200), variantId: item.variantId,
        pricePaise: item.pricePaise,
        thumbnail: typeof image === 'string' && image.length <= 2048 &&
          /^https:\/\/res\.cloudinary\.com\//.test(image) ? image : '' }];
    });
    return { status: sponsored.length ? 'ok' : 'empty', sponsored, priced };
  });
}

const evidenceFields = { kycVerified: 1, gstVerified: 1, trustScore: 1, applicationId: 1,
  attemptNumber: 1, availablePaise: 1, validUntil: 1, paused: 1 };
const accountFields = { isActive: 1, isSeller: 1, isVerified: 1, isGuest: 1, suspendedUntil: 1 };

const applicationFields = { status: 1, attemptNumber: 1, userId: 1, advertisingReviewId: 1 };
const reviewFields = { applicationId: 1, userId: 1, reviewerId: 1, action: 1, confirmed: 1, attemptNumber: 1,
  'snapshot.validUntil': 1, 'snapshot.kyc': 1, 'snapshot.gst': 1, 'snapshot.trust': 1 };

function sellerChecks(user, app, seller, now, review) {
  const account = user?.isActive === true && user.isSeller === true && user.isVerified === true && !user.isGuest &&
    (user.suspendedUntil == null || (user.suspendedUntil instanceof Date && user.suspendedUntil <= now));
  // A legacy approval still describes the store. Never assume an attempt
  // number when matching separate, time-limited advertising evidence.
  const application = app?.status === 'approved' && same(app.userId, user?._id);
  const reviewed = application && Number.isSafeInteger(app.attemptNumber) && app.attemptNumber > 0;
  let reviewReason = null;
  let verifiedWithoutWallet = false;
  if (reviewed && app.advertisingReviewId != null) {
    if (!same(review?._id, app.advertisingReviewId) || !same(app._id, review.applicationId) ||
        !same(user._id, review.userId) || !(review.reviewerId instanceof ObjectId) ||
        same(review.reviewerId, user._id) || review.confirmed !== true)
      reviewReason = 'advertising_review_required';
    else if (review.attemptNumber !== app.attemptNumber) reviewReason = 'approval_changed';
    else if (review.action === 'advertising_revoked') reviewReason = 'clearance_revoked';
    else if (review.action !== 'advertising_approved' || review.snapshot?.kyc !== true ||
        review.snapshot.gst !== true || review.snapshot.trust !== true) reviewReason = 'advertising_review_required';
    else if (!(review.snapshot.validUntil instanceof Date && review.snapshot.validUntil > now))
      reviewReason = 'clearance_expired';
    // A verified seller can prepare campaigns without a wallet. Never manufacture
    // a ranking score, restore a pause or grant funds from a review.
    else if (!seller) verifiedWithoutWallet = true;
  }
  const linked = reviewed && !reviewReason &&
    same(seller?._id, user._id) && same(app._id, seller.applicationId) &&
    seller.attemptNumber === app.attemptNumber;
  const current = linked && seller.validUntil instanceof Date && seller.validUntil > now;
  const kyc = verifiedWithoutWallet || (current && seller.kycVerified === true);
  const gst = verifiedWithoutWallet || (current && seller.gstVerified === true);
  const paused = seller?.paused !== undefined && seller.paused !== false;
  const trust = verifiedWithoutWallet || (current && !paused && Number.isInteger(seller.trustScore) &&
    seller.trustScore > 0 && seller.trustScore <= 100);
  // Return only a reason code. Keep the evidence identifiers and trust score private.
  let reason = !account ? 'account_ineligible' : !application ? 'seller_approval_required'
    : !reviewed ? 'approval_unlinked' : reviewReason;
  if (!reason && !verifiedWithoutWallet) {
    reason = !seller ? 'advertising_review_required' : !linked ? 'approval_changed'
      : !current ? 'clearance_expired' : paused ? 'clearance_paused'
      : !kyc ? 'kyc_required' : !gst ? 'gst_required' : !trust ? 'trust_required' : null;
  }
  return { account, application, kyc, gst, trust, eligible: reason === null, reason };
}

// Settings, campaign edits and auctions must agree on the same published terms.
// Check coverage in MongoDB without pulling private destinations into the response.
const qc = {
  decision: { status: 'resolved', outcome: 'approve', policyReference: policy },
  flagFields: {
    sellerId: 1, productId: 1, revision: 1, fingerprint: 1, 'snapshot.identities': 1,
    'snapshot.product.physical.minimumOrderQuantity': 1,
    'snapshot.compilation.listing.offers.variantId': 1, 'snapshot.compilation.listing.offers.sellingPricePaise': 1,
    'snapshot.compilation.listing.offers.floorPricePaise': 1,
  },
  offerFields: { sellerId: 1, productId: 1, variantId: 1, stock: 1, sellingPricePaise: 1, floorPricePaise: 1 },
  publication: {
    'approval.source': 'marketplace_qc', 'approval.policyVersion': policy, 'approval.decisionId': { $type: 'objectId' },
    'verifiedDelivery.scope': 'domestic_only', 'verifiedDelivery.destinationPincodes': { $elemMatch: { $regex: OFFER_PINCODE } },
  },
  listingFields: { offerId: 1, version: 1, 'approval.fingerprint': 1 },
};

async function checkRows(byId, rows, now, verified, unfundedApp) {
  const users = await byId('users', rows.map(r => r.seller._id), accountFields);
  const apps = unfundedApp ? index([unfundedApp]) : await byId('sellerapplications',
    rows.map(r => r.seller.applicationId).filter(id => id instanceof ObjectId), applicationFields);
  const decisions = [...apps.values()].map(a => a.advertisingReviewId).filter(id => id instanceof ObjectId);
  const reviews = decisions.length && await byId('sellerapplicationreviewevents', decisions, reviewFields);
  const flags = await byId('moderationflags', rows.map(r => r.product.qcApproval), qc.flagFields, qc.decision);
  const offers = await byId('catalogoffers', rows.map(r => r.offerId),
    qc.offerFields, { currency: 'INR', stock: { $gt: 0 } });
  const listings = await byId('cataloglistings', rows.map(r => r.listingId), qc.listingFields, qc.publication);

  return ({ product, seller, offerId, listingId }) => {
    const user = users.get(String(seller._id));
    const app = apps.get(String(seller.applicationId));
    const flag = flags.get(String(product.qcApproval));
    const offer = offers.get(offerId);
    const review = reviews && reviews.get(String(app?.advertisingReviewId));
    if (!sellerChecks(user, app, unfundedApp || seller.reviewOnly ? null : seller, now, review).eligible || !same(product.sellerId, seller._id) ||
        !approved(product, flag, offer, listings.get(listingId))) return false;
    if (verified) {
      const variant = flag.snapshot.identities.variants.find(v => v?.offer?._id === offerId);
      const variantId = product.variantListings?.length ? variant.id : null;
      if (variantId !== null && (typeof variantId !== 'string' || !variantId || variantId.length > 256)) return false;
      verified.set(offerId, { listingId, variantId, pricePaise: offer.sellingPricePaise });
    }
    return true;
  };
}

// Reuse publication and verification checks during creation, edits and clicks.
async function eligibleItems(db, session, sellerId, scope, now) {
  const byId = async (name, ids, projection, filter = {}) => index(await db.collection(name)
    .find({ ...filter, _id: { $in: ids } }, { session, projection, maxTimeMS: 500 }).toArray());
  const wallet = (await byId('adPreviewSellers', [sellerId], evidenceFields)).get(String(sellerId));
  const unfundedApp = !wallet && await db.collection('sellerapplications').findOne(
    { userId: sellerId, advertisingReviewId: { $type: 'objectId' } }, { session, projection: applicationFields, maxTimeMS: 500 });
  if (!wallet && !unfundedApp) return [];
  const seller = wallet || { _id: sellerId, applicationId: unfundedApp._id };
  const products = await byId('products', scope.map(item => item.productId), {
    sellerId: 1, qcApproval: 1, price: 1, 'physical.stock': 1, 'physical.minimumOrderQuantity': 1,
    'variantListings.id': 1, 'variantListings.price': 1, 'variantListings.stock': 1, 'variantListings.active': 1,
  }, { ...active, qcValidUntil: { $gt: now }, sellerId });
  const rows = scope.map(item => ({ ...item, product: products.get(String(item.productId)), seller }));
  const found = rows.filter(row => row.product);
  if (!found.length) return [];
  return found.filter(await checkRows(byId, found, now, undefined, unfundedApp));
}

async function eligibleScope(db, session, sellerId, scope, now) {
  return scope.length > 0 && (await eligibleItems(db, session, sellerId, scope, now)).length === scope.length;
}

function uniqueMatch(rows, matches) {
  if (!Array.isArray(rows)) return null;
  const found = rows.filter(matches);
  return found.length === 1 ? found[0] : null;
}

function approved(product, flag, offer, listing) {
  if (!flag || !offer || !listing || !same(flag.productId, product._id) ||
      !same(flag.sellerId, product.sellerId) || !same(offer.sellerId, product.sellerId) ||
      listing.offerId !== offer._id || listing.version !== flag.revision ||
      !Number.isSafeInteger(flag.revision) || flag.revision < 1 ||
      typeof flag.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(flag.fingerprint) ||
      listing.approval?.fingerprint !== flag.fingerprint) return false;
  const ids = flag.snapshot?.identities;
  const variant = uniqueMatch(ids?.variants, row => row?.offer?._id === offer._id);
  if (!variant || typeof variant.id !== 'string' || !variant.id || !offer.productId || !offer.variantId ||
      ids.product?._id !== offer.productId || variant.variant?._id !== offer.variantId ||
      ids.variants.some(row => row !== variant && row?.id === variant.id)) return false;
  const terms = uniqueMatch(flag.snapshot.compilation?.listing?.offers, row => row?.variantId === variant.id);
  if (!terms || (terms.floorPricePaise ?? null) !== (offer.floorPricePaise ?? null) ||
      (offer.floorPricePaise != null && (!Number.isSafeInteger(offer.floorPricePaise) ||
        offer.floorPricePaise < 0 || offer.floorPricePaise > offer.sellingPricePaise))) return false;
  const live = variant.id === 'default' && !product.variantListings?.length
    ? { stock: product.physical?.stock, price: product.price }
    : uniqueMatch(product.variantListings, v => v?.id === variant.id && v.active === true);
  const minimum = product.physical?.minimumOrderQuantity;
  return !!live && minimum === flag.snapshot.product?.physical?.minimumOrderQuantity &&
    Number.isFinite(live.price) && Number.isSafeInteger(offer.stock) && offer.stock === live.stock &&
    Number.isSafeInteger(minimum) && minimum > 0 && offer.stock >= minimum &&
    Number.isSafeInteger(offer.sellingPricePaise) && offer.sellingPricePaise > 0 &&
    terms.sellingPricePaise === offer.sellingPricePaise && Math.round(live.price * 100) === offer.sellingPricePaise;
}

// Split the fresh campaign scan by page before ranking. A truncated union
// cannot price a placement, so re-read each group in the same snapshot.
async function runBatch(db, batch, session, signal) {
  const groups = new Map();
  for (const request of batch) {
    const ctx = request.context;
    const key = ctx.productId ? 'product:' + ctx.productId : ctx.placement + ':' + (ctx.category || '');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(request);
  }
  const now = new Date();
  const placements = [...new Set(batch.map(r => r.context.placement))];
  const rows = groups.size > 1 ? await readCampaigns(db, placements, now, session, signal) : null;
  for (const group of groups.values()) {
    const pending = group.filter(r => !r.done);
    if (!pending.length) continue;
    const contexts = pending.map(r => r.context);
    const inventory = rows && rows.length <= LIMIT ? {
      now, campaigns: rows.filter(row => contexts.some(ctx => row.placement === ctx.placement)),
    } : null;
    const results = await select(db, contexts, session, signal, pending[0].cards, inventory);
    pending.forEach((request, i) => request.finish(results[i]));
  }
}

// Only combine requests already waiting BEFORE the next snapshot opens.
async function drain(db, queue) {
  while (queue.length) {
    const batch = [queue.shift()];
    const first = batch[0];
    // A banner and related cards for the same product share eligibility
    // reads. Their bids, rankings, prices and slots stay separate.
    for (let i = 0; i < queue.length;) {
      const next = queue[i];
      const samePlacement = next.context.placement === first.context.placement;
      if (next.cards === first.cards && (first.cards || (samePlacement &&
          next.context.productId === first.context.productId && next.context.category === first.context.category))) {
        batch.push(queue.splice(i, 1)[0]);
      } else i++;
    }
    const opened = performance.now();
    const controller = new AbortController();
    if (timing.hasSubscribers) {
      const metrics = { opened, cursorMs: 0 };
      pendingMetrics.set(controller.signal, metrics);
      for (const request of batch) request.metrics = metrics;
    }
    for (const request of batch) request.cancel = () => {
      if (batch.every(item => item.done)) controller.abort();
    };
    try {
      await db.client.withSession({ snapshot: true }, session =>
        runBatch(db, batch, session, controller.signal));
    } catch (err) {
      const status = err.code === 50 || err.name === 'MongoOperationTimeoutError' ? 'timeout' : 'unavailable';
      for (const request of batch) request.finish({ status });
    }
    // Under sustained traffic faster decoding can increase the rate of full
    // scans. Briefly group arrivals before (never after) the next snapshot.
    const elapsed = performance.now() - opened;
    const delay = elapsed < 20 ? 0 : Math.min(32, 80 - elapsed);
    if (delay > 0 && queue.length && !queue.some(item => item.waiters >= FULL_PAGE_BATCH)) {
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
  waiting.delete(db.client);
}

function isolated(db) {
  const hosts = db?.client?.options?.hosts;
  return process.env.NODE_ENV === 'test' && db?.databaseName === 'ad_preview_test' &&
    hosts?.length === 1 && hosts[0].host === '127.0.0.1';
}

async function quotePreview(db, context, organic) {
  return enqueue(db, context, organic, false);
}

async function storefrontCards(db, context) {
  const { status, sponsored } = await enqueue(db, context, undefined, true);
  return { status, sponsored };
}

async function enqueue(db, context, organic, cards) {
  const base = { organic, billingEnabled: false, sponsored: [] };
  const development = cards && process.env.NODE_ENV === 'development' && db &&
    db === require('mongoose').connection.db;
  if (!development && !isolated(db)) return { ...base, status: 'disabled' };
  if (!validContext(context)) return { ...base, status: 'invalid' };
  const queue = waiting.get(db.client);
  // Only identical, anonymous cards pending BEFORE the snapshot opens can
  // share the full result and its original deadline. Never join a quote.
  const page = cards ? JSON.stringify([context.placement, context.slots, context.query,
    context.category, context.productId]) : null;
  if (queue && queue.reduce((n, item) => n + item.waiters, 0) >= 2 * MAX_SHARED_WAITERS) {
    return { ...base, status: 'busy' };
  }
  if (queue && cards) {
    const pending = queue.find(item => item.page === page);
    if (pending) {
      if (pending.waiters >= MAX_SHARED_WAITERS) return { ...base, status: 'busy' };
      pending.waiters++;
      if (pending.waiters === FULL_PAGE_BATCH && queue.start) queueMicrotask(queue.start);
      return pending.response;
    }
  }
  if (queue?.length >= 8) return { ...base, status: 'busy' };
  const start = performance.now();
  const { promise, resolve } = Promise.withResolvers();
  const request = {
    page, cards, waiters: 1, response: promise,
    context: { ...context },
    finish(result) {
      if (request.done) return;
      request.done = true;
      clearTimeout(timer);
      const end = performance.now();
      const status = end - start >= DEADLINE_MS ? 'timeout' : result.status;
      resolve(status === 'timeout' ? { ...base, status } : { ...base, ...result });
      if (timing.hasSubscribers) {
        const { opened = end, cursorMs = 0 } = request.metrics || {};
        timing.publish({ status, waitMs: opened - start, cursorMs, otherMs: end - opened - cursorMs });
      }
    },
  };
  const timer = setTimeout(() => {
    request.finish({ status: 'timeout' });
    const i = queue?.indexOf(request);
    if (i >= 0) queue.splice(i, 1);
    request.cancel?.();
  }, DEADLINE_MS);
  if (queue) queue.push(request);
  else {
    const pending = [request];
    waiting.set(db.client, pending);
    // Coalesce anonymous pages received in one event-loop turn. No cache.
    if (cards) {
      // Start early only while idle. A queued microtask and the normal
      // immediate must never open two overlapping snapshots.
      const startBatch = () => {
        if (!pending.start) return;
        delete pending.start;
        void drain(db, pending);
      };
      pending.start = startBatch;
      setImmediate(startBatch);
    } else void drain(db, pending);
  }
  return promise;
}

async function preview(db, context, organic) {
  const { quotes, ...publicResult } = await quotePreview(db, context, organic);
  return publicResult;
}

async function pricedCards(db, context) {
  if (!require('./lekhorin').enabled(db)) return { status: 'disabled', sponsored: [] };
  return enqueue(db, context, undefined, true);
}

module.exports = { pricedCards, preview, quotePreview, storefrontCards, isolated, eligibleScope, budgetDay, remaining,
  sellerChecks, eligibleItems, evidenceFields, accountFields, applicationFields, reviewFields, active, approved, qc };
