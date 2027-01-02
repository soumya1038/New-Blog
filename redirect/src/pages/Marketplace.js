import { marketplaceProductPath, needsProductSelection } from '../utils/marketplaceProductPath';
import useMarketplacePreview from '../hooks/useMarketplacePreview';
import React, { useState, useEffect, useCallback, useContext, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate, useNavigationType, useSearchParams } from 'react-router-dom';
import { Search, SlidersHorizontal, X } from 'lucide-react';
import { AuthContext }     from '../context/AuthContext';
import api                 from '../services/api';
import ProductCard         from '../components/ProductCard';
import { BrowseSponsored } from '../components/SponsoredProducts';
import { useCatalogPilotAvailability } from '../components/CatalogPilotLink';
import CartDrawer          from '../components/CartDrawer';
import MarketplaceState    from '../components/MarketplaceState';
import SellerDialog        from '../components/seller/SellerDialog';
import '../components/LekhorinCatalog.css';
import CatalogueShowcase from '../components/CatalogueShowcase';
import '../components/MarketplaceTheme.css';
import { addGuestCartItem, getGuestCartCount } from '../utils/guestCart';
import { loadVisibleHistory } from '../utils/marketplaceAvailability';
import {
  checkoutAddressLimits,
  getCheckoutAddressStorageKey,
  readCheckoutAddresses,
  writeCheckoutAddresses,
} from '../utils/checkoutAddressStorage';
import { readSessionJson, writeSessionJson } from '../utils/sessionBackedStorage';
import { getSafeImageUrl } from '../utils/safeMediaUrls';
import { StoreIcon } from '../components/icons/StoreIcon';
import { FaBell, FaBolt, FaBookmark, FaBoxOpen, FaChevronDown, FaChevronRight, FaClock, FaExternalLinkAlt, FaFilePdf, FaMapMarkerAlt, FaShoppingBag, FaShoppingCart, FaSpinner, FaStore, FaTag, FaTimes, FaTrash, FaUserCircle, FaWrench } from 'react-icons/fa';

const TYPES = [
  { value: '',         label: 'All',      icon: FaShoppingBag },
  { value: 'saved',    label: 'Saved',    icon: FaBookmark },
  { value: 'digital',  label: 'Digital',  icon: FaFilePdf },
  { value: 'physical', label: 'Physical', icon: FaBoxOpen },
  { value: 'service',  label: 'Services', icon: FaWrench },
  { value: 'external', label: 'External', icon: FaExternalLinkAlt },
];

const collections = [
  ['', 'All products'], ['deals', 'Deals'], ['bestsellers', 'Best sellers'], ['local', 'Local goods'],
];
const SORT_OPTIONS = [
  { value: 'newest',     label: 'Newest'             },
  { value: 'popular',    label: 'Most popular'       },
  { value: 'rating',     label: 'Top rated'          },
  { value: 'price_asc',  label: 'Price: Low to High' },
  { value: 'price_desc', label: 'Price: High to Low' },
];
const RELEVANCE_SORT_OPTION = { value: 'relevance', label: 'Relevance' };
const SORT_LABELS = {
  relevance: 'Relevance',
  newest: 'Newest',
  popular: 'Most popular',
  rating: 'Top rated',
  price_asc: 'Price: Low to High',
  price_desc: 'Price: High to Low',
};
const RATING_OPTIONS = [
  { value: '',    label: 'Any'  },
  { value: '3',   label: '3+'   },
  { value: '4',   label: '4+'   },
  { value: '4.5', label: '4.5+' },
];
const MANAGED_FILTER_KEYS = ['q', 'category', 'type', 'collection', 'minPrice', 'maxPrice', 'isFree', 'rating', 'sort'];
const VALID_TYPES = new Set(TYPES.map(item => item.value));
const VALID_COLLECTIONS = new Set(collections.map(([key]) => key));
const VALID_RATINGS = new Set(['3', '4', '4.5']);
const EXPLICIT_SORT_VALUES = new Set(SORT_OPTIONS.map(option => option.value));
const MAX_FILTER_PRICE = 10000000;
const VALID_PRICE_PATTERN = /^\d+(?:\.\d{1,2})?$/;
const EMPTY_NAVIGATION = { trail: [], categories: [] };
const EMPTY_FILTER_DRAFT = {
  type: '',
  collection: '',
  category: '',
  sort: '',
  rating: '',
  minPrice: '',
  maxPrice: '',
  isFree: false,
};
const RESET_FILTER_PATCH = {
  search: '',
  category: '',
  collection: '',
  type: '',
  minPrice: '',
  maxPrice: '',
  isFree: false,
  rating: '',
  sort: '',
};

const SEARCH_DEBOUNCE_MS = 1500;
const SEARCH_MIN_CHARS = 2;
const MARKETPLACE_SEARCH_SLOT_ID = 'marketplace-search-slot';
const MARKETPLACE_SEARCH_SLOT_EVENT = 'lekhon:marketplace-search-slot';
const MARKETPLACE_PROFILE_EVENT = 'lekhon:marketplace-open-profile';
const MARKETPLACE_CART_EVENT = 'lekhon:marketplace-open-cart';
const MARKETPLACE_REQUEST_TIMEOUT_MS = 15000;
const SAVED_TYPE_FILTER = 'saved';
const PERSONALIZATION_KEY = 'lekhon-marketplace-personalization:v1';
const PERSONALIZATION_LIMITS = {
  searches: 12,
  products: 20,
};
const MARKETPLACE_NOTIFICATION_TYPES = new Set([
  'seller_approved',
  'seller_rejected',
  'seller_application_submitted',
  'seller_application_withdrawn',
  'new_order',
  'order_shipped',
  'order_delivered',
  'new_review',
  'refund_requested',
  'payout_processed',
]);
const MARKETPLACE_NOTIFICATION_KEYWORDS = ['seller', 'order', 'payout', 'refund', 'review', 'product'];

const emptyPersonalization = {
  version: 1,
  recentSearches: [],
  recentProducts: [],
  recommendedProducts: [],
  categoryCounts: {},
  typeCounts: {},
};

const loadPersonalization = () => {
  const parsed = readSessionJson(PERSONALIZATION_KEY, emptyPersonalization);
  return {
    ...emptyPersonalization,
    ...parsed,
    recentSearches: Array.isArray(parsed.recentSearches) ? parsed.recentSearches.slice(0, PERSONALIZATION_LIMITS.searches) : [],
    recentProducts: Array.isArray(parsed.recentProducts) ? parsed.recentProducts.slice(0, PERSONALIZATION_LIMITS.products) : [],
    recommendedProducts: Array.isArray(parsed.recommendedProducts) ? parsed.recommendedProducts.slice(0, PERSONALIZATION_LIMITS.products) : [],
    categoryCounts: parsed.categoryCounts && typeof parsed.categoryCounts === 'object' ? parsed.categoryCounts : {},
    typeCounts: parsed.typeCounts && typeof parsed.typeCounts === 'object' ? parsed.typeCounts : {},
  };
};

const savePersonalization = (value) => {
  writeSessionJson(PERSONALIZATION_KEY, value);
};

const addRecentSearch = (state, query) => {
  const value = String(query || '').trim();
  if (!value) return state;
  return {
    ...state,
    recentSearches: [
      { value, ts: Date.now() },
      ...state.recentSearches.filter(item => item.value.toLowerCase() !== value.toLowerCase()),
    ].slice(0, PERSONALIZATION_LIMITS.searches),
  };
};

const addProductSignal = (state, product) => {
  if (!product?._id) return state;
  const nextCategoryCounts = { ...state.categoryCounts };
  const nextTypeCounts = { ...state.typeCounts };
  (product.category || []).forEach(category => {
    nextCategoryCounts[category] = (nextCategoryCounts[category] || 0) + 1;
  });
  if (product.type) nextTypeCounts[product.type] = (nextTypeCounts[product.type] || 0) + 1;

  return {
    ...state,
    categoryCounts: nextCategoryCounts,
    typeCounts: nextTypeCounts,
    recentProducts: [
      {
        id: product._id,
        title: product.title,
        slug: product.slug,
        thumbnail: getSafeImageUrl(product.thumbnail),
        price: product.price,
        type: product.type,
        viewedAt: Date.now(),
      },
      ...state.recentProducts.filter(item => item.id !== product._id),
    ].slice(0, PERSONALIZATION_LIMITS.products),
  };
};

const getMarketplaceErrorType = (error) => {
  const status = error?.response?.status;
  const code = String(error?.code || '').toUpperCase();
  const message = String(error?.message || '').toLowerCase();

  if (code === 'ECONNABORTED' || code === 'ETIMEDOUT' || status === 408 || status === 504 || message.includes('timeout')) {
    return 'timeout';
  }

  if (!error?.response || code === 'ERR_NETWORK' || message.includes('network')) {
    return 'network-error';
  }

  if (status >= 500) {
    return 'server-error';
  }

  return 'server-error';
};

const isMarketplaceNotification = (notification = {}) => {
  if (MARKETPLACE_NOTIFICATION_TYPES.has(notification.type)) return true;
  const text = `${notification.type || ''} ${notification.message || ''}`.toLowerCase();
  return MARKETPLACE_NOTIFICATION_KEYWORDS.some(keyword => text.includes(keyword));
};

const QUICK_PREVIEW_CAROUSEL_MS = 2000;
const QUICK_PREVIEW_DETAIL_TAP_MS = 520;
const QUICK_PREVIEW_UNSELECTED_VALUE = '__unselected__';

const formatPreviewOptionLabel = (option = {}, productType = '') => {
  const label = String(option.title || '').trim() || (option.variantId ? 'Option' : 'Standard');
  const optionPrice = Number.isFinite(Number(option.price)) ? Number(option.price) : null;
  const priceText = optionPrice === null
    ? ''
    : optionPrice === 0
      ? 'Free'
      : formatProductPrice(optionPrice);
  const availabilityText = option.available || productType === 'external'
    ? ''
    : productType === 'digital'
      ? 'Download unavailable'
      : 'Out of stock';
  return [label, priceText, availabilityText].filter(Boolean).join(' — ');
};

const formatProductPrice = (value = 0) => `Rs. ${Number(value || 0).toLocaleString('en-IN')}`;
const isLekhorinDevEnvironment = () => {
  if (process.env.NODE_ENV !== 'production') return true;
  return typeof window !== 'undefined'
    && String(window.location?.hostname || '').toLowerCase() === 'lekhon-development.netlify.app';
};
const isValidLekhorinWallet = (data) => Boolean(
  data
  && data.simulation === true
  && data.billingEnabled === false
  && Number.isSafeInteger(data.balanceMinor)
  && data.balanceMinor >= 0
);
const formatLekhorinMinor = (balanceMinor) => {
  const whole = Math.floor(balanceMinor / 100);
  const fraction = String(balanceMinor % 100).padStart(2, '0');
  return `${whole.toLocaleString('en-IN')}.${fraction}`;
};
const LekhorinIcon = () => (
  <svg
    className="lekhorin-catalog__icon"
    width="28"
    height="28"
    viewBox="0 0 32 32"
    fill="none"
    aria-hidden="true"
    focusable="false"
  >
    <circle
      cx="16"
      cy="16"
      r="13.5"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeDasharray="62 5 11 4"
      strokeLinecap="round"
      transform="rotate(-28 16 16)"
    />
    <circle
      cx="16"
      cy="16"
      r="10.2"
      stroke="currentColor"
      strokeWidth="0.95"
      strokeOpacity="0.52"
      strokeDasharray="36 4 19 3"
      strokeLinecap="round"
      transform="rotate(34 16 16)"
    />
    <path
      d="M12.6 9.6v12.2h7.6"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx="22.8" cy="10.4" r="1.4" fill="currentColor" />
  </svg>
);
const getArray = (value) => (Array.isArray(value) ? value : []);
const getWishlistItems = (data = {}) => getArray(data.ids || data.products || data.items || data.wishlist);
const getWishlistProduct = (item = {}) => item.product || item.productId || item;
const getProductId = (product = {}) => {
  if (!product) return '';
  if (typeof product === 'string' || typeof product === 'number') return String(product);
  const id = product._id || product.id || product.productId;
  if (!id) return '';
  if (typeof id === 'object') return getProductId(id);
  return String(id);
};
const getWishlistProductIds = (data = {}) => new Set(
  getWishlistItems(data)
    .map(item => getProductId(getWishlistProduct(item)))
    .filter(Boolean)
);
const markProductsWithWishlist = (items = [], savedProductIds = new Set()) => getArray(items).map(product => ({
  ...product,
  isWishlisted: Boolean(product.isWishlisted || product.wishlisted || product.saved || savedProductIds.has(getProductId(product))),
}));
const normalizeSavedProduct = (item = {}) => {
  const product = getWishlistProduct(item);
  if (!product?._id && !product?.id) return null;
  return {
    ...product,
    _id: product._id || product.id,
    isWishlisted: true,
  };
};

const normalizeCategory = (raw) => {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 80 || trimmed.includes(',')) return '';
  return trimmed;
};

const validateSinglePrice = (raw, label) => {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return { valid: true, value: '', numeric: null, error: '' };
  if (!VALID_PRICE_PATTERN.test(trimmed)) {
    if (trimmed.startsWith('-')) {
      return { valid: false, value: trimmed, numeric: null, error: `${label} must be 0 or greater.` };
    }
    if (/^\d+\.\d{3,}$/.test(trimmed)) {
      return { valid: false, value: trimmed, numeric: null, error: `${label} can have at most 2 decimal places.` };
    }
    return { valid: false, value: trimmed, numeric: null, error: `Enter a valid ${label.toLowerCase()} (nonnegative, up to 2 decimals).` };
  }
  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric) || numeric < 0) {
    return { valid: false, value: trimmed, numeric: null, error: `${label} must be 0 or greater.` };
  }
  if (numeric > MAX_FILTER_PRICE) {
    return { valid: false, value: trimmed, numeric: null, error: `${label} must be Rs. 10,000,000 or less.` };
  }
  return { valid: true, value: trimmed, numeric, error: '' };
};

