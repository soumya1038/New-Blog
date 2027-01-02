const Product = require('../models/Product');
const { selectOffer, uniqueSelection, discoveryFilter, money } = require('./marketplaceDeals');
const { deliverable } = require('./marketplacePreview');
const { cardStockFields, resolvePurchaseVariant } = require('../utils/purchaseVariant');
const { templates } = require('../utils/marketplaceTaxonomy');
const pending = require('../utils/groupPendingReads')();
const { seasonAt, merchandising } = require('./marketplaceMerchandising');
const categoryNames = [...new Set([...templates.map(t => t.primary),
  'Technology', 'Writing', 'Design', 'Photography', 'Music', 'Education', 'Business', 'Art', 'Lifestyle',
  'Beauty and personal care', 'Food and beverages', 'Kitchen'])];
const byQuality = { quality: -1, sales: -1, createdAt: -1, _id: -1 };
const bySales = { sales: -1, quality: -1, createdAt: -1, _id: -1 };
const ref = { _id: 1, variant: '$offer.id' };
const cards = 'title slug type category thumbnail images description currency status price compareAtPrice ' +
  'isFree stats.sales reviewCount averageRating qcManaged qcValidUntil ' + cardStockFields;
const metric = (field, upper) => ({ $cond: [{ $and: [
  { $isNumber: field }, { $gt: [field, 0] }, { $lte: [field, upper] },
] }, field, 0] });

// Review-count smoothing. A single rating should not beat an established
// product solely because its raw average is higher. Never rank by ad spend.
function candidates(personal) {
  const filter = discoveryFilter();
  if (personal) {
    filter._id.$nin = personal.exclude;
    if (personal.buyerId) filter.sellerId = { $ne: personal.buyerId };
    filter.$or = [{ category: { $in: personal.categories } }, { type: { $in: personal.types } }];
  }
  return [
    { $match: { $and: [filter, Product.publicQcFilter(), deliverable()] } },
    { $project: {
      type: 1, createdAt: 1, isFree: 1, ids: '$variantListings.id', primary: '$catalogue.category',
      categories: { $slice: [{ $ifNull: ['$category', []] }, 8] },
      offer: selectOffer(null, false), ...(!personal && { deal: selectOffer(null, true) }),
      sales: metric('$stats.sales', Number.MAX_SAFE_INTEGER),
      stars: metric('$averageRating', 5), reviews: metric('$reviewCount', Number.MAX_SAFE_INTEGER),
    } },
    { $match: { $expr: { $and: [money('$offer.price'), uniqueSelection('$offer.id'),
      { $or: [{ $ne: ['$isFree', true] }, { $eq: ['$offer.price', 0] }] }] } } },
    { $set: { quality: { $divide: [
      { $add: [35, { $multiply: ['$stars', '$reviews'] }] }, { $add: [10, '$reviews'] },
    ] } } },
  ];
}

const top = (order, count) => [{ $sort: order }, { $limit: count }, { $project: ref }];
// The public stream is already in deterministic quality order. Every
// subsequence retains that order, including products tied on rating and sales.
const first = count => [{ $limit: count }, { $project: ref }];
const grouped = (field, count, size) => [
  { $group: { _id: field, count: { $sum: 1 }, items: { $firstN: {
    n: size, input: { _id: '$_id', variant: '$offer.id' },
  } } } },
  { $sort: { count: -1, _id: 1 } }, { $limit: count },
];

// Trim variable-size arrays and offer details before the shared sort. Only
// discounted variants that differ from the regular selection need a second
// price and uniqueness check. Hydration still reads both winners by exact ID.
const rankFields = { $project: {
  type: 1, createdAt: 1, primary: 1, categories: 1, quality: 1, sales: 1,
  'offer.price': 1, 'offer.id': 1, 'deal.id': 1,
  discount: { $cond: [{ $and: [
    { $ne: ['$isFree', true] }, { $gt: ['$deal.price', 0] }, money('$deal.mrp'),
    { $or: [
      { $eq: ['$offer.id', '$deal.id'] },
      { $and: [money('$deal.price'), uniqueSelection('$deal.id')] },
    ] },
  ] }, { $subtract: [1, { $divide: ['$deal.price', '$deal.mrp'] }] }, null] },
} };

