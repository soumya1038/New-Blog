/* Pure builder and helpers for the live marketplace catalogue. No module-level mutable state. */

const OBJECT_ID_RE = /^[a-fA-F0-9]{24}$/;
const SLUG_RE = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?$/;
const MAX_VARIANT_ID_LEN = 120;
const MAX_CATEGORY_LEN = 80;
const MAX_CATEGORY_SLUG_LEN = 120;
const CATEGORY_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CATEGORY_SECTION_PREFIX = 'category:';
const TYPE_SECTION_PREFIX = 'type:';
const SEASON_SECTION_PREFIX = 'season:';
const SUPPORTED_PAYLOAD_VERSION = 1;
const VALID_TYPES = new Set(['physical', 'service', 'external', 'digital']);
const SEASON_SECTION_IDS = new Set([
  'season:new-year',
  'season:summer',
  'season:back-to-study',
  'season:festive',
  'season:year-end',
]);
const MAX_SEASON_TITLE_LEN = 60;
const MIN_SEASON_ITEMS = 2;
const MAX_SEASON_ITEMS = 8;
const ISO_TIMESTAMP_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-](\d{2}):(\d{2}))$/;
const URL_IN_TEXT_RE = /(?:https?:\/\/|\/\/|javascript:|data:|blob:|\bwww\.)/i;
const MAX_LATEST = 20;
const MAX_SERVER_PRODUCTS = 136;
const MAX_POSTERS = 6;
const MAX_DECKS = 4;
const MAX_DECK_TILES = 4;
const MAX_CATEGORIES = 6;

const TYPE_LABELS = Object.freeze({
  physical: 'Physical products',
  digital: 'Digital products',
  service: 'Services',
  external: 'External picks',
});

const TYPE_SHORT_LABELS = Object.freeze({
  physical: 'Physical',
  digital: 'Digital',
  service: 'Service',
  external: 'External',
});

const POSTER_PALETTES = Object.freeze([
  Object.freeze({ bg: '#004349', ink: '#ffffff', subInk: 'rgba(255, 255, 255, 0.86)' }),
  Object.freeze({ bg: '#f9a47c', ink: '#1e1612', subInk: 'rgba(30, 22, 18, 0.82)' }),
  Object.freeze({ bg: '#f5c45f', ink: '#1d180e', subInk: 'rgba(29, 24, 14, 0.82)' }),
  Object.freeze({ bg: '#c5a6e5', ink: '#1b1424', subInk: 'rgba(27, 20, 36, 0.82)' }),
  Object.freeze({ bg: '#d8bfa2', ink: '#1f1912', subInk: 'rgba(31, 25, 18, 0.82)' }),
  Object.freeze({ bg: '#b7ccb4', ink: '#151e14', subInk: 'rgba(21, 30, 20, 0.82)' }),
]);

const INR_WHOLE = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const INR_PAISE = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function parseSafePaise(amount) {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) return null;
  const scaled = amount * 100;
  if (!Number.isFinite(scaled)) return null;
  const paise = Math.round(scaled);
  if (!Number.isSafeInteger(paise) || paise < 0) return null;
  const noiseTol = Math.max(1e-9, paise * Number.EPSILON * 4);
  if (Math.abs(scaled - paise) > noiseTol) return null;
  return paise === 0 ? 0 : paise;
}

export function roundMoney(amount) {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return 0;
  const paise = parseSafePaise(amount);
  if (paise !== null) return paise / 100;
  return Math.round(amount * 100) / 100;
}

function formatPaiseInr(paise) {
  if (!Number.isSafeInteger(paise) || paise < 0) return '';
  const rupees = paise / 100;
  return paise % 100 === 0 ? INR_WHOLE.format(rupees) : INR_PAISE.format(rupees);
}

export function formatInr(amount) {
  const paise = parseSafePaise(amount);
  if (paise === null) return '';
  return formatPaiseInr(paise);
}

export function getDiscountPct(price, compareAtPrice) {
  const pricePaise = parseSafePaise(price);
  const compareAtPaise = parseSafePaise(compareAtPrice);
  if (
    pricePaise === null ||
    compareAtPaise === null ||
    pricePaise <= 0 ||
    compareAtPaise <= pricePaise
  ) {
    return 0;
  }
  return Math.min(99, Math.round(((compareAtPaise - pricePaise) * 100) / compareAtPaise));
}