const validatePriceDraft = (minRaw, maxRaw) => {
  const minResult = validateSinglePrice(minRaw, 'Minimum price');
  if (!minResult.valid) {
    return { valid: false, field: 'minPrice', message: minResult.error };
  }
  const maxResult = validateSinglePrice(maxRaw, 'Maximum price');
  if (!maxResult.valid) {
    return { valid: false, field: 'maxPrice', message: maxResult.error };
  }
  if (minResult.numeric !== null && maxResult.numeric !== null && minResult.numeric > maxResult.numeric) {
    return {
      valid: false,
      field: 'minPrice',
      message: 'Minimum price cannot be greater than maximum price.',
      markBoth: true,
    };
  }
  return {
    valid: true,
    minPrice: minResult.value,
    maxPrice: maxResult.value,
    field: '',
    message: '',
    markBoth: false,
  };
};

const getDefaultSort = ({ search = '', collection = '', type = '' } = {}) => {
  if (type === SAVED_TYPE_FILTER) return 'newest';
  if (search) return 'relevance';
  if (collection === 'bestsellers') return 'popular';
  return 'newest';
};

const getEffectiveSort = ({ search = '', collection = '', type = '', sort = '' } = {}) => {
  if (EXPLICIT_SORT_VALUES.has(sort)) return sort;
  return getDefaultSort({ search, collection, type });
};

const parseFiltersFromSearchParams = (params) => {
  const search = String(params.get('q') || '').trim();
  const rawType = String(params.get('type') || '').trim().toLowerCase();
  const type = VALID_TYPES.has(rawType) ? rawType : '';
  const isSaved = type === SAVED_TYPE_FILTER;

  const rawCollection = String(params.get('collection') || '').trim().toLowerCase();
  const validCollection = VALID_COLLECTIONS.has(rawCollection) ? rawCollection : '';
  const collection = (search || isSaved) ? '' : validCollection;

  const category = isSaved ? '' : normalizeCategory(params.get('category'));

  const rawRating = String(params.get('rating') || '').trim();
  const rating = (!isSaved && VALID_RATINGS.has(rawRating)) ? rawRating : '';

  const isFree = params.get('isFree') === 'true';

  const minCheck = validateSinglePrice(params.get('minPrice'), 'Minimum price');
  const maxCheck = validateSinglePrice(params.get('maxPrice'), 'Maximum price');
  let minPrice = minCheck.valid ? minCheck.value : '';
  let maxPrice = maxCheck.valid ? maxCheck.value : '';
  if (minPrice !== '' && maxPrice !== '' && Number(minPrice) > Number(maxPrice)) {
    minPrice = '';
    maxPrice = '';
  }

  const rawSort = String(params.get('sort') || '').trim();
  const sort = EXPLICIT_SORT_VALUES.has(rawSort) ? rawSort : '';

  return {
    search,
    category,
    collection,
    type,
    minPrice,
    maxPrice,
    isFree,
    rating,
    sort,
  };
};

const serializeFiltersKey = (filters) => JSON.stringify([
  filters.search,
  filters.category,
  filters.collection,
  filters.type,
  filters.minPrice,
  filters.maxPrice,
  filters.isFree,
  filters.rating,
  filters.sort,
]);

const parseFiltersKey = (key) => {
  const [search, category, collection, type, minPrice, maxPrice, isFree, rating, sort] = JSON.parse(key);
  return { search, category, collection, type, minPrice, maxPrice, isFree, rating, sort };
};

const buildNextSearchParams = (currentParams, patch) => {
  const next = new URLSearchParams(currentParams);
  const current = parseFiltersFromSearchParams(currentParams);
  const merged = { ...current, ...patch };

  const search = String(merged.search || '').trim();
  const rawType = String(merged.type || '').trim().toLowerCase();
  const type = VALID_TYPES.has(rawType) ? rawType : '';
  const isSaved = type === SAVED_TYPE_FILTER;
  const category = isSaved ? '' : normalizeCategory(merged.category);
  const rawCollection = String(merged.collection || '').trim().toLowerCase();
  const collection = (search || isSaved) ? '' : (VALID_COLLECTIONS.has(rawCollection) ? rawCollection : '');
  const rawRating = String(merged.rating || '').trim();
  const rating = (!isSaved && VALID_RATINGS.has(rawRating)) ? rawRating : '';
  const minPrice = String(merged.minPrice ?? '').trim();
  const maxPrice = String(merged.maxPrice ?? '').trim();
  const isFree = Boolean(merged.isFree);
  const defaultSort = getDefaultSort({ search, collection, type });
  const rawSort = String(merged.sort || '').trim();
  const sort = (EXPLICIT_SORT_VALUES.has(rawSort) && rawSort !== defaultSort) ? rawSort : '';

  MANAGED_FILTER_KEYS.forEach(key => next.delete(key));
  if (search) next.set('q', search);
  if (category) next.set('category', category);
  if (type) next.set('type', type);
  if (collection) next.set('collection', collection);
  if (minPrice !== '') next.set('minPrice', minPrice);
  if (maxPrice !== '') next.set('maxPrice', maxPrice);
  if (isFree) next.set('isFree', 'true');
  if (rating) next.set('rating', rating);
  if (sort) next.set('sort', sort);
  return next;
};

const normalizeNavigation = (raw) => {
  if (!raw || typeof raw !== 'object') return EMPTY_NAVIGATION;
  const seenTrail = new Set();
  const trail = getArray(raw.trail)
    .map(normalizeCategory)
    .filter(item => {
      if (!item) return false;
      const key = item.toLowerCase();
      if (seenTrail.has(key)) return false;
      seenTrail.add(key);
      return true;
    });

  const seenCategories = new Set();
  const categories = getArray(raw.categories)
    .map(item => {
      if (!item || typeof item !== 'object') return null;
      const label = normalizeCategory(item.label);
      const rawCount = Number(item.count);
      const count = Number.isFinite(rawCount) && rawCount >= 0 ? Math.floor(rawCount) : null;
      if (!label || count === null) return null;
      return { label, count };
    })
    .filter(item => {
      if (!item) return false;
      const key = item.label.toLowerCase();
      if (seenCategories.has(key)) return false;
      seenCategories.add(key);
      return true;
    });

  return { trail, categories };
};

const filterSavedProducts = (items = [], filters = {}) => {
  const search = String(filters.search || '').trim().toLowerCase();
  const minPrice = filters.minPrice === '' ? null : Number(filters.minPrice);
  const maxPrice = filters.maxPrice === '' ? null : Number(filters.maxPrice);
  const sort = getEffectiveSort({ ...filters, type: SAVED_TYPE_FILTER });

  const filtered = items.filter((product) => {
    if (product.soldOut && (Number.isFinite(minPrice) || Number.isFinite(maxPrice))) return false;
    const price = Number(product.price || 0);
    const haystack = [
      product.title,
      product.description,
      product.sellerId?.name,
      product.sellerId?.username,
      ...(product.category || []),
      ...(product.tags || []),
    ].filter(Boolean).join(' ').toLowerCase();

    if (search && !haystack.includes(search)) return false;
    if (Number.isFinite(minPrice) && price < minPrice) return false;
    if (Number.isFinite(maxPrice) && price > maxPrice) return false;
    if (filters.isFree && !product.isFree) return false;
    return true;
  });

  const sorted = [...filtered];
  if (sort === 'price_asc') sorted.sort((a, b) => Number(a.price || 0) - Number(b.price || 0));
  else if (sort === 'price_desc') sorted.sort((a, b) => Number(b.price || 0) - Number(a.price || 0));
  else if (sort === 'rating') sorted.sort((a, b) => Number(b.averageRating || 0) - Number(a.averageRating || 0));
  else if (sort === 'popular') sorted.sort((a, b) => Number(b.reviewCount || b.views || 0) - Number(a.reviewCount || a.views || 0));
  else sorted.sort((a, b) => new Date(b.createdAt || b.updatedAt || 0) - new Date(a.createdAt || a.updatedAt || 0));

  return sorted;
};

const MarketplaceLoading = ({ compact = false }) => (
  <div
    className={`marketplace-skeleton-grid${compact ? ' marketplace-skeleton-grid--compact' : ''}`}
    role="status"
    aria-live="polite"
    aria-label="Loading marketplace products"
  >
    {(compact ? [0, 1, 2] : [0, 1, 2, 3, 4, 5]).map((item) => (
      <div key={item} className="marketplace-product-skeleton">
        <span className="marketplace-skeleton-line marketplace-product-skeleton__image" />
        <div className="marketplace-product-skeleton__body">
          <span className="marketplace-skeleton-line marketplace-product-skeleton__seller" />
          <span className="marketplace-skeleton-line marketplace-product-skeleton__title" />
          <span className="marketplace-skeleton-line marketplace-product-skeleton__title marketplace-product-skeleton__title--short" />
          <div className="marketplace-product-skeleton__footer">
            <span className="marketplace-skeleton-line" />
            <span className="marketplace-skeleton-line" />
          </div>
        </div>
      </div>
    ))}
  </div>
);