const sections = { $facet: {
  latest: top({ createdAt: -1, _id: -1 }, 20),
  deals: [
    { $match: { discount: { $ne: null } } },
    { $sort: { discount: -1, ...bySales } }, { $limit: 12 }, { $project: { _id: 1, variant: '$deal.id' } },
  ],
  best: [{ $match: { sales: { $gte: 1 } } }, ...top(bySales, 12)],
  low: [{ $match: { 'offer.price': { $lt: 500 } } }, ...first(8)],
  high: [{ $match: { 'offer.price': { $gte: 500 } } }, ...first(8)],
  // Limit grouping to known primary labels. A free-form tag cannot create a shelf.
  categories: [
    { $set: { primary: { $ifNull: ['$primary', { $first: { $filter: { input: '$categories',
      cond: { $ne: ['$$this', 'Other'] }, limit: 1 } } }] } } },
    { $match: { primary: { $in: categoryNames }, $expr: { $in: ['$primary', '$categories'] } } },
    ...grouped('$primary', 6, 8),
  ],
  types: grouped('$type', 4, 4),
} };

function publicCard(p, variant) {
  if (!p || (p.qcManaged && !(p.qcValidUntil > new Date()))) return null;
  if (variant && p.variantListings.some(v => !v || typeof v.title !== 'string' && v.title != null)) return null;
  const selected = resolvePurchaseVariant(p, variant);
  if (!selected) return null;
  const row = variant ? p.variantListings.find(v => v.id === variant) : p;
  const images = (Array.isArray(row.images) ? row.images : [])
    .filter(url => typeof url === 'string' && url.length <= 2048).slice(0, 4);
  const price = row.price;
  const mrp = row.compareAtPrice;
  const thumbnail = [selected.thumbnail, p.thumbnail, ...images]
    .find(url => typeof url === 'string' && url && url.length <= 2048);
  return {
    _id: p._id, title: selected.title || p.title, slug: p.slug, type: p.type, status: 'active', currency: 'INR',
    category: (p.category || []).filter(v => typeof v === 'string' && v.length <= 80).slice(0, 8),
    thumbnail: thumbnail || '', images,
    description: typeof p.description === 'string' ? p.description.slice(0, 500) : '', price, isFree: price === 0,
    compareAtPrice: Number.isFinite(mrp) && mrp > price && Number(mrp.toFixed(2)) === mrp ? mrp : null,
    ...(variant && { selectedVariantId: variant }),
    ...(p.physical?.minimumOrderQuantity > 1 && { minimumOrderQuantity: p.physical.minimumOrderQuantity }),
    averageRating: Number.isFinite(p.averageRating) ? p.averageRating : 0,
    reviewCount: Number.isSafeInteger(p.reviewCount) ? p.reviewCount : 0,
    stats: { sales: Number.isSafeInteger(p.stats?.sales) ? p.stats.sales : 0 },
  };
}

// Hydrate only the bounded winners under the same database snapshot. References
// use the selected variant too, so a different deal cannot replace a regular card.
async function hydrate(groups, session, maxTimeMS, includeSeller = false) {
  const ids = new Set(groups.flatMap(g => g.rows.map(r => String(r._id))));
  const query = Product.find({ _id: { $in: [...ids] }, status: 'active' })
    .session(session).select(cards).lean().maxTimeMS(maxTimeMS);
  if (includeSeller) query.select('sellerId').populate({
    path: 'sellerId', select: 'username name profileImage isSeller isVerified', options: { session, maxTimeMS },
  });
  const docs = ids.size ? await query : [];
  const products = new Map(docs.map(p => [String(p._id), p]));
  const items = new Map();
  const result = [];
  for (const { rows, ...section } of groups) {
    const keys = [];
    for (const { _id, variant } of rows) {
      const key = String(_id) + (variant ? '::' + variant : '');
      if (!items.has(key)) {
        const product = products.get(String(_id));
        const card = publicCard(product, variant);
        if (!card) continue;
        if (includeSeller) card.sellerId = product.sellerId;
        items.set(key, card);
      }
      keys.push(key);
    }
    if (keys.length) result.push({ ...section, items: keys });
  }
  return { items, result };
}