export function getTypeLabel(type) {
  return TYPE_SHORT_LABELS[type] || '';
}

export function isSafeProductPath(path) {
  return typeof path === 'string' && path.startsWith('/') && !path.startsWith('//');
}

export function getItemPrimaryCategory(item) {
  if (!item) return '';
  if (item.nonOtherCategories?.length > 0) return item.nonOtherCategories[0];
  if (item.category?.length > 0) return item.category[0];
  return getTypeLabel(item.type);
}

function hasInvalidTextChars(str) {
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return true;
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < str.length ? str.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        i += 1;
      } else {
        return true;
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function isValidVariantId(value) {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= MAX_VARIANT_ID_LEN &&
    value.trim() === value &&
    !hasInvalidTextChars(value)
  );
}

function resolveVariantId(raw) {
  const hasDeal = raw.dealVariantId !== undefined && raw.dealVariantId !== null;
  const hasSelected = raw.selectedVariantId !== undefined && raw.selectedVariantId !== null;

  if (hasDeal && !isValidVariantId(raw.dealVariantId)) return null;
  if (hasSelected && !isValidVariantId(raw.selectedVariantId)) return null;
  if (hasDeal && hasSelected && raw.dealVariantId !== raw.selectedVariantId) return null;

  const variantId = hasDeal ? raw.dealVariantId : hasSelected ? raw.selectedVariantId : '';
  const hasVariantListings = Array.isArray(raw.variantListings) && raw.variantListings.length > 0;
  if (hasVariantListings && !variantId) return null;

  return variantId;
}

function sanitizeCategoryName(value) {
  if (typeof value !== 'string') return '';
  if (value.includes(',') || hasInvalidTextChars(value)) return '';
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_CATEGORY_LEN) return '';
  return trimmed;
}

function sanitizeSeasonTitle(value) {
  if (typeof value !== 'string' || hasInvalidTextChars(value)) return '';
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_SEASON_TITLE_LEN || URL_IN_TEXT_RE.test(trimmed)) {
    return '';
  }
  return trimmed;
}

function parseIsoTimestamp(value) {
  if (typeof value !== 'string') return null;
  const match = ISO_TIMESTAMP_RE.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const frac = match[7] || '';
  const tz = match[8];
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  const msPart = frac ? Number(frac.slice(0, 3).padEnd(3, '0')) : 0;
  let offsetMs = 0;
  if (tz !== 'Z') {
    const offHour = Number(match[9]);
    const offMin = Number(match[10]);
    if (offHour > 23 || offMin > 59) return null;
    const sign = tz[0] === '+' ? 1 : -1;
    offsetMs = sign * (offHour * 60 + offMin) * 60 * 1000;
  }
  const ts = Date.UTC(year, month - 1, day, hour, minute, second, msPart) - offsetMs;
  return Number.isFinite(ts) ? ts : null;
}

function isOtherCategory(name) {
  return name.toLowerCase() === 'other';
}

function getMinPrice(items) {
  if (!Array.isArray(items) || items.length === 0) return 0;
  let min = items[0].price;
  for (let i = 1; i < items.length; i += 1) {
    if (items[i].price < min) min = items[i].price;
  }
  return min;
}

function normalizeImageList(raw, getSafeImageUrl) {
  const candidates = [];
  if (typeof raw.thumbnail === 'string' && raw.thumbnail.trim()) {
    candidates.push(raw.thumbnail.trim());
  }
  if (Array.isArray(raw.images)) {
    for (const entry of raw.images) {
      if (typeof entry === 'string' && entry.trim()) {
        candidates.push(entry.trim());
      }
    }
  }
  const seen = new Set();
  const safeUrls = [];
  for (const url of candidates) {
    const safe = typeof getSafeImageUrl === 'function' ? getSafeImageUrl(url) : url;
    if (typeof safe === 'string' && safe && !seen.has(safe)) {
      seen.add(safe);
      safeUrls.push(safe);
    }
  }
  return safeUrls;
}