const ProductQuickPreview = ({
  product,
  busy,
  actionError,
  actionNeedsRecheck,
  onClearError,
  onClose,
  onAddToCart,
  onBuyNow,
  onOpenDetail,
}) => {
  const preview = useMarketplacePreview(product);
  const status = preview?.status || 'idle';
  const previewProduct = preview?.product || null;
  const rawOptions = preview?.options;
  const selected = preview?.selected || null;
  const select = preview?.select;
  const retry = preview?.retry;
  const changed = Boolean(preview?.changed);

  const isLoading = status === 'idle' || status === 'loading';
  const isError = status === 'error';
  const isReady = status === 'ready' && Boolean(previewProduct);
  const isMissing = status === 'missing' || (status === 'ready' && !previewProduct);

  const selectableOptions = useMemo(
    () => (isReady && Array.isArray(rawOptions) ? rawOptions.filter(Boolean) : []),
    [isReady, rawOptions]
  );

  const [activeImage, setActiveImage] = useState(0);
  const lastTapRef = useRef(0);
  const selectedVariantId = selected ? String(selected.variantId ?? '') : '';

  const images = useMemo(() => {
    if (!isReady || !selected) return [];
    const gallery = Array.isArray(selected.images) ? selected.images : [];
    return [...new Set(gallery.map(getSafeImageUrl).filter(Boolean))].slice(0, 6);
  }, [isReady, selected]);

  const price = isReady && selected && Number.isFinite(Number(selected.price))
    ? Number(selected.price)
    : null;
  const compareAtPrice = isReady && selected && Number.isFinite(Number(selected.compareAtPrice))
    ? Number(selected.compareAtPrice)
    : 0;
  const isFree = price === 0;
  const discountPct = isReady && !isFree && price !== null && compareAtPrice > price
    ? Math.round(((compareAtPrice - price) / compareAtPrice) * 100)
    : 0;
  const seller = product?.sellerId || {};
  const safeSellerProfileImage = getSafeImageUrl(seller.profileImage);
  const isExternal = isReady && previewProduct.type === 'external';
  const isDigital = isReady && previewProduct.type === 'digital';
  const isSoldOut = Boolean(isReady && !isExternal && selected && !selected.available);
  const isAvailable = Boolean(isReady && !isExternal && selected && selected.available === true);
  const minimumOrderQuantity = Math.max(1, Number(previewProduct?.minimumOrderQuantity) || 1);
  const hasVariants = isReady && (
    selectableOptions.length > 1 || selectableOptions.some(option => Boolean(option?.variantId))
  );
  const showOptionSelector = isReady && (hasVariants || (!selected && selectableOptions.length > 0));
  const requiresDetailRoute = isExternal || hasVariants || minimumOrderQuantity > 1;
  const displayTitle = isReady
    ? (String(selected?.title || '').trim() || previewProduct.title || '')
    : '';
  const shownImage = images[activeImage] || images[0] || '';
  const selectId = previewProduct?._id ? `quick-preview-variant-${previewProduct._id}` : 'quick-preview-variant';

  const detailProduct = useMemo(() => {
    if (!isReady) return null;
    const freshImages = Array.isArray(selected?.images) ? selected.images : [];
    return {
      ...product,
      _id: previewProduct._id,
      title: previewProduct.title,
      slug: previewProduct.slug,
      type: previewProduct.type,
      currency: previewProduct.currency,
      minimumOrderQuantity,
      physical: product?.physical
        ? { ...product.physical, minimumOrderQuantity }
        : product?.physical,
      variantListings: hasVariants ? selectableOptions : [],
      external: undefined,
      dealVariantId: undefined,
      selectedVariantId,
      price: price ?? 0,
      compareAtPrice,
      isFree,
      soldOut: isSoldOut,
      images: freshImages,
      thumbnail: getSafeImageUrl(freshImages[0]) || '',
    };
  }, [
    compareAtPrice,
    hasVariants,
    isFree,
    isReady,
    isSoldOut,
    minimumOrderQuantity,
    previewProduct,
    price,
    product,
    selectableOptions,
    selected,
    selectedVariantId,
  ]);

  const canOpenDetail = Boolean(isReady && selected && detailProduct?.slug);

  useEffect(() => {
    setActiveImage(0);
  }, [previewProduct?._id, selectedVariantId, status]);

  useEffect(() => {
    if (images.length < 2) return undefined;
    const interval = window.setInterval(() => {
      setActiveImage(index => (index + 1) % images.length);
    }, QUICK_PREVIEW_CAROUSEL_MS);
    return () => window.clearInterval(interval);
  }, [images]);

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const handleCardClick = (event) => {
    event.stopPropagation();
    if (event.target instanceof Element && event.target.closest('button, a, select, label, option, input')) return;
    if (!canOpenDetail) return;
    const now = Date.now();
    if (now - lastTapRef.current <= QUICK_PREVIEW_DETAIL_TAP_MS) {
      onOpenDetail(detailProduct);
      lastTapRef.current = 0;
      return;
    }
    lastTapRef.current = now;
  };

  const handleBackdropClose = (event) => {
    const isBackdrop = event.target === event.currentTarget ||
      (event.target instanceof Element && event.target.classList.contains('marketplace-quick-preview__glass'));

    if (!isBackdrop) return;
    event.preventDefault();
    onClose();
  };

  const stopPreviewEvent = (event) => {
    event.stopPropagation();
  };

  const handleVariantChange = (event) => {
    const nextVariantId = event.target.value;
    if (nextVariantId === QUICK_PREVIEW_UNSELECTED_VALUE) return;
    setActiveImage(0);
    onClearError?.();
    select?.(nextVariantId);
  };

  const handleRecheck = () => {
    onClearError?.();
    retry?.();
  };

  if (!product) return null;

  return (
    <div
      className="marketplace-quick-preview"
      role="dialog"
      aria-modal="true"
      aria-label={displayTitle ? `${displayTitle} quick preview` : 'Product quick preview'}
      onClick={handleBackdropClose}
    >
      <div className="marketplace-quick-preview__glass" aria-hidden="true" />
      <article
        className="marketplace-quick-preview__card"
        style={{ overflowY: 'auto', overscrollBehavior: 'contain' }}
        onClick={handleCardClick}
        onPointerDown={stopPreviewEvent}
        onMouseDown={stopPreviewEvent}
        onTouchStart={stopPreviewEvent}
      >
        <button
          type="button"
          className="marketplace-quick-preview__close"
          onClick={onClose}
          aria-label="Close product preview"
        >
          <FaTimes size={13} />
        </button>

        <div className="marketplace-quick-preview__media">
          {shownImage ? (
            <img src={shownImage} alt={displayTitle} referrerPolicy="no-referrer" />
          ) : (
            <div className="marketplace-quick-preview__empty-media">
              {isLoading ? <FaSpinner className="animate-spin" size={24} aria-hidden="true" /> : <FaShoppingBag size={30} />}
            </div>
          )}
          {discountPct > 0 && (
            <span className="marketplace-quick-preview__discount">-{discountPct}%</span>
          )}
        </div>

        {images.length > 1 && (
          <div className="marketplace-quick-preview__dots" aria-label="Product image carousel">
            {images.map((image, index) => (
              <button
                key={`${image}-${index}`}
                type="button"
                className={index === activeImage ? 'is-active' : ''}
                onClick={() => setActiveImage(index)}
                aria-label={`Show product image ${index + 1}`}
              />
            ))}
          </div>
        )}

        <div className="marketplace-quick-preview__body">
          {isLoading ? (
            <>
              <p role="status" className="text-sm text-[var(--sd-text-secondary)]">
                Loading latest product details...
              </p>
            </>
          ) : isError ? (
            <>
              <p role="alert" className="text-sm text-[var(--sd-danger)]">
                Could not load the latest price and availability.
              </p>
              <div className="marketplace-quick-preview__actions">
                <button
                  type="button"
                  className="marketplace-quick-preview__button marketplace-quick-preview__button--primary col-span-full w-full"
                  onClick={handleRecheck}
                >
                  Retry
                </button>
              </div>
            </>
          ) : isMissing ? (
            <p role="status" className="text-sm text-[var(--sd-text-secondary)]">
              This product is no longer available.
            </p>
          ) : (
            <>
              <div className="marketplace-quick-preview__seller">
                {safeSellerProfileImage ? (
                  <img src={safeSellerProfileImage} alt="" referrerPolicy="no-referrer" />
                ) : (
                  <span><FaStore size={10} /></span>
                )}
                <p>{seller.name || seller.username || 'Lekhon seller'}</p>
              </div>

              <h2>{displayTitle}</h2>

              <div className="marketplace-quick-preview__price-row">
                <div>
                  <strong>
                    {!selected
                      ? (showOptionSelector ? 'Select an option' : 'Unavailable')
                      : isSoldOut
                        ? (isDigital ? 'Download unavailable' : 'Out of stock')
                        : isFree
                          ? 'Free'
                          : price !== null
                            ? formatProductPrice(price)
                            : (isExternal ? 'External store' : 'Unavailable')}
                  </strong>
                  {selected && !isSoldOut && !isFree && price !== null && compareAtPrice > price && (
                    <span>{formatProductPrice(compareAtPrice)}</span>
                  )}
                </div>
                {canOpenDetail && <p>Double tap preview for details</p>}
              </div>

              {isExternal && (
                <p className="mt-1 text-xs text-[var(--sd-text-secondary)]">
                  Check availability and complete checkout on the external store.
                </p>
              )}

              {minimumOrderQuantity > 1 && (
                <p className="mt-1 text-xs text-[var(--sd-text-secondary)]">
                  Minimum order: {minimumOrderQuantity}
                </p>
              )}

              {showOptionSelector && (
                <div className="mt-2.5 flex flex-col gap-1" onClick={stopPreviewEvent}>
                  <label
                    htmlFor={selectId}
                    className="text-xs font-medium text-[var(--sd-text-secondary)]"
                  >
                    Option
                  </label>
                  <select
                    id={selectId}
                    value={selected ? selectedVariantId : QUICK_PREVIEW_UNSELECTED_VALUE}
                    onChange={handleVariantChange}
                    className="min-h-[44px] w-full rounded-lg border border-[var(--sd-border-strong)] bg-[var(--sd-bg-surface)] px-2.5 py-2 text-xs text-[var(--sd-text-primary)] focus:border-[var(--sd-brand-primary)] focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-[var(--sd-brand-primary)]"
                  >
                    {!selected && (
                      <option value={QUICK_PREVIEW_UNSELECTED_VALUE} disabled>
                        Select an option
                      </option>
                    )}
                    {selectableOptions.map((option) => {
                      const optionValue = String(option.variantId ?? '');
                      return (
                        <option key={optionValue || 'base'} value={optionValue}>
                          {formatPreviewOptionLabel(option, previewProduct.type)}
                        </option>
                      );
                    })}
                  </select>
                </div>
              )}

              {!selected ? (
                <p role="alert" className="mt-2 text-xs text-[var(--sd-danger)]">
                  {showOptionSelector
                    ? 'The previously selected option is no longer available. Choose a current option.'
                    : 'This option is currently unavailable. Recheck latest details.'}
                </p>
              ) : changed ? (
                <p role="status" className="mt-2 rounded-lg border border-[var(--sd-border-strong)] bg-[var(--sd-bg-surface)] px-2.5 py-1.5 text-xs text-[var(--sd-text-primary)]">
                  {isSoldOut
                    ? (isDigital
                      ? 'Availability changed since this card loaded. Download unavailable.'
                      : 'Availability changed since this card loaded. This option is currently out of stock.')
                    : 'Price or details changed since this card loaded. Review the latest option.'}
                </p>
              ) : null}

              {actionError && (
                <div className="mt-2 space-y-1">
                  <p role="alert" className="text-xs text-[var(--sd-danger)]">{actionError}</p>
                  <button
                    type="button"
                    className="text-xs font-semibold text-[var(--sd-brand-primary)] underline underline-offset-2 hover:opacity-80 focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-[var(--sd-brand-primary)]"
                    onClick={handleRecheck}
                  >
                    {actionNeedsRecheck ? 'Recheck latest details' : 'Recheck'}
                  </button>
                </div>
              )}

              {requiresDetailRoute ? (
                <div className="marketplace-quick-preview__actions">
                  <button
                    type="button"
                    className="marketplace-quick-preview__button marketplace-quick-preview__button--primary col-span-full w-full"
                    disabled={busy || !canOpenDetail}
                    onClick={() => {
                      if (!canOpenDetail) return;
                      onOpenDetail(detailProduct);
                    }}
                  >
                    View product
                  </button>
                </div>
              ) : (
                <>
                  <div className="marketplace-quick-preview__actions">
                    <button
                      type="button"
                      className="marketplace-quick-preview__button marketplace-quick-preview__button--secondary"
                      disabled={busy || !isAvailable || actionNeedsRecheck}
                      onClick={() => onAddToCart(detailProduct)}
                    >
                      <FaShoppingCart size={12} />
                      {isSoldOut
                        ? (isDigital ? 'Download unavailable' : 'Out of stock')
                        : !selected
                          ? 'Unavailable'
                          : busy
                            ? 'Adding...'
                            : 'Add to Cart'}
                    </button>
                    <button
                      type="button"
                      className="marketplace-quick-preview__button marketplace-quick-preview__button--primary"
                      disabled={busy || !isAvailable || actionNeedsRecheck}
                      onClick={() => onBuyNow(detailProduct)}
                    >
                      <FaBolt size={11} />
                      {busy ? 'Opening...' : 'Buy Now'}
                    </button>
                  </div>
                  {isSoldOut && !isDigital && canOpenDetail && (
                    <button
                      type="button"
                      className="mt-2 w-full text-center text-xs font-semibold text-[var(--sd-brand-primary)] underline underline-offset-2 hover:opacity-80 focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-[var(--sd-brand-primary)]"
                      onClick={() => {
                        if (!canOpenDetail) return;
                        onOpenDetail(detailProduct);
                      }}
                    >
                      View product for restock alerts
                    </button>
                  )}
                </>
              )}
              {!selected && !actionError && (
                <button
                  type="button"
                  className="mt-2 text-xs font-semibold text-[var(--sd-brand-primary)] underline underline-offset-2 hover:opacity-80 focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-[var(--sd-brand-primary)]"
                  onClick={handleRecheck}
                >
                  Recheck
                </button>
              )}
            </>
          )}
        </div>
      </article>
    </div>
  );
};

