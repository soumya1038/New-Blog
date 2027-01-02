const Product = require('../models/Product');
const { resolvePurchaseVariant } = require('../utils/purchaseVariant');
const { deliverable } = require('./marketplacePreview');
const { labelsFor, categoryCounts } = require('./marketplaceNavigation');

function discoveryFilter() {
  return { _id: { $type: 'objectId' }, status: 'active', currency: 'INR',
    type: { $in: ['physical', 'digital', 'service', 'external'] },
    slug: /^[a-z0-9]+(?:-[a-z0-9]+)*$/, title: /\S/,
    $expr: { $and: [
      { $isArray: { $ifNull: ['$variantListings', []] } },
      { $isArray: { $ifNull: ['$category', []] } },
      { $eq: [{ $type: '$title' }, 'string'] }, { $eq: [{ $type: '$slug' }, 'string'] },
    ] } };
}

const money = field => ({ $cond: [{ $isNumber: field }, { $and: [
  { $gte: [field, 0] }, { $lte: [field, Number.MAX_SAFE_INTEGER / 100] },
  { $eq: [field, { $round: [field, 2] }] },
] }, false] });

// Pick one purchasable deal per product before price filtering and pagination.
// Tied offers retain gallery order. Never combine price and MRP across variants.
const variants = { $ifNull: ['$variantListings', []] };
const minimum = { $max: [1, { $ifNull: ['$physical.minimumOrderQuantity', 1] }] };
const discounted = (price, mrp) => ({ $and: [
  { $isNumber: price }, { $isNumber: mrp }, { $gt: [price, 0] }, { $gt: [mrp, price] },
] });
const validPrice = price => ({ $and: [{ $isNumber: price }, { $gte: [price, 0] }] });
const bestVariant = (price, deals) => ({ $reduce: { input: variants, initialValue: null, in: {
  $cond: [{ $and: [
    { $ne: ['$$this.active', false] },
    { $isNumber: '$$this.stock' }, { $gte: ['$$this.stock', minimum] },
    deals ? discounted('$$this.price', '$$this.compareAtPrice') : validPrice('$$this.price'),
    ...(price?.$gte === undefined ? [] : [{ $gte: ['$$this.price', price.$gte] }]),
    ...(price?.$lte === undefined ? [] : [{ $lte: ['$$this.price', price.$lte] }]),
    { $or: [{ $eq: ['$$value', null] }, { $lt: ['$$this.price', '$$value.price'] }] },
    { $regexMatch: { input: { $cond: [{ $eq: [{ $type: '$$this.id' }, 'string'] }, '$$this.id', ''] },
      regex: /^[^\s\x00-\x1f\x7f](?:[^\x00-\x1f\x7f]{0,118}[^\s\x00-\x1f\x7f])?$/ } },
  ] }, { id: '$$this.id', price: '$$this.price', mrp: '$$this.compareAtPrice' }, '$$value'],
} } });

// Shared by search, collections and the landing page. Keep the entire
// selected price pair on one buyable variant, including for the deal rail.
function selectOffer(price, deals) {
  return { $cond: [
    { $gt: [{ $size: variants }, 0] },
    { $cond: [{ $eq: ['$type', 'physical'] }, bestVariant(price, deals), null] },
    { $cond: [{ $and: [
      deals ? discounted('$price', '$compareAtPrice') : validPrice('$price'),
      { $or: [{ $ne: ['$type', 'physical'] },
        { $and: [{ $isNumber: '$physical.stock' }, { $gte: ['$physical.stock', minimum] }] }] },
    ] }, { price: '$price', mrp: '$compareAtPrice' }, null] },
  ] };
}

const uniqueSelection = id => ({ $or: [
  { $eq: [{ $type: id }, 'missing'] },
  { $eq: [1, { $size: { $filter: { input: { $ifNull: ['$ids', []] }, cond: { $eq: ['$$this', id] } } } }] },
] });

// Rank before paging so an exact match cannot be displaced by newer partial matches.
function searchRank(term) {
  const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = (field, regex) => ({ $regexMatch: { input: { $ifNull: [field, ''] }, regex, options: 'i' } });
  const either = regex => ({ $or: [match('$title', regex), match('$slug', regex)] });
  const pattern = escape(term);
  const any = field => ({ $anyElementTrue: [{ $map: { input: { $ifNull: [field, []] }, in: match('$$this', pattern) } }] });
  return { $switch: { branches: [
    { case: either('^' + pattern + '$'), then: 100 },
    { case: either('^' + pattern), then: 90 },
    { case: { $and: term.split(' ').slice(0, 5).map(word => match('$title', escape(word))) }, then: 75 },
    { case: either(pattern), then: 65 },
    { case: { $or: [match('$listingIdentity.brand', pattern), match('$listingIdentity.modelNumber', pattern)] }, then: 60 },
    { case: any('$tags'), then: 55 },
    { case: any('$searchKeywords'), then: 50 },
    { case: any('$category'), then: 45 },
    { case: match('$description', pattern), then: 35 },
  ], default: 25 } };
}