function normalizeProduct(raw, getSafeImageUrl) {
  if (!raw || typeof raw !== 'object') return null;

  const productId = typeof raw._id === 'string' ? raw._id.trim() : '';
  const slug = typeof raw.slug === 'string' ? raw.slug.trim() : '';
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  const type = typeof raw.type === 'string' ? raw.type.trim() : '';

  if (!OBJECT_ID_RE.test(productId)) return null;
  if (!SLUG_RE.test(slug)) return null;
  if (!title) return null;
  if (!VALID_TYPES.has(type)) return null;
  if (raw.status !== 'active') return null;
  if (raw.currency !== 'INR') return null;
  const pricePaise = parseSafePaise(raw.price);
  if (pricePaise === null) return null;
  if (raw.isFree === true && pricePaise > 0) return null;
  const price = pricePaise / 100;

  let compareAtPaise = null;
  if (raw.compareAtPrice !== undefined && raw.compareAtPrice !== null) {
    const parsedCompareAt = parseSafePaise(raw.compareAtPrice);
    if (parsedCompareAt === null) return null;
    compareAtPaise = parsedCompareAt > 0 ? parsedCompareAt : null;
  }
  const compareAtPrice = compareAtPaise !== null ? compareAtPaise / 100 : null;

  const variantId = resolveVariantId(raw);
  if (variantId === null) return null;
  const id = variantId ? `${productId}::${variantId}` : productId;

  const seenCats = new Set();
  const category = [];
  if (Array.isArray(raw.category)) {
    for (const entry of raw.category) {
      const trimmed = sanitizeCategoryName(entry);
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (seenCats.has(key)) continue;
      seenCats.add(key);
      category.push(trimmed);
    }
  }
  const nonOtherCategories = category.filter((c) => !isOtherCategory(c));

  const sales =
    typeof raw.stats?.sales === 'number' &&
    Number.isFinite(raw.stats.sales) &&
    raw.stats.sales > 0
      ? Math.floor(raw.stats.sales)
      : 0;

  const images = normalizeImageList(raw, getSafeImageUrl);
  const description = typeof raw.description === 'string' ? raw.description.trim() : '';

  return {
    id,
    productId,
    variantId,
    slug,
    title,
    price,
    currency: 'INR',
    compareAtPrice,
    isFree: pricePaise === 0,
    description,
    category,
    nonOtherCategories,
    type,
    status: 'active',
    imageUrl: images[0] || '',
    images,
    stats: { sales },
    product: raw,
  };
}