const Marketplace = () => {
  const { user } = useContext(AuthContext);
  const registeredUserId = user && !user.isGuest && user.role !== 'guest'
    ? String(user._id || user.id || '')
    : '';
  const apieCommerce = useCatalogPilotAvailability(user && !user.isGuest ? user._id || user.id : null,
    '/catalog/v1/buyer/availability');
  const navigate = useNavigate();
  const location = useLocation();
  const marketplaceEntryKey = location.key;
  const marketplaceNavigation = useNavigationType();
  const [searchParams, setSearchParams] = useSearchParams();
  const canonicalFilterKey = useMemo(
    () => serializeFiltersKey(parseFiltersFromSearchParams(searchParams)),
    [searchParams]
  );
  const filters = useMemo(() => parseFiltersKey(canonicalFilterKey), [canonicalFilterKey]);
  const searchParamsRef = useRef(searchParams);
  searchParamsRef.current = searchParams;
  const setSearchParamsRef = useRef(setSearchParams);
  setSearchParamsRef.current = setSearchParams;
  const filtersRef = useRef(filters);
  filtersRef.current = filters;

  const suggestionsRequestRef = useRef(0);
  const suggestionsAbortRef = useRef(null);
  const searchTimerRef = useRef(null);
  const previousEntryKeyRef = useRef(marketplaceEntryKey);
  const prevUrlSearchRef = useRef(filters.search);
  const lastSyncedInputRef = useRef(filters.search);
  const lastSelfSubmittedSearchRef = useRef(null);
  const walletRequestRef = useRef(0);
  const searchBoxRef = useRef(null);
  const loadMoreRef = useRef(null);
  const productsRequestRef = useRef(0);
  const productsAbortRef = useRef(null);
  const lastRequestFilterKeyRef = useRef(null);
  const fetchingProductsRef = useRef(false);
  const quickPreviewPendingRef = useRef(false);
  const quickPreviewRequestRef = useRef(0);
  const minPriceInputRef = useRef(null);
  const maxPriceInputRef = useRef(null);

  const [searchSlot,  setSearchSlot]  = useState(() => (
    typeof document !== 'undefined' ? document.getElementById(MARKETPLACE_SEARCH_SLOT_ID) : null
  ));
  const [products,    setProducts]    = useState([]);
  const [total,       setTotal]       = useState(0);
  const [navigation,  setNavigation]  = useState(EMPTY_NAVIGATION);
  const [page,        setPage]        = useState(1);
  const [pageLimit, setPageLimit] = useState({ pages: null, truncated: false });
  const [loading,     setLoading]     = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [marketplaceError, setMarketplaceError] = useState(null);
  const [cartOpen,    setCartOpen]    = useState(() => searchParams.get('cart') === 'review');
  const [cartCount,   setCartCount]   = useState(0);
  const [quickPreviewProduct, setQuickPreviewProduct] = useState(null);
  const [quickPreviewBusy, setQuickPreviewBusy] = useState(false);
  const [quickPreviewError, setQuickPreviewError] = useState('');
  const [quickPreviewNeedsRecheck, setQuickPreviewNeedsRecheck] = useState(false);
  const [filterOpen,  setFilterOpen]  = useState(false);
  const [filterDraft, setFilterDraft] = useState(EMPTY_FILTER_DRAFT);
  const [draftPriceError, setDraftPriceError] = useState({ field: '', message: '', markBoth: false });
  const [marketProfileOpen, setMarketProfileOpen] = useState(false);
  const [marketNotifications, setMarketNotifications] = useState([]);
  const [marketNotificationsLoading, setMarketNotificationsLoading] = useState(false);
  const [marketNotificationsError, setMarketNotificationsError] = useState('');
  const [addressManagerOpen, setAddressManagerOpen] = useState(false);
  const [savedAddresses, setSavedAddresses] = useState([]);
  const [editingAddressId, setEditingAddressId] = useState('');
  const [addressDraft, setAddressDraft] = useState({
    name: '',
    phone: '',
    addressLine1: '',
    addressLine2: '',
    city: '',
    district: '',
    state: '',
    pin: '',
    country: 'India',
  });
  const [searchInput, setSearchInput] = useState(filters.search);
  const [suggestions, setSuggestions] = useState([]);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);
  const [highlightedSuggestion, setHighlightedSuggestion] = useState(-1);
  const [personalization, setPersonalization] = useState(loadPersonalization);
  const [wallet, setWallet] = useState(null);

  const addressStorageKey = getCheckoutAddressStorageKey(user?._id);

  const updateFilterParams = useCallback((patch, { replace = false } = {}) => {
    const current = new URLSearchParams(searchParamsRef.current);
    const next = buildNextSearchParams(current, patch);
    if (next.toString() === current.toString()) return false;
    setSearchParamsRef.current(next, { replace });
    return true;
  }, []);

  const visibleSuggestions = useMemo(() => {
    if (searchInput.trim()) return suggestions;
    return personalization.recentSearches.map(item => ({
      type: 'recent',
      label: item.value,
      value: item.value,
    }));
  }, [personalization.recentSearches, searchInput, suggestions]);

  const updatePersonalization = useCallback((updater) => {
    setPersonalization(prev => {
      const next = updater(prev);
      savePersonalization(next);
      return next;
    });
  }, []);

  const applySearchPreview = useCallback((query) => {
    const normalized = String(query || '').trim();
    if (normalized === filtersRef.current.search) return;
    const patch = normalized ? { search: normalized, collection: '' } : { search: '' };
    const changed = updateFilterParams(patch, { replace: true });
    if (changed) {
      lastSelfSubmittedSearchRef.current = normalized;
    }
  }, [updateFilterParams]);

  const fetchProducts = useCallback(async (pg = 1, reset = false) => {
    const isFirstPage = reset || pg === 1;
    if (fetchingProductsRef.current && !isFirstPage) return;

    const requestId = productsRequestRef.current + 1;
    productsRequestRef.current = requestId;
    fetchingProductsRef.current = true;

    if (productsAbortRef.current && isFirstPage) {
      productsAbortRef.current.abort();
      productsAbortRef.current = null;
    }
    const controller = new AbortController();
    productsAbortRef.current = controller;

    const isFilterChange = isFirstPage && lastRequestFilterKeyRef.current !== canonicalFilterKey;
    if (isFirstPage) {
      lastRequestFilterKeyRef.current = canonicalFilterKey;
      setPageLimit({ pages: null, truncated: false });
      setMarketplaceError(null);
      if (isFilterChange) {
        setProducts([]);
        setTotal(0);
        setPage(1);
        setNavigation(EMPTY_NAVIGATION);
      }
      setLoading(true);
      setLoadingMore(false);
    } else {
      setLoadingMore(true);
    }

    try {
      if (filters.type === SAVED_TYPE_FILTER) {
        if (!user) {
          if (controller.signal.aborted || productsRequestRef.current !== requestId) return;
          setProducts([]);
          setTotal(0);
          setNavigation(EMPTY_NAVIGATION);
          setPage(1);
          setMarketplaceError(null);
          return;
        }

        const { data } = await api.get('/marketplace/wishlist', {
          timeout: MARKETPLACE_REQUEST_TIMEOUT_MS,
          signal: controller.signal,
        });
        if (controller.signal.aborted || productsRequestRef.current !== requestId) return;

        const savedProducts = getWishlistItems(data)
          .map(normalizeSavedProduct)
          .filter(Boolean);
        const nextProducts = filterSavedProducts(savedProducts, filters);

        setProducts(nextProducts);
        setTotal(nextProducts.length);
        setNavigation(EMPTY_NAVIGATION);
        setPage(1);
        setMarketplaceError(null);
        return;
      }

      const effectiveSort = getEffectiveSort(filters);
      const [sortField, sortOrder] = effectiveSort === 'price_asc'
        ? ['price', 'asc']
        : effectiveSort === 'price_desc'
          ? ['price', 'desc']
          : effectiveSort === 'relevance' && filters.search
            ? ['relevance', 'desc']
            : (effectiveSort === 'popular' || effectiveSort === 'rating' || effectiveSort === 'newest')
              ? [effectiveSort, 'desc']
              : ['newest', 'desc'];

      const params = {
        page:  pg,
        limit: 20,
        sort:  sortField,
        order: sortOrder,
        ...(isFirstPage && { includeCategories: 'true' }),
        ...(filters.collection && { collection: filters.collection }),
        ...(filters.type       && { type:       filters.type }),
        ...(filters.search     && { search:     filters.search }),
        ...(filters.category   && { category:   filters.category }),
        ...(filters.minPrice !== '' && { minPrice: filters.minPrice }),
        ...(filters.maxPrice !== '' && { maxPrice: filters.maxPrice }),
        ...(filters.isFree     && { isFree:     'true' }),
        ...(filters.rating     && { rating:     filters.rating }),
      };

      // The API owns publication. A recently stored page may include a revoked listing.
      const [marketplaceResult, wishlistResult] = await Promise.allSettled([
        api.get('/marketplace', {
          params,
          timeout: MARKETPLACE_REQUEST_TIMEOUT_MS,
          signal: controller.signal,
        }),
        user ? api.get('/marketplace/wishlist', {
          params: { summary: 'ids' },
          timeout: MARKETPLACE_REQUEST_TIMEOUT_MS,
          signal: controller.signal,
        }).then(response => response.data) : Promise.resolve(null),
      ]);
      if (controller.signal.aborted || productsRequestRef.current !== requestId) return;
      if (marketplaceResult.status === 'rejected') throw marketplaceResult.reason;
      const { data } = marketplaceResult.value;
      const savedProductIds = wishlistResult.status === 'fulfilled' && wishlistResult.value
        ? getWishlistProductIds(wishlistResult.value)
        : new Set();
      const nextProducts = wishlistResult.status === 'rejected' ? data.products : markProductsWithWishlist(data.products, savedProductIds);

      // Older APIs clamp an out-of-range page to the last visible page.
      if (!isFirstPage && data.page != null && data.page !== pg) {
        setPageLimit({ pages: pg - 1, truncated: true });
        return;
      }
      setPageLimit({ pages: data.pages ?? null, truncated: data.truncated === true });
      setProducts(prev => {
        if (isFirstPage) return nextProducts;
        const seen = new Set(prev.map(product => product._id));
        return [...prev, ...nextProducts.filter(product => !seen.has(product._id))];
      });
      setTotal(data.total);
      if (isFirstPage) {
        setNavigation(normalizeNavigation(data.navigation));
      }
      setPage(pg);
      setMarketplaceError(null);
    } catch (error) {
      if (controller.signal.aborted || productsRequestRef.current !== requestId) return;

      const type = getMarketplaceErrorType(error);
      setMarketplaceError({ type, message: error?.response?.data?.message || error?.message || '' });
      if (isFirstPage) {
        setProducts([]);
        setTotal(0);
        setNavigation(EMPTY_NAVIGATION);
        setPage(1);
      }
    } finally {
      if (productsAbortRef.current === controller) {
        productsAbortRef.current = null;
      }
      if (productsRequestRef.current === requestId) {
        if (isFirstPage) {
          setLoading(false);
        } else {
          setLoadingMore(false);
        }
        fetchingProductsRef.current = false;
      }
    }
  }, [canonicalFilterKey, filters, user]);

  useEffect(() => () => {
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    if (suggestionsAbortRef.current) suggestionsAbortRef.current.abort();
    if (productsAbortRef.current) productsAbortRef.current.abort();
  }, []);

  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const resume = event => {
      if (document.hidden || (event.type === 'pageshow' && !event.persisted)) return;
      quickPreviewRequestRef.current += 1;
      quickPreviewPendingRef.current = false;
      setQuickPreviewProduct(null);
      setQuickPreviewBusy(false);
      setQuickPreviewError('');
      setQuickPreviewNeedsRecheck(false);
      setRefresh(value => value + 1);
    };
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('pageshow', resume);
    return () => {
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('pageshow', resume);
    };
  }, []);
  useEffect(() => { fetchProducts(1, true); }, [fetchProducts, refresh]);

  useEffect(() => {
    const handleSavedItemsUpdated = (event) => {
      const { type, id, saved } = event.detail || {};
      if (type !== 'product' || !id) return;
      const productId = String(id);
      if (registeredUserId) setHistoryRefresh(value => value + 1);

      if (filters.type === SAVED_TYPE_FILTER && saved === false) {
        setTotal(current => Math.max(current - 1, 0));
      }

      setProducts(prev => {
        return prev
          .map(product => getProductId(product) === productId
            ? { ...product, isWishlisted: Boolean(saved), saved: Boolean(saved), wishlisted: Boolean(saved) }
            : product)
          .filter(product => filters.type !== SAVED_TYPE_FILTER || product.isWishlisted);
      });
    };

    window.addEventListener('lekhon:saved-items-updated', handleSavedItemsUpdated);
    return () => window.removeEventListener('lekhon:saved-items-updated', handleSavedItemsUpdated);
  }, [filters.type, registeredUserId]);

  useEffect(() => {
    const entryKeyChanged = previousEntryKeyRef.current !== marketplaceEntryKey;
    previousEntryKeyRef.current = marketplaceEntryKey;

    const isPopNavigation = entryKeyChanged && marketplaceNavigation === 'POP';
    const urlSearchChanged = prevUrlSearchRef.current !== filters.search;
    prevUrlSearchRef.current = filters.search;

    if (isPopNavigation) {
      if (searchTimerRef.current) {
        clearTimeout(searchTimerRef.current);
        searchTimerRef.current = null;
      }
      if (suggestionsAbortRef.current) {
        suggestionsAbortRef.current.abort();
        suggestionsAbortRef.current = null;
      }
      suggestionsRequestRef.current += 1;
      lastSelfSubmittedSearchRef.current = null;
      lastSyncedInputRef.current = filters.search;
      setSearchInput(filters.search);
      setSuggestions([]);
      setSuggestionsLoading(false);
      setSuggestionsOpen(false);
      setHighlightedSuggestion(-1);
      setFilterOpen(false);
      setDraftPriceError({ field: '', message: '', markBoth: false });
      return;
    }

    if (!urlSearchChanged) return;

    if (lastSelfSubmittedSearchRef.current === filters.search) {
      lastSelfSubmittedSearchRef.current = null;
      return;
    }

    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current);
      searchTimerRef.current = null;
    }
    if (suggestionsAbortRef.current) {
      suggestionsAbortRef.current.abort();
      suggestionsAbortRef.current = null;
    }
    suggestionsRequestRef.current += 1;
    lastSelfSubmittedSearchRef.current = null;
    lastSyncedInputRef.current = filters.search;
    setSearchInput(filters.search);
    setSuggestions([]);
    setSuggestionsLoading(false);
    setSuggestionsOpen(false);
    setHighlightedSuggestion(-1);
  }, [marketplaceEntryKey, marketplaceNavigation, filters.search]);

  useEffect(() => {
    const syncSlot = () => {
      const nextSlot = document.getElementById(MARKETPLACE_SEARCH_SLOT_ID);
      setSearchSlot(prev => (prev === nextSlot ? prev : nextSlot));
    };
    syncSlot();
    window.addEventListener(MARKETPLACE_SEARCH_SLOT_EVENT, syncSlot);
    return () => {
      window.removeEventListener(MARKETPLACE_SEARCH_SLOT_EVENT, syncSlot);
    };
  }, []);

  useEffect(() => {
    const handleOpenCart = () => {
      setFilterOpen(false);
      setSuggestionsOpen(false);
      setHighlightedSuggestion(-1);
      setMarketProfileOpen(false);
      setCartOpen(true);
    };
    const handleOpenProfile = () => {
      if (!user) return;
      setFilterOpen(false);
      setSuggestionsOpen(false);
      setHighlightedSuggestion(-1);
      setCartOpen(false);
      setMarketProfileOpen(true);
    };
    window.addEventListener(MARKETPLACE_CART_EVENT, handleOpenCart);
    window.addEventListener(MARKETPLACE_PROFILE_EVENT, handleOpenProfile);
    return () => {
      window.removeEventListener(MARKETPLACE_CART_EVENT, handleOpenCart);
      window.removeEventListener(MARKETPLACE_PROFILE_EVENT, handleOpenProfile);
    };
  }, [user]);

  useEffect(() => {
    const handleDocumentMouseDown = (event) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(event.target)) {
        setSuggestionsOpen(false);
        setHighlightedSuggestion(-1);
      }
    };
    document.addEventListener('mousedown', handleDocumentMouseDown);
    return () => document.removeEventListener('mousedown', handleDocumentMouseDown);
  }, []);

  useEffect(() => {
    setAddressManagerOpen(false);
    setEditingAddressId('');
    setAddressDraft(blankAddress());
    if (!addressStorageKey) {
      setSavedAddresses([]);
      return;
    }
    try {
      setSavedAddresses(readCheckoutAddresses(addressStorageKey));
    } catch {
      setSavedAddresses([]);
    }
  }, [addressStorageKey]);

  useEffect(() => {
    if (!user || !marketProfileOpen) return undefined;

    let active = true;
    setMarketNotificationsLoading(true);
    setMarketNotificationsError('');

    api.get('/social/notifications')
      .then(({ data }) => {
        if (!active) return;
        const next = (data.notifications || [])
          .filter(isMarketplaceNotification)
          .slice(0, 5);
        setMarketNotifications(next);
      })
      .catch(() => {
        if (active) setMarketNotificationsError('Unable to load marketplace notifications right now.');
      })
      .finally(() => {
        if (active) setMarketNotificationsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [user, marketProfileOpen]);

  useEffect(() => {
    const query = searchInput.trim();
    setHighlightedSuggestion(-1);

    if (searchInput === lastSyncedInputRef.current) {
      return undefined;
    }
    lastSyncedInputRef.current = null;

    if (query.length < SEARCH_MIN_CHARS) {
      if (searchTimerRef.current) {
        clearTimeout(searchTimerRef.current);
        searchTimerRef.current = null;
      }
      if (suggestionsAbortRef.current) {
        suggestionsAbortRef.current.abort();
        suggestionsAbortRef.current = null;
      }
      suggestionsRequestRef.current += 1;
      setSuggestions([]);
      setSuggestionsLoading(false);
      if (!query) applySearchPreview('');
      return undefined;
    }

    const requestId = suggestionsRequestRef.current + 1;
    suggestionsRequestRef.current = requestId;
    const controller = new AbortController();
    suggestionsAbortRef.current = controller;
    const timeout = setTimeout(async () => {
      searchTimerRef.current = null;
      setSuggestionsLoading(true);
      applySearchPreview(query);
      try {
        const { data } = await api.get('/marketplace/suggestions', {
          params: { q: query, limit: 8 },
          signal: controller.signal,
        });
        if (!controller.signal.aborted && suggestionsRequestRef.current === requestId) {
          setSuggestions(data.suggestions || []);
        }
      } catch (err) {
        if (!controller.signal.aborted && suggestionsRequestRef.current === requestId) {
          setSuggestions([]);
        }
      } finally {
        if (!controller.signal.aborted && suggestionsRequestRef.current === requestId) {
          setSuggestionsLoading(false);
        }
        if (suggestionsAbortRef.current === controller) {
          suggestionsAbortRef.current = null;
        }
      }
    }, SEARCH_DEBOUNCE_MS);
    searchTimerRef.current = timeout;

    return () => {
      clearTimeout(timeout);
      if (searchTimerRef.current === timeout) {
        searchTimerRef.current = null;
      }
      controller.abort();
      if (suggestionsAbortRef.current === controller) {
        suggestionsAbortRef.current = null;
      }
    };
  }, [applySearchPreview, searchInput]);

  // Cart count badge
  useEffect(() => {
    const refreshCartCount = () => {
      if (!user) {
        setCartCount(getGuestCartCount());
        return;
      }
      api.get('/marketplace/cart')
        .then(({ data }) => setCartCount(data.cart?.items?.reduce((sum, item) => sum + (parseInt(item.qty, 10) || 0), 0) || 0))
        .catch(() => {});
    };
    refreshCartCount();
    window.addEventListener('cartUpdated', refreshCartCount);
    return () => window.removeEventListener('cartUpdated', refreshCartCount);
  }, [user, cartOpen]);

  useEffect(() => {
    walletRequestRef.current += 1;
    const requestId = walletRequestRef.current;
    setWallet(null);
    if (!registeredUserId || !isLekhorinDevEnvironment()) return undefined;

    let active = true;
    api.post('/lekhorin/wallet', {})
      .then((response) => {
        if (!active || walletRequestRef.current !== requestId) return;
        const data = response?.data;
        if (!isValidLekhorinWallet(data)) return;
        setWallet({ userId: registeredUserId, balanceMinor: data.balanceMinor });
      })
      .catch(() => {});

    return () => {
      active = false;
      walletRequestRef.current += 1;
    };
  }, [registeredUserId]);

  const [historyRefresh, setHistoryRefresh] = useState(0);
  const [visibleHistoryState, setVisibleHistoryState] = useState({ userId: '', data: {} });
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setVisibleHistoryState({ userId: registeredUserId, data: {} });
    loadVisibleHistory(api, Boolean(registeredUserId), loadPersonalization().recentProducts, controller.signal)
      .then(history => {
        if (active && !controller.signal.aborted) {
          const data = history && typeof history === 'object' && !Array.isArray(history) ? history : {};
          setVisibleHistoryState({ userId: registeredUserId, data });
        }
      })
      .catch(() => {});
    return () => { active = false; controller.abort(); };
  }, [registeredUserId, refresh, historyRefresh]);
  const visibleHistory = visibleHistoryState.userId === registeredUserId ? visibleHistoryState.data : {};

  useEffect(() => {
    if (!quickPreviewProduct) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [quickPreviewProduct]);

  const handleAddToCart = () => setCartCount(c => c + 1);

  const clearQuickPreviewError = useCallback(() => {
    setQuickPreviewError('');
    setQuickPreviewNeedsRecheck(false);
  }, []);

  const closeQuickPreview = useCallback(() => {
    quickPreviewRequestRef.current += 1;
    quickPreviewPendingRef.current = false;
    setQuickPreviewProduct(null);
    setQuickPreviewBusy(false);
    setQuickPreviewError('');
    setQuickPreviewNeedsRecheck(false);
  }, []);

  const openQuickPreview = useCallback((product) => {
    if (!product) return;
    quickPreviewRequestRef.current += 1;
    quickPreviewPendingRef.current = false;
    setQuickPreviewBusy(false);
    setQuickPreviewError('');
    setQuickPreviewNeedsRecheck(false);
    setQuickPreviewProduct(product);
  }, []);

  const addPreviewProductToCart = useCallback(async (product, { goToCheckout = false } = {}) => {
    if (quickPreviewPendingRef.current || !product || product.type === 'external') return false;
    if (needsProductSelection(product)) {
      closeQuickPreview();
      navigate(marketplaceProductPath(product));
      return false;
    }
    const requestId = quickPreviewRequestRef.current + 1;
    quickPreviewRequestRef.current = requestId;
    quickPreviewPendingRef.current = true;
    setQuickPreviewError('');
    setQuickPreviewNeedsRecheck(false);
    setQuickPreviewBusy(true);
    try {
      if (user) {
        await api.post('/marketplace/cart/add', {
          productId: product._id,
          qty: 1,
          expectedUnitPricePaise: Math.round(product.price * 100),
        });
        window.dispatchEvent(new Event('cartUpdated'));
      } else {
        addGuestCartItem(product, 1);
      }
      handleAddToCart(product);
      if (goToCheckout && quickPreviewRequestRef.current === requestId) {
        closeQuickPreview();
        navigate('/checkout');
      }
      return true;
    } catch (error) {
      if (quickPreviewRequestRef.current !== requestId) return false;
      if (error.response?.data?.code === 'VARIANT_REQUIRED') {
        closeQuickPreview();
        navigate(marketplaceProductPath(product));
      } else {
        const status = error.response?.status;
        const code = error.response?.data?.code;
        const needsRecheck = status === 409 && (code === 'QUOTE_CHANGED' || code === 'VARIANT_UNAVAILABLE');
        setQuickPreviewNeedsRecheck(needsRecheck);
        setQuickPreviewError(
          error.response?.data?.message
          || (needsRecheck
            ? 'Price or availability changed. Recheck latest details before trying again.'
            : 'Could not add this item to your cart. Try again.')
        );
      }
      return false;
    } finally {
      if (quickPreviewRequestRef.current === requestId) {
        quickPreviewPendingRef.current = false;
        setQuickPreviewBusy(false);
      }
    }
  }, [closeQuickPreview, navigate, user]);

  const handlePreviewBuyNow = useCallback(async (product) => {
    if (!product) return;
    if (product.type === 'external') {
      if (product.slug) {
        closeQuickPreview();
        navigate(marketplaceProductPath(product));
      }
      return;
    }
    await addPreviewProductToCart(product, { goToCheckout: true });
  }, [addPreviewProductToCart, closeQuickPreview, navigate]);

  const openPreviewProductDetail = useCallback((product) => {
    if (!product?.slug) return;
    updatePersonalization(prev => addProductSignal(prev, product));
    closeQuickPreview();
    navigate(marketplaceProductPath(product));
  }, [closeQuickPreview, navigate, updatePersonalization]);

  const blankAddress = () => ({
    name: user?.name || user?.fullName || '',
    phone: user?.phone || '',
    addressLine1: '',
    addressLine2: '',
    city: '',
    district: '',
    state: '',
    pin: '',
    country: 'India',
  });

  const persistAddresses = (addresses) => {
    const nextAddresses = writeCheckoutAddresses(addressStorageKey, addresses);
    setSavedAddresses(nextAddresses);
    return nextAddresses;
  };

  const startAddressAdd = () => {
    setEditingAddressId('');
    setAddressDraft(blankAddress());
    setAddressManagerOpen(true);
  };

  const startAddressEdit = (address) => {
    setEditingAddressId(address.id);
    setAddressDraft({
      name: address.name || '',
      phone: address.phone || '',
      addressLine1: address.addressLine1 || '',
      addressLine2: address.addressLine2 || '',
      city: address.city || '',
      district: address.district || '',
      state: address.state || '',
      pin: address.pin || '',
      country: address.country || 'India',
    });
    setAddressManagerOpen(true);
  };

  const saveAddressDraft = () => {
    const required = ['name', 'phone', 'addressLine1', 'city', 'state', 'pin', 'country'];
    const complete = required.every(key => String(addressDraft[key] || '').trim());
    if (!complete) return;

    const normalized = {
      id: editingAddressId || Date.now().toString(),
      label: `${addressDraft.name || 'Saved address'} - ${addressDraft.city || addressDraft.pin}`,
      ...addressDraft,
    };
    const next = editingAddressId
      ? savedAddresses.map(address => address.id === editingAddressId ? normalized : address)
      : [normalized, ...savedAddresses].slice(0, 5);

    persistAddresses(next);
    setEditingAddressId('');
    setAddressDraft(blankAddress());
  };

  const deleteAddress = (id) => {
    persistAddresses(savedAddresses.filter(address => address.id !== id));
    if (editingAddressId === id) {
      setEditingAddressId('');
      setAddressDraft(blankAddress());
    }
  };

  const openFiltersDialog = useCallback(() => {
    setSuggestionsOpen(false);
    setHighlightedSuggestion(-1);
    setFilterDraft({
      type: filtersRef.current.type,
      collection: filtersRef.current.collection,
      category: filtersRef.current.category,
      sort: filtersRef.current.sort,
      rating: filtersRef.current.rating,
      minPrice: filtersRef.current.minPrice,
      maxPrice: filtersRef.current.maxPrice,
      isFree: filtersRef.current.isFree,
    });
    setDraftPriceError({ field: '', message: '', markBoth: false });
    setFilterOpen(true);
  }, []);

  const closeFiltersDialog = useCallback(() => {
    setFilterOpen(false);
    setDraftPriceError({ field: '', message: '', markBoth: false });
  }, []);

  const updateFilterDraft = useCallback((key, value) => {
    setFilterDraft(prev => {
      const next = { ...prev, [key]: value };
      if (key === 'type' && value === SAVED_TYPE_FILTER) {
        next.category = '';
        next.collection = '';
        next.rating = '';
      }
      return next;
    });
    if (key === 'minPrice' || key === 'maxPrice') {
      setDraftPriceError({ field: '', message: '', markBoth: false });
    }
  }, []);

  const handleResetFilterDraft = useCallback(() => {
    setFilterDraft(EMPTY_FILTER_DRAFT);
    setDraftPriceError({ field: '', message: '', markBoth: false });
  }, []);

  const handleApplyFilters = useCallback((event) => {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    const validation = validatePriceDraft(filterDraft.minPrice, filterDraft.maxPrice);
    if (!validation.valid) {
      setDraftPriceError({
        field: validation.field,
        message: validation.message,
        markBoth: Boolean(validation.markBoth),
      });
      const target = validation.field === 'maxPrice' ? maxPriceInputRef.current : minPriceInputRef.current;
      if (target) {
        target.focus();
        if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'nearest' });
      }
      return;
    }

    updateFilterParams({
      type: filterDraft.type,
      collection: filterDraft.collection,
      category: filterDraft.category,
      sort: filterDraft.sort,
      rating: filterDraft.rating,
      minPrice: validation.minPrice,
      maxPrice: validation.maxPrice,
      isFree: filterDraft.isFree,
    }, { replace: false });
    setFilterOpen(false);
    setDraftPriceError({ field: '', message: '', markBoth: false });
  }, [filterDraft, updateFilterParams]);

  const commitSearch = useCallback((value) => {
    const query = String(value || '').trim();
    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current);
      searchTimerRef.current = null;
    }
    if (suggestionsAbortRef.current) {
      suggestionsAbortRef.current.abort();
      suggestionsAbortRef.current = null;
    }
    suggestionsRequestRef.current += 1;
    lastSyncedInputRef.current = query;
    setSearchInput(query);
    setSuggestionsOpen(false);
    setSuggestions([]);
    setSuggestionsLoading(false);
    setHighlightedSuggestion(-1);

    const patch = query ? { search: query, collection: '' } : { search: '' };
    if (query !== filtersRef.current.search) {
      const changed = updateFilterParams(patch, { replace: false });
      if (changed) {
        lastSelfSubmittedSearchRef.current = query;
      }
    }
    if (query) updatePersonalization(prev => addRecentSearch(prev, query));
  }, [updateFilterParams, updatePersonalization]);

  const selectCategory = useCallback((categoryValue) => {
    const nextCategory = normalizeCategory(categoryValue);
    if (!nextCategory && categoryValue !== '') return;
    if (nextCategory && filtersRef.current.category.toLowerCase() === nextCategory.toLowerCase()) return;
    if (!nextCategory && !filtersRef.current.category) return;
    updateFilterParams({ category: nextCategory }, { replace: false });
  }, [updateFilterParams]);

  const selectCollection = useCallback((collectionKey) => {
    if (filtersRef.current.collection === collectionKey) return;
    updateFilterParams({ collection: collectionKey }, { replace: false });
  }, [updateFilterParams]);

  const handleClearFilters = useCallback(() => {
    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current);
      searchTimerRef.current = null;
    }
    if (suggestionsAbortRef.current) {
      suggestionsAbortRef.current.abort();
      suggestionsAbortRef.current = null;
    }
    suggestionsRequestRef.current += 1;
    lastSyncedInputRef.current = '';
    setSearchInput('');
    setSuggestions([]);
    setSuggestionsLoading(false);
    setSuggestionsOpen(false);
    setHighlightedSuggestion(-1);
    const hadSearch = Boolean(filtersRef.current.search);
    const changed = updateFilterParams(RESET_FILTER_PATCH, { replace: false });
    if (changed && hadSearch) {
      lastSelfSubmittedSearchRef.current = '';
    }
  }, [updateFilterParams]);

  const handleSuggestionSelect = (suggestion) => {
    if (!suggestion) return;
    if (suggestion.type === 'product' && suggestion.slug) {
      setSuggestionsOpen(false);
      navigate(marketplaceProductPath(suggestion));
      return;
    }
    const categoryValue = normalizeCategory(suggestion.value);
    if (suggestion.type === 'category' && categoryValue && filters.type !== SAVED_TYPE_FILTER) {
      if (searchTimerRef.current) {
        clearTimeout(searchTimerRef.current);
        searchTimerRef.current = null;
      }
      if (suggestionsAbortRef.current) {
        suggestionsAbortRef.current.abort();
        suggestionsAbortRef.current = null;
      }
      suggestionsRequestRef.current += 1;
      lastSyncedInputRef.current = '';
      setSearchInput('');
      setSuggestionsOpen(false);
      setSuggestions([]);
      setSuggestionsLoading(false);
      setHighlightedSuggestion(-1);
      const hadSearch = Boolean(filtersRef.current.search);
      const changed = updateFilterParams({ search: '', category: categoryValue }, { replace: false });
      if (changed && hadSearch) {
        lastSelfSubmittedSearchRef.current = '';
      }
      return;
    }
    commitSearch(suggestion.value || suggestion.label);
  };

  const handleSearchKeyDown = (event) => {
    if (event.key === 'ArrowDown' && visibleSuggestions.length > 0) {
      event.preventDefault();
      setHighlightedSuggestion(index => Math.min(index + 1, visibleSuggestions.length - 1));
      setSuggestionsOpen(true);
      return;
    }
    if (event.key === 'ArrowUp' && visibleSuggestions.length > 0) {
      event.preventDefault();
      setHighlightedSuggestion(index => Math.max(index - 1, 0));
      setSuggestionsOpen(true);
      return;
    }
    if (event.key === 'Escape') {
      setSuggestionsOpen(false);
      setHighlightedSuggestion(-1);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const selected = highlightedSuggestion >= 0 ? visibleSuggestions[highlightedSuggestion] : null;
      handleSuggestionSelect(selected || { value: searchInput });
    }
  };

  const handleProductView = useCallback((product) => {
    updatePersonalization(prev => addProductSignal(prev, product));
  }, [updatePersonalization]);

  const defaultSort = getDefaultSort(filters);
  const effectiveSort = getEffectiveSort(filters);
  const effectiveSortLabel = SORT_LABELS[effectiveSort] || 'Newest';
  const hasNonDefaultSort = effectiveSort !== defaultSort;
  const hasActiveFilters = Boolean(
    filters.collection
    || filters.type
    || filters.category
    || filters.minPrice !== ''
    || filters.maxPrice !== ''
    || filters.isFree
    || filters.rating
  );
  const hasResettableFilters = Boolean(hasActiveFilters || filters.search || hasNonDefaultSort || filters.sort);
  const selectedTypeOption = TYPES.find(type => type.value === filters.type);
  const emptyStateType = marketplaceError?.type || (filters.search && !filters.type ? 'search' : filters.type || 'overall');
  const hasMarketplaceState = !loading && (Boolean(marketplaceError) || products.length === 0);
  const reachedLimit = pageLimit.pages != null && page >= pageLimit.pages;
  const hasMoreProducts = filters.type !== SAVED_TYPE_FILTER && !reachedLimit && products.length < total;
  const canUseCollections = !filters.search && filters.type !== SAVED_TYPE_FILTER;
  const showCollections = canUseCollections && !filters.category;
  const activeCollectionHeading = collections.find(([key]) => key === filters.collection)?.[1] || 'All products';

  const breadcrumbTrail = useMemo(() => {
    if (!filters.category || filters.type === SAVED_TYPE_FILTER) return [];
    if (navigation.trail.length > 0) return navigation.trail;
    return [filters.category];
  }, [filters.category, filters.type, navigation.trail]);

  const showCategoryNav = filters.type !== SAVED_TYPE_FILTER && (
    breadcrumbTrail.length > 0 || navigation.categories.length > 0
  );

  const draftEffectiveSort = getEffectiveSort({
    search: filters.search,
    collection: filterDraft.collection,
    type: filterDraft.type,
    sort: filterDraft.sort,
  });
  const draftSortOptions = (filters.search && filterDraft.type !== SAVED_TYPE_FILTER)
    ? [RELEVANCE_SORT_OPTION, ...SORT_OPTIONS]
    : SORT_OPTIONS;
  const hasDraftValues = Boolean(
    filterDraft.type
    || filterDraft.collection
    || filterDraft.category
    || filterDraft.rating
    || filterDraft.minPrice !== ''
    || filterDraft.maxPrice !== ''
    || filterDraft.isFree
    || filterDraft.sort
  );
  const draftCountsMatch = (
    filterDraft.type === filters.type
    && filterDraft.collection === filters.collection
    && filterDraft.category === filters.category
    && filterDraft.rating === filters.rating
    && filterDraft.minPrice === filters.minPrice
    && filterDraft.maxPrice === filters.maxPrice
    && filterDraft.isFree === filters.isFree
  );
  const isDraftDirty = (
    !draftCountsMatch
    || draftEffectiveSort !== effectiveSort
  );
  const draftSubtitle = isDraftDirty
    ? 'Apply to update matching products'
    : loading
      ? 'Loading matching products...'
      : marketplaceError || total > 0
        ? 'Narrow your marketplace results'
        : 'No products matching current filters';

  const activeWallet = wallet && registeredUserId && wallet.userId === registeredUserId && isLekhorinDevEnvironment()
    ? wallet
    : null;
  const walletPanel = activeWallet ? (
    <div
      className="lekhorin-catalog__wallet"
      role="status"
      aria-live="polite"
      aria-label="Lekhorin test wallet balance"
    >
      <span className="lekhorin-catalog__wallet-emblem">
        <LekhorinIcon />
      </span>
      <div className="lekhorin-catalog__wallet-copy">
        <span className="lekhorin-catalog__wallet-label">Lekhorin wallet</span>
        <strong className="lekhorin-catalog__wallet-balance">
          {formatLekhorinMinor(activeWallet.balanceMinor)} Lekhorin
        </strong>
        <span className="lekhorin-catalog__wallet-badge">TEST · No cash value</span>
      </div>
    </div>
  ) : null;
  const showPersonalizedSections = !hasMarketplaceState && !loading && showCollections && !hasActiveFilters;
  const showCatalogueShowcase = showPersonalizedSections && effectiveSort === 'newest';
  const addressDraftComplete = ['name', 'phone', 'addressLine1', 'city', 'state', 'pin', 'country']
    .every(key => String(addressDraft[key] || '').trim());

  useEffect(() => {
    const node = loadMoreRef.current;
    if (!node || loading || loadingMore || !hasMoreProducts || marketplaceError) return undefined;

    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        fetchProducts(page + 1);
      }
    }, {
      root: null,
      rootMargin: '420px 0px 520px',
      threshold: 0.01,
    });

    observer.observe(node);
    return () => observer.disconnect();
  }, [fetchProducts, hasMoreProducts, loading, loadingMore, marketplaceError, page]);

  const hasSearchFilterIndicator = hasActiveFilters || hasNonDefaultSort;
  const showSearchSuggestions = suggestionsOpen
    && (searchInput.trim().length >= SEARCH_MIN_CHARS || visibleSuggestions.length > 0);
  const hasSearchSuggestionOptions = showSearchSuggestions && visibleSuggestions.length > 0;
  const searchSuggestionsListboxId = 'marketplace-search-suggestions-listbox';
  const activeSearchSuggestionId = hasSearchSuggestionOptions
    && highlightedSuggestion >= 0
    && highlightedSuggestion < visibleSuggestions.length
    ? `marketplace-search-suggestion-${highlightedSuggestion}`
    : undefined;

  const searchPortal = searchSlot ? createPortal(
    <div
      ref={searchBoxRef}
      className="marketplace-search sd-theme"
      onBlur={event => {
        if (!event.relatedTarget || !event.currentTarget.contains(event.relatedTarget)) {
          setSuggestionsOpen(false);
          setHighlightedSuggestion(-1);
        }
      }}
    >
      <div className="marketplace-search__field">
        <Search size={16} strokeWidth={1.9} className="marketplace-search__icon" aria-hidden="true" />
        <input
          type="search"
          role="combobox"
          value={searchInput}
          onChange={e => {
            setSearchInput(e.target.value);
            setSuggestions([]);
            setHighlightedSuggestion(-1);
            setSuggestionsOpen(true);
          }}
          onFocus={() => setSuggestionsOpen(true)}
          onKeyDown={handleSearchKeyDown}
          placeholder="Search"
          aria-label="Search products and sellers"
          aria-expanded={hasSearchSuggestionOptions}
          aria-controls={hasSearchSuggestionOptions ? searchSuggestionsListboxId : undefined}
          aria-activedescendant={activeSearchSuggestionId}
          autoComplete="off"
          className="marketplace-search__input"
        />
        <div
          className="marketplace-search__actions"
          onMouseDown={event => {
            if (event.currentTarget.parentElement && event.currentTarget.parentElement.querySelector('.marketplace-search__input:focus')) {
              event.preventDefault();
            }
          }}
        >
          {searchInput && (
            <button
              type="button"
              onClick={() => commitSearch('')}
              className="marketplace-search__btn marketplace-search__clear"
              aria-label="Clear search"
            >
              <X size={16} strokeWidth={1.9} aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={openFiltersDialog}
            aria-label="Open marketplace filters"
            aria-haspopup="dialog"
            aria-expanded={filterOpen}
            data-active={hasSearchFilterIndicator ? 'true' : undefined}
            className={`marketplace-search__btn marketplace-search__filter${hasSearchFilterIndicator ? ' is-active' : ''}`}
          >
            <SlidersHorizontal size={16} strokeWidth={1.9} aria-hidden="true" />
            {hasSearchFilterIndicator && (
              <span className="marketplace-search__filter-dot" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {showSearchSuggestions && (
        <div className="marketplace-search__suggestions">
          <div className="marketplace-search__suggestions-head">
            <span>{searchInput.trim() ? 'Related searches' : 'Recent searches'}</span>
            {suggestionsLoading && (
              <span className="marketplace-search__suggestions-loading">
                <FaSpinner className="animate-spin" size={10} aria-hidden="true" /> Searching
              </span>
            )}
          </div>

          {visibleSuggestions.length > 0 ? (
            <div
              id={searchSuggestionsListboxId}
              className="marketplace-search__suggestions-list"
              role="listbox"
              aria-label={searchInput.trim() ? 'Related searches' : 'Recent searches'}
            >
              {visibleSuggestions.map((suggestion, index) => {
                const isProduct = suggestion.type === 'product';
                const isHighlighted = index === highlightedSuggestion;
                const safeSuggestionThumbnail = getSafeImageUrl(suggestion.thumbnail);
                return (
                  <button
                    key={`${suggestion.type}-${suggestion.value || suggestion.label}-${index}`}
                    id={`marketplace-search-suggestion-${index}`}
                    type="button"
                    role="option"
                    aria-selected={isHighlighted}
                    onMouseDown={event => event.preventDefault()}
                    onClick={() => handleSuggestionSelect(suggestion)}
                    className={`marketplace-search__suggestion${isHighlighted ? ' is-highlighted' : ''}`}
                  >
                    {isProduct ? (
                      <div className="marketplace-search__suggestion-thumb">
                        {safeSuggestionThumbnail ? (
                          <img src={safeSuggestionThumbnail} alt="" referrerPolicy="no-referrer" />
                        ) : (
                          <div className="marketplace-search__suggestion-fallback">
                            <FaShoppingBag size={14} aria-hidden="true" />
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="marketplace-search__suggestion-thumb marketplace-search__suggestion-thumb--icon">
                        {suggestion.type === 'recent'
                          ? <FaClock size={14} aria-hidden="true" />
                          : <FaTag size={14} aria-hidden="true" />}
                      </div>
                    )}
                    <div className="marketplace-search__suggestion-copy">
                      <span className="marketplace-search__suggestion-title">{suggestion.label}</span>
                      <span className="marketplace-search__suggestion-meta">
                        {isProduct
                          ? suggestion.isFree ? 'Free product' : `Rs. ${Number(suggestion.price || 0).toLocaleString('en-IN')}`
                          : suggestion.type === 'category' ? `${suggestion.count || 0} product matches` : 'Search suggestion'}
                      </span>
                    </div>
                    <FaChevronRight size={11} className="marketplace-search__suggestion-arrow" aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="marketplace-search__suggestions-empty">
              {suggestionsLoading ? 'Looking for close matches...' : 'Press Enter to search this term.'}
            </div>
          )}
        </div>
      )}
    </div>,
    searchSlot
  ) : null;

  return (
    <div className="lekhon-marketplace-page sd-theme min-h-screen">
      {!(canUseCollections && filters.category) && (
        <h1 className="sr-only">{filters.category || 'Marketplace'}</h1>
      )}
      {searchPortal}

      {/* ── Filter modal ──────────────────────────────────────────────────────── */}
      {filterOpen && (
        <SellerDialog
          className="sd-theme marketplace-dialog marketplace-filter-dialog"
          onDismiss={closeFiltersDialog}
          aria-labelledby="marketplace-filters-title"
          onClick={(event) => {
            if (event.target === event.currentTarget) closeFiltersDialog();
          }}
        >
          <div className="marketplace-dialog__surface">
            <div className="marketplace-dialog__header">
              <div className="min-w-0">
                <h2 id="marketplace-filters-title" className="marketplace-dialog__title">Filters &amp; sort</h2>
                <p className="marketplace-dialog__subtitle">{draftSubtitle}</p>
              </div>
              <button
                type="button"
                className="marketplace-dialog__close"
                data-initial-focus
                onClick={closeFiltersDialog}
                aria-label="Close filters"
              >
                <X size={18} strokeWidth={1.9} aria-hidden="true" />
              </button>
            </div>

            <form className="marketplace-dialog__form" onSubmit={handleApplyFilters} noValidate>
              <div className="marketplace-dialog__body marketplace-filter-panel">
                <fieldset className="marketplace-filter-group">
                  <legend className="marketplace-filter-group__label">Type</legend>
                  <div className="marketplace-filter-chips">
                    {TYPES.map(t => {
                      const isSelected = filterDraft.type === t.value;
                      return (
                        <button
                          key={t.value}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => updateFilterDraft('type', t.value)}
                          className={`marketplace-filter-chip${isSelected ? ' is-active' : ''}`}
                        >
                          {t.icon && <t.icon size={12} aria-hidden="true" />}
                          <span>{t.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </fieldset>

                {!filters.search && filterDraft.type !== SAVED_TYPE_FILTER && (
                  <fieldset className="marketplace-filter-group">
                    <legend className="marketplace-filter-group__label">Collection</legend>
                    <div className="marketplace-filter-chips">
                      {collections.map(([key, label]) => {
                        const isSelected = filterDraft.collection === key;
                        return (
                          <button
                            key={key || 'all'}
                            type="button"
                            aria-pressed={isSelected}
                            onClick={() => updateFilterDraft('collection', key)}
                            className={`marketplace-filter-chip${isSelected ? ' is-active' : ''}`}
                          >
                            <span>{label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>
                )}

                {filterDraft.type !== SAVED_TYPE_FILTER && (filterDraft.category || navigation.categories.length > 0) && (
                  <fieldset className="marketplace-filter-group">
                    <legend className="marketplace-filter-group__label">Category</legend>
                    {filterDraft.category && (
                      <div className="marketplace-filter-active-category">
                        {filterDraft.category === filters.category && navigation.trail.length > 1 && (
                          <div className="marketplace-filter-trail">
                            <button
                              type="button"
                              className="marketplace-filter-clear-link"
                              onClick={() => updateFilterDraft('category', '')}
                            >
                              All categories
                            </button>
                            {navigation.trail.slice(0, -1).map(crumb => (
                              <button
                                key={crumb}
                                type="button"
                                className="marketplace-filter-clear-link"
                                onClick={() => updateFilterDraft('category', crumb)}
                              >
                                {crumb}
                              </button>
                            ))}
                          </div>
                        )}
                        <div className="marketplace-filter-chips">
                          <span className="marketplace-filter-chip is-active">
                            <span>{filterDraft.category}</span>
                          </span>
                          <button
                            type="button"
                            className="marketplace-filter-chip"
                            onClick={() => updateFilterDraft('category', '')}
                            aria-label={`Clear category ${filterDraft.category}`}
                          >
                            <X size={13} strokeWidth={2} aria-hidden="true" />
                            <span>Clear category</span>
                          </button>
                        </div>
                      </div>
                    )}
                    {navigation.categories.length > 0 && (
                      <div className="marketplace-filter-chips">
                        {navigation.categories.map(category => {
                          const isSelected = filterDraft.category.toLowerCase() === category.label.toLowerCase();
                          const showCount = draftCountsMatch && !loading && !marketplaceError;
                          return (
                            <button
                              key={category.label}
                              type="button"
                              aria-pressed={isSelected}
                              onClick={() => updateFilterDraft('category', isSelected ? '' : category.label)}
                              className={`marketplace-filter-chip${isSelected ? ' is-active' : ''}`}
                              aria-label={showCount
                                ? `${category.label}, ${category.count.toLocaleString()} product${category.count === 1 ? '' : 's'}`
                                : category.label}
                            >
                              <span>{category.label}</span>
                              {showCount && (
                                <span className="marketplace-filter-chip__count" aria-hidden="true">
                                  {category.count.toLocaleString()}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </fieldset>
                )}

                <fieldset className="marketplace-filter-group">
                  <legend className="marketplace-filter-group__label">Sort by</legend>
                  <div className="marketplace-filter-chips marketplace-filter-chips--sort">
                    {draftSortOptions.map(option => {
                      const isSelected = draftEffectiveSort === option.value;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => {
                            const draftDefaultSort = getDefaultSort({
                              search: filters.search,
                              collection: filterDraft.collection,
                              type: filterDraft.type,
                            });
                            updateFilterDraft('sort', option.value === draftDefaultSort ? '' : option.value);
                          }}
                          className={`marketplace-filter-chip${isSelected ? ' is-active' : ''}`}
                        >
                          <span>{option.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </fieldset>

                {filterDraft.type !== SAVED_TYPE_FILTER && (
                  <fieldset className="marketplace-filter-group">
                    <legend className="marketplace-filter-group__label">Minimum rating</legend>
                    <div className="marketplace-filter-chips">
                      {RATING_OPTIONS.map(option => {
                        const isSelected = filterDraft.rating === option.value;
                        return (
                          <button
                            key={option.value || 'any'}
                            type="button"
                            aria-pressed={isSelected}
                            onClick={() => updateFilterDraft('rating', isSelected && option.value ? '' : option.value)}
                            className={`marketplace-filter-chip${isSelected ? ' is-active' : ''}`}
                          >
                            <span>{option.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>
                )}

                <fieldset className="marketplace-filter-group">
                  <legend className="marketplace-filter-group__label">Price (Rs.)</legend>
                  <div className="marketplace-filter-price-row">
                    <label
                      className={`marketplace-filter-price-field${
                        draftPriceError.field === 'minPrice' || draftPriceError.markBoth ? ' is-invalid' : ''
                      }`}
                    >
                      <span>Min</span>
                      <input
                        ref={minPriceInputRef}
                        type="text"
                        inputMode="decimal"
                        autoComplete="off"
                        value={filterDraft.minPrice}
                        onChange={e => updateFilterDraft('minPrice', e.target.value)}
                        placeholder="0"
                        aria-label="Min Price Rs."
                        aria-invalid={draftPriceError.field === 'minPrice' || draftPriceError.markBoth}
                        aria-describedby={draftPriceError.message ? 'marketplace-price-error' : undefined}
                      />
                    </label>
                    <label
                      className={`marketplace-filter-price-field${
                        draftPriceError.field === 'maxPrice' || draftPriceError.markBoth ? ' is-invalid' : ''
                      }`}
                    >
                      <span>Max</span>
                      <input
                        ref={maxPriceInputRef}
                        type="text"
                        inputMode="decimal"
                        autoComplete="off"
                        value={filterDraft.maxPrice}
                        onChange={e => updateFilterDraft('maxPrice', e.target.value)}
                        placeholder="Any"
                        aria-label="Max Price Rs."
                        aria-invalid={draftPriceError.field === 'maxPrice' || draftPriceError.markBoth}
                        aria-describedby={draftPriceError.message ? 'marketplace-price-error' : undefined}
                      />
                    </label>
                  </div>
                  {draftPriceError.message && (
                    <p id="marketplace-price-error" role="alert" className="marketplace-filter-error">
                      {draftPriceError.message}
                    </p>
                  )}
                  <label className="marketplace-filter-toggle">
                    <input
                      type="checkbox"
                      checked={filterDraft.isFree}
                      onChange={e => updateFilterDraft('isFree', e.target.checked)}
                    />
                    <span>Free only</span>
                  </label>
                </fieldset>
              </div>

              <div className="marketplace-dialog__footer">
                <button
                  type="button"
                  onClick={handleResetFilterDraft}
                  disabled={!hasDraftValues}
                  className="marketplace-filter-reset"
                >
                  Reset
                </button>
                <button
                  type="submit"
                  className="marketplace-filter-apply"
                >
                  Show results{!isDraftDirty && !loading && !marketplaceError && total > 0 ? ` (${total.toLocaleString()})` : ''}
                </button>
              </div>
            </form>
          </div>
        </SellerDialog>
      )}

      {/* ── Marketplace Profile modal ─────────────────────────────────────────── */}
      {user && marketProfileOpen && (
        <SellerDialog
          className="sd-theme marketplace-dialog marketplace-profile-dialog"
          onDismiss={() => setMarketProfileOpen(false)}
          aria-labelledby="marketplace-profile-title"
          onClick={(event) => {
            if (event.target === event.currentTarget) setMarketProfileOpen(false);
          }}
        >
          <div className="marketplace-dialog__surface">
            <div className="marketplace-dialog__header">
              <div className="min-w-0">
                <h2 id="marketplace-profile-title" className="marketplace-dialog__title">Marketplace Profile</h2>
                <p className="marketplace-dialog__subtitle">
                  {user.isSeller ? 'Seller tools and buyer activity' : user.isVerified ? 'Buyer tools and seller application' : 'Buyer tools'}
                </p>
              </div>
              <button
                type="button"
                className="marketplace-dialog__close"
                data-initial-focus
                onClick={() => setMarketProfileOpen(false)}
                aria-label="Close marketplace profile"
              >
                <X size={18} strokeWidth={1.9} aria-hidden="true" />
              </button>
            </div>

            <div className="marketplace-dialog__body p-2">
              <button
                type="button"
                onClick={() => {
                  setCartOpen(true);
                  setMarketProfileOpen(false);
                }}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-secondary)]"
              >
                <FaShoppingCart className="text-violet-500" />
                <span className="font-medium">Cart</span>
                {cartCount > 0 && (
                  <span className="ml-auto rounded-full bg-violet-600 px-2 py-0.5 text-[10px] font-bold text-white">
                    {cartCount > 9 ? '9+' : cartCount}
                  </span>
                )}
              </button>

              <Link
                to="/my-orders"
                onClick={() => setMarketProfileOpen(false)}
                className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-secondary)]"
              >
                <FaBoxOpen className="text-violet-500" />
                <span className="font-medium">My Orders</span>
              </Link>
              {!user.isGuest && user.role !== 'guest' && <div className="sd-theme grid grid-cols-2 gap-1">
                {['returns', 'alerts'].map(view => <Link key={view} to={'/my-orders?view=' + view}
                  onClick={() => setMarketProfileOpen(false)}
                  className="flex items-center justify-center rounded-xl min-h-11 bg-[var(--sd-bg-surface-2)] text-[var(--sd-text-primary)] text-sm font-medium">
                  {view === 'returns' ? 'My returns' : 'Stock alerts'}
                </Link>)}
              </div>}

              <button
                type="button"
                onClick={() => setAddressManagerOpen(open => !open)}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-secondary)]"
              >
                <FaMapMarkerAlt className="text-violet-500" />
                <span className="font-medium">Delivery Addresses</span>
                <FaChevronDown size={11} className={`ml-auto text-[var(--text-muted)] transition-transform ${addressManagerOpen ? 'rotate-180' : ''}`} />
              </button>

              {addressManagerOpen && (
                <div className="mx-2 my-2 rounded-2xl bg-[var(--bg-card)] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-[var(--text-primary)]">Saved addresses</p>
                    <button
                      type="button"
                      onClick={startAddressAdd}
                      className="rounded-full bg-violet-600 px-3 py-1 text-[11px] font-semibold text-white"
                    >
                      Add
                    </button>
                  </div>

                  {savedAddresses.length > 0 ? (
                    <div className="mt-2 space-y-2">
                      {savedAddresses.map(address => (
                        <div key={address.id} className="rounded-xl bg-[var(--bg-secondary)] p-2">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="truncate text-xs font-semibold text-[var(--text-primary)]">{address.label || address.name}</p>
                              <p className="mt-0.5 line-clamp-2 text-[11px] text-[var(--text-muted)]">
                                {address.addressLine1}, {address.city} - {address.pin}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              <button type="button" onClick={() => startAddressEdit(address)} className="rounded-lg px-2 py-1 text-[11px] font-semibold text-violet-600 hover:bg-violet-50 dark:hover:bg-violet-900/30">Edit</button>
                              <button type="button" onClick={() => deleteAddress(address.id)} className="rounded-lg p-1.5 text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20" aria-label="Delete address">
                                <FaTrash size={10} />
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-2 text-xs text-[var(--text-muted)]">No saved delivery addresses yet.</p>
                  )}

                  <div className="mt-3 grid grid-cols-2 gap-2">
                    {[
                      ['name', 'Name'],
                      ['phone', 'Phone'],
                      ['addressLine1', 'Address line 1'],
                      ['addressLine2', 'Address line 2'],
                      ['city', 'City'],
                      ['district', 'District for shared PINs'],
                      ['state', 'State'],
                      ['pin', 'PIN'],
                      ['country', 'Country'],
                    ].map(([key, label]) => (
                      <input
                        key={key}
                        value={addressDraft[key]}
                        maxLength={checkoutAddressLimits[key]}
                        aria-label={label}
                        onChange={event => setAddressDraft(prev => ({ ...prev, [key]: event.target.value }))}
                        placeholder={label}
                        className={`min-w-0 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] px-3 py-2 text-xs text-[var(--text-primary)] outline-none focus:border-violet-400 ${key.includes('addressLine') ? 'col-span-2' : ''}`}
                      />
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={saveAddressDraft}
                    disabled={!addressDraftComplete}
                    className="mt-2 w-full rounded-xl bg-violet-600 px-3 py-2 text-xs font-bold text-white transition-colors hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {editingAddressId ? 'Save address changes' : 'Save address'}
                  </button>
                </div>
              )}

              <div className="my-2 border-t border-[var(--border-color)]" />

              {apieCommerce === 'available' && <Link to="/marketplace/apie" onClick={() => setMarketProfileOpen(false)}
                className="flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]">
                <FaStore className="text-amber-500" /> Approved products · test checkout
              </Link>}
              {user.isSeller ? (
                <>
                  <Link
                    to="/seller/dashboard"
                    onClick={() => setMarketProfileOpen(false)}
                    className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-secondary)]"
                  >
                    <StoreIcon size={15} strokeWidth={2} className="text-amber-500" aria-hidden="true" />
                    <span className="font-medium">My Store</span>
                  </Link>
                  <Link
                    to="/seller/earnings"
                    onClick={() => setMarketProfileOpen(false)}
                    className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-secondary)]"
                  >
                    <FaShoppingBag className="text-amber-500" />
                    <span className="font-medium">Seller earnings</span>
                  </Link>
                </>
              ) : user.isVerified ? (
                <Link
                  to="/become-seller"
                  onClick={() => setMarketProfileOpen(false)}
                  className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-secondary)]"
                >
                  <FaStore className="text-amber-500" />
                  <span className="font-medium">Become a Seller</span>
                </Link>
              ) : (
                <div className="mx-3 my-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-700 dark:bg-amber-900/20 dark:text-amber-300">
                  Get verified by an admin to apply as a seller.
                </div>
              )}

              <div className="mx-2 my-2 rounded-2xl bg-[var(--bg-card)] p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <FaBell className="text-violet-500" />
                    <p className="text-xs font-bold text-[var(--text-primary)]">Marketplace notifications</p>
                  </div>
                  <Link
                    to="/notifications"
                    onClick={() => setMarketProfileOpen(false)}
                    className="text-[11px] font-semibold text-violet-600 hover:text-violet-700 dark:text-violet-300 dark:hover:text-violet-200"
                  >
                    View all
                  </Link>
                </div>

                <div className="mt-2 space-y-2">
                  {marketNotificationsLoading ? (
                    <div className="flex items-center gap-2 rounded-xl bg-[var(--bg-secondary)] px-3 py-2 text-xs text-[var(--text-muted)]">
                      <FaSpinner className="animate-spin" />
                      Loading notifications
                    </div>
                  ) : marketNotificationsError ? (
                    <p className="rounded-xl bg-red-50 px-3 py-2 text-xs text-red-600 dark:bg-red-900/20 dark:text-red-300">
                      {marketNotificationsError}
                    </p>
                  ) : marketNotifications.length > 0 ? (
                    marketNotifications.map(notification => (
                      <Link
                        key={notification._id}
                        to="/notifications"
                        onClick={() => setMarketProfileOpen(false)}
                        className="flex gap-2 rounded-xl bg-[var(--bg-secondary)] px-3 py-2 text-left transition-colors hover:bg-violet-50 dark:hover:bg-violet-900/20"
                      >
                        <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${notification.isRead ? 'bg-[var(--border-color)]' : 'bg-violet-500'}`} />
                        <span className="min-w-0">
                          <span className="line-clamp-2 text-xs font-medium text-[var(--text-primary)]">
                            {notification.message}
                          </span>
                          <span className="mt-0.5 block text-[10px] text-[var(--text-muted)]">
                            {new Date(notification.createdAt).toLocaleString()}
                          </span>
                        </span>
                      </Link>
                    ))
                  ) : (
                    <p className="rounded-xl bg-[var(--bg-secondary)] px-3 py-2 text-xs text-[var(--text-muted)]">
                      No marketplace notifications yet.
                    </p>
                  )}
                </div>
              </div>
              <Link
                to="/profile"
                onClick={() => setMarketProfileOpen(false)}
                className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-secondary)]"
              >
                <FaUserCircle className="text-violet-500" />
                <span className="font-medium">Account profile</span>
              </Link>
            </div>
          </div>
        </SellerDialog>
      )}

      {/* Marketplace loading state */}
      {/* ── Product grid ──────────────────────────────────────────────────────── */}
      <div className="lekhon-marketplace-content max-w-7xl mx-auto px-4 py-6">
        {showCategoryNav && (
          <section className="sd-theme marketplace-category-nav" aria-label="Category navigation">
            {breadcrumbTrail.length > 0 && (
              <nav aria-label="Category breadcrumb" className="marketplace-breadcrumbs">
                <div className="marketplace-breadcrumbs__trail">
                  <button
                    type="button"
                    className="marketplace-breadcrumbs__link"
                    onClick={() => selectCategory('')}
                  >
                    All categories
                  </button>
                  {breadcrumbTrail.map((crumb, index) => {
                    const isCurrent = index === breadcrumbTrail.length - 1;
                    return (
                      <React.Fragment key={`${crumb}-${index}`}>
                        <FaChevronRight size={9} className="marketplace-breadcrumbs__sep" aria-hidden="true" />
                        {isCurrent ? (
                          <span className="marketplace-breadcrumbs__current" aria-current="page">
                            {crumb}
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="marketplace-breadcrumbs__link"
                            onClick={() => selectCategory(crumb)}
                          >
                            {crumb}
                          </button>
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>
                <button
                  type="button"
                  className="marketplace-breadcrumbs__clear"
                  onClick={() => selectCategory('')}
                  aria-label={`Clear category ${filters.category}`}
                >
                  <X size={13} strokeWidth={2} aria-hidden="true" />
                  <span>Clear category</span>
                </button>
              </nav>
            )}

            {navigation.categories.length > 0 && (
              <nav
                aria-label={filters.category ? 'Subcategories' : 'Browse categories'}
                className="marketplace-category-row"
              >
                <div className="marketplace-category-row__list">
                  {navigation.categories.map(category => {
                    const isActive = filters.category.toLowerCase() === category.label.toLowerCase();
                    return (
                      <button
                        type="button"
                        key={category.label}
                        aria-pressed={isActive}
                        className={`marketplace-category-chip${isActive ? ' is-active' : ''}`}
                        onClick={() => selectCategory(category.label)}
                        aria-label={`${category.label}, ${category.count.toLocaleString()} product${category.count === 1 ? '' : 's'}`}
                      >
                        <span className="marketplace-category-chip__label">{category.label}</span>
                        <span className="marketplace-category-chip__count" aria-hidden="true">
                          {category.count.toLocaleString()}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </nav>
            )}
          </section>
        )}

        {showCatalogueShowcase && <CatalogueShowcase products={products} />}
        {canUseCollections ? (
          <section
            className={`sd-theme lekhorin-catalog${filters.category ? ' lekhorin-catalog--category' : ''}`}
            aria-label={filters.category ? 'Active category' : 'Marketplace catalogue'}
          >
            <div className="lekhorin-catalog__top">
              {filters.category ? (
                <div className="sp-category lekhorin-catalog__category-bar">
                  <div>
                    <p className="lekhorin-catalog__eyebrow">
                      {filters.collection ? activeCollectionHeading : 'Category'}
                    </p>
                    <h1 className="lekhorin-catalog__title">{filters.category}</h1>
                  </div>
                  <button
                    type="button"
                    className="sd-btn-secondary lekhorin-catalog__clear-btn"
                    onClick={() => selectCategory('')}
                  >
                    Clear category
                  </button>
                </div>
              ) : (
                <div className="lekhorin-catalog__intro">
                  <p className="lekhorin-catalog__eyebrow">Marketplace catalogue</p>
                  <h2 className="lekhorin-catalog__title">{activeCollectionHeading}</h2>
                  <p className="lekhorin-catalog__subtitle">
                    Explore marketplace listings across collections.
                  </p>
                </div>
              )}
              {walletPanel}
            </div>

            <div role="group" aria-label="Browse collections" className="lekhorin-catalog__collections">
              {collections.map(([key, label]) => (
                <button
                  type="button"
                  key={key}
                  aria-pressed={filters.collection === key}
                  className={`lekhorin-catalog__collection-btn${filters.collection === key ? ' is-active' : ''}`}
                  onClick={() => selectCollection(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </section>
        ) : walletPanel ? (
          <section className="sd-theme lekhorin-catalog lekhorin-catalog--compact" aria-label="Lekhorin test wallet">
            {walletPanel}
          </section>
        ) : null}

        <div className="sd-theme marketplace-results-bar">
          <div className="marketplace-results-bar__summary">
            <p className="marketplace-results-bar__count" role="status" aria-live="polite">
              {loading
                ? 'Loading products...'
                : marketplaceError
                  ? 'Could not load results'
                  : `${total.toLocaleString()} product${total !== 1 ? 's' : ''} found`}
            </p>
            <button
              type="button"
              className="marketplace-results-bar__sort"
              onClick={openFiltersDialog}
              aria-haspopup="dialog"
              aria-expanded={filterOpen}
              aria-label={`Sorted by ${effectiveSortLabel}. Open filters and sort`}
            >
              <SlidersHorizontal size={13} strokeWidth={2} aria-hidden="true" />
              <span>Sort: {effectiveSortLabel}</span>
            </button>
          </div>
          {hasResettableFilters && (
            <button
              type="button"
              className="marketplace-results-bar__clear"
              onClick={handleClearFilters}
            >
              Clear all
            </button>
          )}
        </div>

        {loading && <MarketplaceLoading compact={products.length > 0} />}
        {!filters.collection && <BrowseSponsored filters={filters} input={searchInput} ready={!loading && !hasMarketplaceState}/>}

        {visibleHistory.recommendedProducts?.length > 0 && showCatalogueShowcase && (
          <section className="mb-8">
            <div className="mb-3">
              <h2 className="text-sm font-bold text-[var(--text-primary)]">For you</h2>
              <p className="mt-0.5 text-xs text-[var(--sd-text-secondary)]">Based on saved items, browsing and purchases</p>
            </div>
            <div className="lekhon-market-grid grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
              {visibleHistory.recommendedProducts.slice(0, 5).map(product => (
                <ProductCard
                  key={`recommended-${product._id || product.id}`}
                  product={product}
                  onAddToCart={handleAddToCart}
                  onProductView={handleProductView}
                  onLongPreview={openQuickPreview}
                />
              ))}
            </div>
          </section>
        )}

        {visibleHistory.recentProducts?.length > 0 && showPersonalizedSections && (
          <section className="mb-6">
            <div className="mb-3">
              <h2 className="text-sm font-bold text-[var(--text-primary)]">Recently viewed</h2>
            </div>
            <div className="flex gap-3 overflow-x-auto pb-1 scrollbar-hide">
              {visibleHistory.recentProducts
                .filter(item => item.slug && item.title)
                .slice(0, 8)
                .map(item => {
                  const safeThumbnail = getSafeImageUrl(item.thumbnail);
                  return (
                    <Link
                      key={item.id}
                      to={marketplaceProductPath(item)}
                      className="shrink-0 w-56 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] hover:border-violet-300 dark:hover:border-violet-700 hover:shadow-lg transition-all overflow-hidden"
                    >
                      <div className="h-24 bg-[var(--bg-secondary)]">
                        {safeThumbnail ? (
                          <img src={safeThumbnail} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                        ) : (
                          <div className="w-full h-full grid place-items-center text-[var(--text-muted)]">
                            <FaShoppingBag size={18} />
                          </div>
                        )}
                      </div>
                      <div className="p-3">
                        <p className="text-xs font-semibold text-[var(--text-primary)] line-clamp-2 min-h-[2rem]">{item.title}</p>
                        <div className="mt-2 flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[var(--text-primary)]">
                            {item.isFree ? 'Free' : `Rs. ${Number(item.price || 0).toLocaleString('en-IN')}`}
                          </span>
                          {item.type && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-[var(--bg-secondary)] text-[var(--text-muted)] capitalize">
                              {item.type}
                            </span>
                          )}
                        </div>
                      </div>
                    </Link>
                  );
                })}
            </div>
          </section>
        )}

        {hasMarketplaceState ? (
          <MarketplaceState
            type={emptyStateType}
            query={filters.search}
            activeTypeLabel={selectedTypeOption?.label || ''}
            hasFilters={Boolean(hasResettableFilters)}
            onClearFilters={handleClearFilters}
            onRetry={() => fetchProducts(1, true)}
          />
        ) : (
          <>
            <div className="lekhon-market-grid grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
              {products.map(p => (
                <ProductCard
                  key={p._id}
                  product={p}
                  onAddToCart={handleAddToCart}
                  onProductView={handleProductView}
                  onLongPreview={openQuickPreview}
                />
              ))}
            </div>

            {reachedLimit && pageLimit.truncated && filters.type !== SAVED_TYPE_FILTER && (
              <p role="status" className="mt-8 text-center text-sm text-[var(--text-secondary)]">
                Narrow your search or choose a category to see more matches.
              </p>
            )}
            {/* Load more */}
            {hasMoreProducts && (
              <div ref={loadMoreRef} className="text-center mt-8 min-h-16">
                <button
                  onClick={() => fetchProducts(page + 1)}
                  disabled={loading || loadingMore}
                  className="inline-flex items-center justify-center gap-2 px-8 py-3 rounded-xl border border-[var(--border-color)] text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] transition-colors disabled:opacity-50"
                >
                  {loadingMore && <FaSpinner className="animate-spin" size={12} />}
                  {loadingMore ? 'Loading more...' : 'Load more'}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      <CartDrawer open={cartOpen} onClose={() => setCartOpen(false)} />
      {quickPreviewProduct && (
        <ProductQuickPreview
          key={`${getProductId(quickPreviewProduct)}:${quickPreviewProduct.dealVariantId || quickPreviewProduct.selectedVariantId || ''}`}
          product={quickPreviewProduct}
          busy={quickPreviewBusy}
          actionError={quickPreviewError}
          actionNeedsRecheck={quickPreviewNeedsRecheck}
          onClearError={clearQuickPreviewError}
          onClose={closeQuickPreview}
          onAddToCart={addPreviewProductToCart}
          onBuyNow={handlePreviewBuyNow}
          onOpenDetail={openPreviewProductDetail}
        />
      )}
    </div>
  );
};

export default Marketplace;