function layout(items, groups) {
  const posters = [], decks = [];
  const seenCovers = new Set(), seenTiles = new Set(), seenGroups = new Set();
  const signature = group => group.items.slice().sort().join('|');
  for (const group of groups) {
    if (posters.length >= 6) break;
    const coverId = group.items.find(key => !seenCovers.has(String(items.get(key)._id)));
    if (!coverId || seenGroups.has(signature(group))) continue;
    seenGroups.add(signature(group));
    seenCovers.add(String(items.get(coverId)._id));
    posters.push({ sectionId: group.id, coverId });
  }
  const bands = groups.filter(s => ['under-500', 'price-500-plus'].includes(s.id));
  const categories = groups.filter(s => s.name);
  const types = groups.filter(s => s.id.startsWith('type:'));
  for (const group of [...(bands.length === 2 ? bands : []), ...categories.slice(1), ...(types.length > 1 ? types : [])]) {
    if (decks.length >= 4) break;
    const keys = group.items.filter(k => !seenTiles.has(k)).slice(0, 4);
    if (!keys.length) continue;
    keys.forEach(k => seenTiles.add(k));
    decks.push({ sectionId: group.id, items: keys });
  }
  return { posters, decks };
}

async function readSections(maxTimeMS, season) {
  return Product.db.getClient().withSession({ snapshot: true }, async session => {
    const seasonal = [
      { $match: { type: 'physical', 'offer.price': { $gt: 0 }, categories: { $in: season.categories } } },
      ...first(8),
    ];
    const [r] = await Product.aggregate([...candidates(), rankFields, { $sort: byQuality },
      { $facet: { ...sections.$facet, seasonal } }])
      .session(session).option({ maxTimeMS });
    const groups = [
      { id: 'new-arrivals', rows: r.latest }, { id: 'latest-deals', rows: r.deals },
      { id: 'best-sellers', rows: r.best }, { id: 'under-500', rows: r.low },
      { id: 'price-500-plus', rows: r.high },
      ...r.categories.map(g => ({ id: 'category:' + g._id.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: g._id, rows: g.items })),
      ...r.types.map(g => ({ id: 'type:' + g._id, rows: g.items })),
      { id: season.id, rows: r.seasonal },
    ];
    const { items, result } = await hydrate(groups, session, maxTimeMS);
    const organic = layout(items, result.filter(s => s.id !== season.id));
    const promo = merchandising(items, result, season);
    const used = new Set(result.flatMap(s => s.items));
    const products = [...items].filter(([key]) => used.has(key)).map(([, card]) => card);
    return { success: true, version: 1, products, sections: result, ...organic, ...promo };
  });
}

async function recommendations(personal, maxTimeMS) {
  // Private results never enter the public request batch.
  return Product.db.getClient().withSession({ snapshot: true }, async session => {
    const rows = await Product.aggregate([...candidates(personal), { $set: {
      relevance: { $size: { $setIntersection: ['$categories', { $literal: personal.categories }] } },
      sameType: { $in: ['$type', { $literal: personal.types }] },
      savedMatch: { $size: { $setIntersection: ['$categories', { $literal: personal.savedCategories || [] }] } },
    } }, ...top({ savedMatch: -1, relevance: -1, sameType: -1, ...byQuality }, 10)]).session(session).option({ maxTimeMS });
    const { items } = await hydrate([{ rows }], session, maxTimeMS, true);
    return [...items.values()];
  });
}

function catalogue(ms, now = Date.now()) {
  const season = seasonAt(now);
  return pending(ms + ':' + season.startsAt, async () => {
    const start = performance.now();
    try {
      return await readSections(ms, season);
    } catch (error) {
      console.warn('[catalogue] Section read failed', {
        code: Number.isInteger(error.code) ? error.code : 'unavailable',
        durationMs: Math.round(performance.now() - start),
      });
      throw error;
    }
  });
}

module.exports = { catalogue, recommendations };