function collectValidItems(rows, limit, getSafeImageUrl) {
  if (!Array.isArray(rows) || rows.length === 0 || limit <= 0) return [];
  const seen = new Set();
  const out = [];
  for (const raw of rows) {
    if (out.length >= limit) break;
    const item = normalizeProduct(raw, getSafeImageUrl);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

function formatPosterSubtitle(items, extra) {
  const min = getMinPrice(items);
  const countText = `${items.length} ${items.length === 1 ? 'item' : 'items'}`;
  if (extra) return `${extra} · ${countText}`;
  return `From ${formatInr(min)} · ${countText}`;
}

function getPosterSubtitle(sectionId, items) {
  if (sectionId === 'latest-deals') {
    const maxOff = items.reduce(
      (max, item) => Math.max(max, getDiscountPct(item.price, item.compareAtPrice)),
      0
    );
    return formatPosterSubtitle(items, maxOff > 0 ? `Up to ${maxOff}% off` : '');
  }
  if (sectionId === 'best-sellers') {
    return formatPosterSubtitle(items, 'Most sold');
  }
  return formatPosterSubtitle(items);
}

function hasActiveDeal(item) {
  return item.compareAtPrice !== null && item.price > 0 && item.compareAtPrice > item.price;
}

const STATIC_SECTIONS = new Map([
  [
    'new-arrivals',
    { title: 'New arrivals', description: 'Browse the latest picks.', predicate: null },
  ],
  [
    'latest-deals',
    { title: 'Latest deals', description: 'Save on these products.', predicate: hasActiveDeal },
  ],
  [
    'best-sellers',
    {
      title: 'Best sellers',
      description: 'Shop the most sold products.',
      predicate: (item) => item.stats.sales > 0,
    },
  ],
  [
    'under-500',
    {
      title: 'Under ₹500',
      description: 'Shop for less than ₹500.',
      predicate: (item) => item.price < 500,
    },
  ],
  [
    'price-500-plus',
    {
      title: '₹500 & above',
      description: 'Explore products ₹500 and up.',
      predicate: (item) => item.price >= 500,
    },
  ],
]);

function isValidServerPayload(payload) {
  return Boolean(
    payload &&
      typeof payload === 'object' &&
      !Array.isArray(payload) &&
      payload.success === true &&
      payload.version === SUPPORTED_PAYLOAD_VERSION &&
      Array.isArray(payload.products) &&
      Array.isArray(payload.sections) &&
      Array.isArray(payload.posters) &&
      Array.isArray(payload.decks)
  );
}

function createEmptyCatalogue() {
  return {
    latestItems: [],
    dealItems: [],
    bestSellerItems: [],
    allItems: [],
    itemsById: new Map(),
    categories: [],
    primaryCategory: '',
    collections: [],
    collectionsById: new Map(),
    posters: [],
    deckGroups: [],
    featuredDeal: null,
    seasonalCollection: null,
  };
}

function buildFallbackCatalogue(fallbackProducts, getSafeImageUrl) {
  const latestItems = collectValidItems(fallbackProducts, MAX_LATEST, getSafeImageUrl);
  if (latestItems.length === 0) return createEmptyCatalogue();

  const allItems = [...latestItems];
  const itemsById = new Map();
  for (const item of allItems) {
    itemsById.set(item.id, item);
  }

  const collectionsById = new Map();
  const addCollection = (id, title, description, items) => {
    const col = { id, title, description, items, itemIds: items.map((item) => item.id) };
    collectionsById.set(id, col);
    return col;
  };

  addCollection('all-products', 'All products', 'Explore everything currently available.', allItems);
  const newArrivalsCol = addCollection(
    'new-arrivals',
    'New arrivals',
    'Browse the latest picks.',
    latestItems
  );
  const coverItem = newArrivalsCol.items.find((item) => item.imageUrl) || newArrivalsCol.items[0];
  const palette = POSTER_PALETTES[0];

  return {
    latestItems,
    dealItems: [],
    bestSellerItems: [],
    allItems,
    itemsById,
    categories: [],
    primaryCategory: '',
    collections: [...collectionsById.values()],
    collectionsById,
    posters: [
      {
        id: 'poster-new-arrivals',
        collectionId: 'new-arrivals',
        title: newArrivalsCol.title,
        subtitle: formatPosterSubtitle(newArrivalsCol.items),
        coverItem,
        bg: palette.bg,
        ink: palette.ink,
        subInk: palette.subInk,
      },
    ],
    deckGroups: [],
    featuredDeal: null,
    seasonalCollection: null,
  };
}

function parseSectionMeta(rawSection, nowMs) {
  const id = typeof rawSection.id === 'string' ? rawSection.id : '';
  if (!id || id === 'all-products') return null;

  const staticMeta = STATIC_SECTIONS.get(id);
  if (staticMeta) {
    return { id, kind: 'static', ...staticMeta };
  }

  if (SEASON_SECTION_IDS.has(id)) {
    const name = sanitizeSeasonTitle(rawSection.name);
    if (!name) return null;
    const startsAtMs = parseIsoTimestamp(rawSection.startsAt);
    const endsAtMs = parseIsoTimestamp(rawSection.endsAt);
    if (
      startsAtMs === null ||
      endsAtMs === null ||
      endsAtMs <= startsAtMs ||
      nowMs < startsAtMs ||
      nowMs >= endsAtMs
    ) {
      return null;
    }
    const coverId = typeof rawSection.coverId === 'string' ? rawSection.coverId : '';
    if (!coverId) return null;
    return {
      id,
      kind: 'season',
      title: name,
      description: 'Browse this seasonal collection.',
      startsAtMs,
      endsAtMs,
      coverId,
      predicate: (item) => item.type === 'physical',
    };
  }

  if (id.startsWith(CATEGORY_SECTION_PREFIX)) {
    const slug = id.slice(CATEGORY_SECTION_PREFIX.length);
    if (!slug || slug.length > MAX_CATEGORY_SLUG_LEN || !CATEGORY_SLUG_RE.test(slug)) {
      return null;
    }
    const name = sanitizeCategoryName(rawSection.name);
    if (!name || isOtherCategory(name)) return null;
    return {
      id,
      kind: 'category',
      name,
      title: name,
      description: `Browse products in ${name}.`,
      predicate: null,
    };
  }

  if (id.startsWith(TYPE_SECTION_PREFIX)) {
    const type = id.slice(TYPE_SECTION_PREFIX.length);
    if (!VALID_TYPES.has(type)) return null;
    const label = TYPE_LABELS[type];
    return {
      id,
      kind: 'type',
      title: label,
      description: `Browse ${label.toLowerCase()}.`,
      predicate: (item) => item.type === type,
    };
  }

  return null;
}

export function buildCatalogue(
  payload,
  getSafeImageUrl,
  fallbackProducts = [],
  nowMs = Date.now()
) {
  if (!isValidServerPayload(payload)) {
    return buildFallbackCatalogue(fallbackProducts, getSafeImageUrl);
  }

  const now = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();

  // Keep the first valid row per normalized product/variant id in server order,
  // omitting invalid, duplicate, or conflicting rows.
  const productsById = new Map();
  for (const raw of payload.products.slice(0, MAX_SERVER_PRODUCTS)) {
    const item = normalizeProduct(raw, getSafeImageUrl);
    if (!item || productsById.has(item.id)) continue;
    productsById.set(item.id, item);
  }

  const seenSectionIds = new Set();
  const seenCategoryNames = new Set();
  const parsedSections = [];
  const sectionItemMaps = new Map();
  const referencedIds = new Set();
  const categories = [];
  let seasonalCollection = null;

  for (const rawSection of payload.sections) {
    if (!rawSection || typeof rawSection !== 'object' || Array.isArray(rawSection)) continue;
    const meta = parseSectionMeta(rawSection, now);
    if (!meta || seenSectionIds.has(meta.id)) continue;
    seenSectionIds.add(meta.id);

    if (meta.kind === 'season' && seasonalCollection) continue;
    if (!Array.isArray(rawSection.items)) continue;
    if (meta.kind === 'category') {
      if (categories.length >= MAX_CATEGORIES) continue;
      const nameKey = meta.name.toLowerCase();
      if (seenCategoryNames.has(nameKey)) continue;
    }

    const items = [];
    const sectionItemsById = new Map();
    const itemLimit = meta.kind === 'season' ? MAX_SEASON_ITEMS : Infinity;
    for (const itemId of rawSection.items) {
      if (items.length >= itemLimit) break;
      if (typeof itemId !== 'string' || sectionItemsById.has(itemId)) continue;
      const item = productsById.get(itemId);
      if (!item || sectionItemsById.has(item.id)) continue;
      if (meta.predicate && !meta.predicate(item)) continue;
      sectionItemsById.set(item.id, item);
      items.push(item);
    }

    if (items.length === 0) continue;

    if (meta.kind === 'season') {
      if (items.length < MIN_SEASON_ITEMS) continue;
      const coverItem = sectionItemsById.get(meta.coverId);
      if (!coverItem || !coverItem.imageUrl) continue;
      seasonalCollection = {
        id: meta.id,
        title: meta.title,
        description: meta.description,
        startsAtMs: meta.startsAtMs,
        endsAtMs: meta.endsAtMs,
        coverItem,
        items,
        itemCount: items.length,
      };
    }

    for (const item of items) {
      referencedIds.add(item.id);
    }

    sectionItemMaps.set(meta.id, sectionItemsById);
    parsedSections.push({ meta, items });
    if (meta.kind === 'category') {
      seenCategoryNames.add(meta.name.toLowerCase());
      categories.push({ id: meta.id, name: meta.name, items });
    }
  }

  const allItems = [];
  const itemsById = new Map();
  for (const [id, item] of productsById.entries()) {
    if (!referencedIds.has(id)) continue;
    itemsById.set(id, item);
    allItems.push(item);
  }

  if (allItems.length === 0) {
    return createEmptyCatalogue();
  }

  const collectionsById = new Map();
  const addCollection = (id, title, description, items) => {
    const col = { id, title, description, items, itemIds: items.map((item) => item.id) };
    collectionsById.set(id, col);
    return col;
  };

  addCollection('all-products', 'All products', 'Explore everything currently available.', allItems);
  for (const { meta, items } of parsedSections) {
    addCollection(meta.id, meta.title, meta.description, items);
  }

  const latestItems = collectionsById.get('new-arrivals')?.items || [];
  const dealItems = collectionsById.get('latest-deals')?.items || [];
  const bestSellerItems = collectionsById.get('best-sellers')?.items || [];
  const primaryCategory = categories[0]?.name || '';

  const posters = [];
  const seenPosterSections = new Set();
  for (const rawPoster of payload.posters) {
    if (posters.length >= MAX_POSTERS) break;
    if (!rawPoster || typeof rawPoster !== 'object' || Array.isArray(rawPoster)) continue;
    const sectionId = typeof rawPoster.sectionId === 'string' ? rawPoster.sectionId : '';
    const coverId = typeof rawPoster.coverId === 'string' ? rawPoster.coverId : '';
    if (
      !sectionId ||
      sectionId === 'all-products' ||
      sectionId.startsWith(SEASON_SECTION_PREFIX) ||
      seenPosterSections.has(sectionId)
    ) {
      continue;
    }
    const col = collectionsById.get(sectionId);
    const sectionItemsById = sectionItemMaps.get(sectionId);
    if (!col || !sectionItemsById) continue;
    const coverItem = sectionItemsById.get(coverId);
    if (!coverItem) continue;
    seenPosterSections.add(sectionId);
    const palette = POSTER_PALETTES[posters.length % POSTER_PALETTES.length];
    posters.push({
      id: `poster-${sectionId}`,
      collectionId: sectionId,
      title: col.title,
      subtitle: getPosterSubtitle(sectionId, col.items),
      coverItem,
      bg: palette.bg,
      ink: palette.ink,
      subInk: palette.subInk,
    });
  }

  const deckGroups = [];
  const seenDeckSections = new Set();
  for (const rawDeck of payload.decks) {
    if (deckGroups.length >= MAX_DECKS) break;
    if (!rawDeck || typeof rawDeck !== 'object' || Array.isArray(rawDeck)) continue;
    const sectionId = typeof rawDeck.sectionId === 'string' ? rawDeck.sectionId : '';
    if (
      !sectionId ||
      sectionId === 'all-products' ||
      sectionId.startsWith(SEASON_SECTION_PREFIX) ||
      seenDeckSections.has(sectionId)
    ) {
      continue;
    }
    if (!Array.isArray(rawDeck.items)) continue;
    const col = collectionsById.get(sectionId);
    const sectionItemsById = sectionItemMaps.get(sectionId);
    if (!col || !sectionItemsById) continue;

    const tiles = [];
    const seenTileIds = new Set();
    for (const itemId of rawDeck.items) {
      if (tiles.length >= MAX_DECK_TILES) break;
      if (typeof itemId !== 'string' || seenTileIds.has(itemId)) continue;
      const item = sectionItemsById.get(itemId);
      if (!item) continue;
      seenTileIds.add(item.id);
      tiles.push(item);
    }

    if (tiles.length === 0) continue;
    seenDeckSections.add(sectionId);
    deckGroups.push({
      id: `deck-${sectionId}`,
      collectionId: sectionId,
      title: col.title,
      items: tiles,
    });
  }

  let featuredDeal = null;
  const featuredDealId = typeof payload.featuredDealId === 'string' ? payload.featuredDealId : '';
  if (featuredDealId) {
    const dealItem = sectionItemMaps.get('latest-deals')?.get(featuredDealId);
    if (
      dealItem &&
      dealItem.id === featuredDealId &&
      dealItem.type === 'physical' &&
      dealItem.imageUrl
    ) {
      const pricePaise = parseSafePaise(dealItem.price);
      const compareAtPaise =
        dealItem.compareAtPrice !== null ? parseSafePaise(dealItem.compareAtPrice) : null;
      if (
        pricePaise !== null &&
        compareAtPaise !== null &&
        pricePaise > 0 &&
        compareAtPaise > pricePaise
      ) {
        const savingsPaise = compareAtPaise - pricePaise;
        featuredDeal = {
          item: dealItem,
          priceText: formatPaiseInr(pricePaise),
          mrpText: formatPaiseInr(compareAtPaise),
          savingsPaise,
          savingsText: formatPaiseInr(savingsPaise),
        };
      }
    }
  }

  return {
    latestItems,
    dealItems,
    bestSellerItems,
    allItems,
    itemsById,
    categories,
    primaryCategory,
    collections: [...collectionsById.values()],
    collectionsById,
    posters,
    deckGroups,
    featuredDeal,
    seasonalCollection,
  };
}

export function getItemCategoriesForFilter(items) {
  if (!Array.isArray(items) || items.length < 2) return [];
  const counts = new Map();
  for (const item of items) {
    const labels =
      item.nonOtherCategories.length > 0
        ? item.nonOtherCategories
        : item.category.length > 0
          ? ['Other']
          : [];
    const seen = new Set();
    for (const label of labels) {
      const key = label.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      if (!counts.has(key)) counts.set(key, { label, count: 0 });
      counts.get(key).count += 1;
    }
  }

  return [...counts.values()]
    .filter(({ count }) => count > 0 && count < items.length)
    .map(({ label }) => label)
    .sort((a, b) => {
      if (isOtherCategory(a)) return 1;
      if (isOtherCategory(b)) return -1;
      return a.localeCompare(b);
    });
}

export function itemMatchesCategory(item, category) {
  if (!category || category === 'all') return true;
  const target = category.toLowerCase();
  if (target === 'other') {
    return item.nonOtherCategories.length === 0 && item.category.length > 0;
  }
  return item.nonOtherCategories.some((c) => c.toLowerCase() === target);
}

export function getRelatedItems(allItems, item, count = 4) {
  if (!Array.isArray(allItems) || !item) return [];
  const itemCats = new Set(item.nonOtherCategories.map((c) => c.toLowerCase()));
  const sharedCat = [];
  const sameType = [];
  const otherProduct = [];
  const sameProductVariant = [];

  for (const candidate of allItems) {
    if (candidate.id === item.id) continue;
    if (candidate.productId === item.productId) {
      sameProductVariant.push(candidate);
      continue;
    }
    let overlap = 0;
    for (const cat of candidate.nonOtherCategories) {
      if (itemCats.has(cat.toLowerCase())) overlap += 1;
    }
    if (overlap > 0) {
      sharedCat.push({ candidate, overlap });
    } else if (candidate.type === item.type) {
      sameType.push(candidate);
    } else {
      otherProduct.push(candidate);
    }
  }

  sharedCat.sort((a, b) => b.overlap - a.overlap);
  return [
    ...sharedCat.map((entry) => entry.candidate),
    ...sameType,
    ...otherProduct,
    ...sameProductVariant,
  ].slice(0, count);
}

export function getMoreExploreItems(allItems, excludeIds, count = 4) {
  if (!Array.isArray(allItems) || allItems.length === 0) return [];
  const excluded = new Set(excludeIds);
  const buckets = new Map();
  const uncategorized = [];

  for (const item of allItems) {
    if (excluded.has(item.id)) continue;
    const primary = item.nonOtherCategories[0];
    if (!primary) {
      uncategorized.push(item);
      continue;
    }
    const key = primary.toLowerCase();
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(item);
  }

  const queues = [...buckets.values()];
  if (uncategorized.length > 0) queues.push(uncategorized);

  const picks = [];
  let idx = 0;
  while (picks.length < count) {
    let added = false;
    for (const q of queues) {
      if (idx < q.length && picks.length < count) {
        picks.push(q[idx]);
        added = true;
      }
    }
    if (!added) break;
    idx += 1;
  }
  return picks;
}