const group = require('../utils/groupPendingReads')();
module.exports = async function marketplaceDeals(query, sort, skip, limit, maxTimeMS, options = {}) {
  // Adjacent pages share ranking and exact totals. Bound the range to 300
  // candidate IDs and hydrate only pages requested before the snapshot.
  const window = Math.floor(skip / (Math.max(1, Math.floor(300 / limit)) * limit));
  const key = JSON.stringify([query, sort, window, limit, maxTimeMS, options],
    (_, value) => value instanceof RegExp ? [value.source, value.flags] : value);
  const [pages, total, categories] = await group(key, offsets =>
    readPages(query, sort, new Set(offsets), limit, maxTimeMS, options), skip);
  const result = [pages.get(skip) || [], total];
  if (options.navigation) result.push(categories || []);
  return result;
};

async function readPages({ price, isFree, ...filter }, sort, offsets, limit, maxTimeMS, { deals = true, search = '', suggestions = false, navigation }) {
  const pages = new Map();
  if (isFree && (deals || price?.$gte > 0)) return [pages, 0];
  const skip = Math.min(...offsets);
  const span = Math.max(...offsets) - skip + limit;
  if (isFree) price = { $lte: 0 };
  const ranking = search ? { rank: -1, 'stats.sales': -1, 'stats.views': -1 } : {};
  const fields = { ...ranking, ...sort };
  const projection = {};
  for (const field of ['averageRating', 'stats.sales', 'stats.views', 'createdAt']) {
    if (fields[field]) projection[field] = 1;
  }
  const pipeline = [
    { $match: { $and: [filter, discoveryFilter(), Product.publicQcFilter(), deliverable(),
      ...(deals ? [{ isFree: { $ne: true } }] : [])] } },
    { $project: { ...projection, ...(search && { rank: searchRank(search) }),
      ...(navigation && { labels: labelsFor(navigation) }),
      isFree: 1, ids: '$variantListings.id', deal: selectOffer(price, deals) } },
    { $match: { 'deal.price': { $gte: 0, ...price }, $expr: { $and: [
      money('$deal.price'), uniqueSelection('$deal.id'),
      { $or: [{ $ne: ['$isFree', true] }, { $eq: ['$deal.price', 0] }] },
      ...(deals ? [money('$deal.mrp')] : []),
    ] } } },
    { $project: { ...projection, ...(search && { rank: 1 }), ...(navigation && { labels: 1 }),
      variant: '$deal.id', price: '$deal.price' } },
    { $facet: { page: [...(navigation ? [{ $unset: 'labels' }] : []),
      { $sort: { ...fields, _id: -1 } }, { $skip: skip }, { $limit: span }],
      count: [{ $count: 'total' }], ...(navigation && { categories: categoryCounts }) } },
  ];
  // Hydrate only requested pages through the normal public projection.
  // The same snapshot prevents a concurrent price edit from changing the card.
  return Product.db.getClient().withSession({ snapshot: true }, async session => {
    const [{ page, count, categories }] = await Product.aggregate(pipeline).session(session).option({ maxTimeMS });
    const total = count[0]?.total || 0;
    if (!page.length) return [pages, total, categories];
    for (const offset of offsets) pages.set(offset, page.slice(offset - skip, offset - skip + limit));
    const ids = [...pages.values()].flatMap(rows => rows.map(p => p._id));
    const cards = Product.find({ status: 'active', _id: { $in: ids } })
      .session(session).maxTimeMS(maxTimeMS).lean();
    if (suggestions) {
      cards.select('title slug thumbnail price isFree type category tags variantListings.id variantListings.active ' +
        'variantListings.price variantListings.stock variantListings.title variantListings.values variantListings.images');
    } else {
      cards.populate('sellerId', 'username name profileImage isSeller isVerified')
        .select('-digital.fileUrl -digital.filePublicId -digital.previewUrl');
    }
    const products = await cards;
    const byId = new Map(products.map(p => [String(p._id), p]));
    const hydrate = ({ _id, variant }) => {
      const product = byId.get(String(_id));
      if (!product) return [];
      if (!variant) return [product];
      const selected = resolvePurchaseVariant(product, variant);
      const row = product.variantListings.find(v => v.id === variant);
      if (!selected || !row) return [];
      return [{ ...product, ...(deals && { dealVariantId: variant }), selectedVariantId: variant,
        isFree: selected.price === 0, title: selected.title, price: selected.price,
        compareAtPrice: row.compareAtPrice, thumbnail: selected.thumbnail, images: row.images,
        physical: { ...product.physical, stock: selected.stock } }];
    };
    // Slice before filtering. An expired approval must never shift the next page.
    for (const [offset, rows] of pages) pages.set(offset, rows.flatMap(hydrate));
    return [pages, total, categories];
  });
}

module.exports.selectOffer = selectOffer;
module.exports.uniqueSelection = uniqueSelection;
module.exports.discoveryFilter = discoveryFilter;
module.exports.money = money;
