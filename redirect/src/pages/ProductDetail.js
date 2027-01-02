// import React, { useState, useEffect, useLayoutEffect, useContext, useMemo, useRef } from 'react';
// import { useParams, useNavigate, Link } from 'react-router-dom';
// import { AuthContext } from '../context/AuthContext';
// import api from '../services/api';
// import StarRating from '../components/StarRating';
// import SellerBadge from '../components/SellerBadge';
// import CartDrawer from '../components/CartDrawer';
// import ProductCard from '../components/ProductCard';
// import { addGuestCartItem } from '../utils/guestCart';
// import { readSessionJson, readSessionValue, writeSessionJson, writeSessionValue } from '../utils/sessionBackedStorage';
// import { getSafeHttpUrl, getSafeImageUrl } from '../utils/safeMediaUrls';
// import { MdVerified } from 'react-icons/md';
// import {
//   FaArrowRight,
//   FaBolt,
//   FaBox,
//   FaBoxOpen,
//   FaCheckCircle,
//   FaChevronDown,
//   FaChevronUp,
//   FaClipboardList,
//   FaDownload,
//   FaExclamationCircle,
//   FaExternalLinkAlt,
//   FaFlag,
//   FaGlobeAsia,
//   FaHeart,
//   FaInfoCircle,
//   FaMapMarkerAlt,
//   FaQuestionCircle,
//   FaRegHeart,
//   FaRegImages,
//   FaShareAlt,
//   FaShieldAlt,
//   FaShoppingBag,
//   FaShoppingCart,
//   FaExpand,
//   FaSpinner,
//   FaStore,
//   FaTag,
//   FaTimes,
//   FaTruck,
//   FaUserCircle,
//   FaWhatsapp,
//   FaSearchMinus,
//   FaSearchPlus,
// } from 'react-icons/fa';
// import { FaXTwitter } from 'react-icons/fa6';

// const PINCODE_REGEX = /^[1-9][0-9]{5}$/;
// const DELIVERY_PINCODE_KEY = 'lekhon-delivery-pincode';
// const PERSONALIZATION_KEY = 'lekhon-marketplace-personalization:v1';
// const PRODUCT_RAIL_LIMIT = 12;
// const PRODUCT_TYPE_ORDER = ['physical', 'digital', 'service', 'external'];
// const VIEWER_ZOOM_CENTER = { x: 50, y: 50 };

// const emptyPersonalization = {
//   version: 1,
//   recentSearches: [],
//   recentProducts: [],
//   recommendedProducts: [],
//   categoryCounts: {},
//   typeCounts: {},
// };

// const formatPrice = (value = 0) => `Rs. ${Number(value || 0).toLocaleString('en-IN')}`;
// const getArray = (value) => (Array.isArray(value) ? value : []);
// const getWishlistItems = (data = {}) => getArray(data.products || data.items || data.wishlist);
// const getWishlistProduct = (item = {}) => item.product || item.productId || item;
// const getWishlistProductId = (item = {}) => String(getWishlistProduct(item)?._id || getWishlistProduct(item)?.id || '');
// const toSafeDescriptionText = (value = '') => String(value || '')
//   .replace(/<\s*br\s*\/?>/gi, '\n')
//   .replace(/<\/p>/gi, '\n\n')
//   .replace(/<[^>]*>/g, '')
//   .replace(/&nbsp;/gi, ' ')
//   .trim();

// const scrollProductPageToTop = () => {
//   if (typeof window === 'undefined') return;

//   window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
//   const scroller = document.scrollingElement || document.documentElement;
//   if (scroller) scroller.scrollTop = 0;
//   document.body.scrollTop = 0;
// };

// const ProductDetailLoading = () => (
//   <div className="min-h-screen bg-[var(--bg-primary)] px-4 py-6">
//     <div className="marketplace-detail-skeleton mx-auto max-w-6xl" role="status" aria-live="polite" aria-label="Loading product details">
//       <div className="marketplace-detail-skeleton__gallery">
//         <span className="marketplace-skeleton-line marketplace-detail-skeleton__image" />
//         <div className="marketplace-detail-skeleton__thumbs">
//           {[0, 1, 2, 3].map((item) => (
//             <span key={item} className="marketplace-skeleton-line" />
//           ))}
//         </div>
//       </div>
//       <div className="marketplace-detail-skeleton__info">
//         <span className="marketplace-skeleton-line marketplace-detail-skeleton__pill" />
//         <span className="marketplace-skeleton-line marketplace-detail-skeleton__title" />
//         <span className="marketplace-skeleton-line marketplace-detail-skeleton__title marketplace-detail-skeleton__title--short" />
//         <div className="marketplace-detail-skeleton__price-row">
//           <span className="marketplace-skeleton-line" />
//           <span className="marketplace-skeleton-line" />
//         </div>
//         <div className="marketplace-detail-skeleton__actions">
//           <span className="marketplace-skeleton-line" />
//           <span className="marketplace-skeleton-line" />
//         </div>
//         <div className="marketplace-detail-skeleton__seller">
//           <span className="marketplace-skeleton-line" />
//           <span className="marketplace-skeleton-line" />
//         </div>
//       </div>
//       <div className="marketplace-detail-skeleton__tabs">
//         {[0, 1, 2, 3, 4].map((item) => (
//           <span key={item} className="marketplace-skeleton-line" />
//         ))}
//       </div>
//     </div>
//   </div>
// );

// const ProductRail = ({
//   title,
//   subtitle,
//   products,
//   loading = false,
//   emptyText,
//   actionLabel,
//   actionTo = '/marketplace',
// }) => (
//   <section className="mt-8 space-y-3">
//     <div className="flex items-end justify-between gap-3">
//       <div>
//         <h2 className="text-lg font-bold text-[var(--text-primary)]">{title}</h2>
//         {subtitle && <p className="mt-0.5 text-xs text-[var(--text-muted)]">{subtitle}</p>}
//       </div>
//       {actionLabel && (
//         <Link
//           to={actionTo}
//           className="shrink-0 text-xs font-semibold text-violet-600 transition-colors hover:text-violet-500 dark:text-violet-400"
//         >
//           {actionLabel}
//         </Link>
//       )}
//     </div>

//     {loading && products.length === 0 ? (
//       <div className="grid grid-flow-col auto-cols-[minmax(10.25rem,11.5rem)] gap-3 overflow-x-auto pb-2 sm:auto-cols-[minmax(11.5rem,13rem)]">
//         {[0, 1, 2, 3].map(item => (
//           <div key={item} className="h-64 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] p-3">
//             <div className="h-32 animate-pulse rounded-lg bg-[var(--bg-secondary)]" />
//             <div className="mt-3 h-3 w-2/3 animate-pulse rounded bg-[var(--bg-secondary)]" />
//             <div className="mt-2 h-3 w-full animate-pulse rounded bg-[var(--bg-secondary)]" />
//             <div className="mt-5 h-8 animate-pulse rounded-lg bg-[var(--bg-secondary)]" />
//           </div>
//         ))}
//       </div>
//     ) : products.length > 0 ? (
//       <div className="-mx-4 overflow-x-auto overscroll-x-contain px-4 pb-2 sm:mx-0 sm:px-0">
//         <div className="grid grid-flow-col auto-cols-[minmax(10.25rem,11.5rem)] gap-3 sm:auto-cols-[minmax(11.5rem,13rem)]">
//           {products.map(product => (
//             <ProductCard
//               key={product._id}
//               product={product}
//               onProductView={rememberLocalProductView}
//               className="h-full min-w-0"
//             />
//           ))}
//         </div>
//       </div>
//     ) : (
//       <div className="rounded-2xl border border-dashed border-[var(--border-color)] bg-[var(--bg-card)] px-4 py-5 text-sm text-[var(--text-muted)]">
//         {emptyText}
//       </div>
//     )}
//   </section>
// );

// const getStoredPincode = () => {
//   return readSessionValue(DELIVERY_PINCODE_KEY);
// };

// const saveStoredPincode = (pincode) => {
//   writeSessionValue(DELIVERY_PINCODE_KEY, pincode);
// };

// const normalizeRailProduct = (item = {}) => {
//   const id = item._id || item.id || item.productId?._id || item.productId;
//   const title = String(item.title || item.productId?.title || '').trim();
//   const slug = String(item.slug || item.productId?.slug || '').trim();
//   if (!id || !title || !slug) return null;

//   return {
//     ...item,
//     _id: String(id),
//     title,
//     slug,
//     thumbnail: getSafeImageUrl(item.thumbnail || item.productId?.thumbnail),
//     price: Number(item.price ?? item.productId?.price ?? 0),
//     compareAtPrice: Number(item.compareAtPrice ?? item.productId?.compareAtPrice ?? 0),
//     isFree: Boolean(item.isFree ?? item.productId?.isFree),
//     type: item.type || item.productId?.type || 'digital',
//     category: getArray(item.category || item.productId?.category),
//     averageRating: Number(item.averageRating ?? item.productId?.averageRating ?? 0),
//     reviewCount: Number(item.reviewCount ?? item.productId?.reviewCount ?? 0),
//     sellerId: item.sellerId || item.productId?.sellerId || null,
//     viewedAt: item.viewedAt || item.ts || Date.now(),
//   };
// };

// const uniqueRailProducts = (items = [], excludeIds = []) => {
//   const excluded = new Set(excludeIds.filter(Boolean).map(String));
//   const productMap = new Map();

//   items.forEach(item => {
//     const product = normalizeRailProduct(item);
//     if (!product || excluded.has(String(product._id))) return;
//     const existing = productMap.get(product._id);
//     const existingTime = new Date(existing?.viewedAt || 0).getTime();
//     const nextTime = new Date(product.viewedAt || 0).getTime();
//     if (!existing || nextTime >= existingTime) productMap.set(product._id, product);
//   });

//   return [...productMap.values()].slice(0, PRODUCT_RAIL_LIMIT);
// };

// const balanceRailProductsByType = (items = [], excludeIds = []) => {
//   const excluded = new Set(excludeIds.filter(Boolean).map(String));
//   const seen = new Set();
//   const groups = new Map(PRODUCT_TYPE_ORDER.map(type => [type, []]));

//   items.forEach(item => {
//     const product = normalizeRailProduct(item);
//     if (!product || excluded.has(product._id) || seen.has(product._id)) return;
//     seen.add(product._id);
//     const type = PRODUCT_TYPE_ORDER.includes(product.type) ? product.type : 'other';
//     if (!groups.has(type)) groups.set(type, []);
//     groups.get(type).push(product);
//   });

//   const order = [
//     ...PRODUCT_TYPE_ORDER,
//     ...[...groups.keys()].filter(type => !PRODUCT_TYPE_ORDER.includes(type)),
//   ];
//   const balanced = [];
//   while (balanced.length < PRODUCT_RAIL_LIMIT && order.some(type => groups.get(type)?.length)) {
//     order.forEach(type => {
//       if (balanced.length >= PRODUCT_RAIL_LIMIT) return;
//       const nextProduct = groups.get(type)?.shift();
//       if (nextProduct) balanced.push(nextProduct);
//     });
//   }

//   return balanced;
// };

// const loadMarketplacePersonalization = () => ({
//   ...emptyPersonalization,
//   ...readSessionJson(PERSONALIZATION_KEY, emptyPersonalization),
// });

// const rememberLocalProductView = (product) => {
//   if (!product?._id) return emptyPersonalization;

//   const previous = loadMarketplacePersonalization();
//   const nextProduct = {
//     id: product._id,
//     title: product.title,
//     slug: product.slug,
//     thumbnail: getSafeImageUrl(product.thumbnail),
//     price: product.price,
//     compareAtPrice: product.compareAtPrice,
//     isFree: product.isFree,
//     type: product.type,
//     category: getArray(product.category),
//     averageRating: product.averageRating,
//     reviewCount: product.reviewCount,
//     sellerId: product.sellerId,
//     viewedAt: Date.now(),
//   };
//   const recentProducts = uniqueRailProducts([
//     nextProduct,
//     ...(previous.recentProducts || []),
//   ]).map(item => ({
//     id: item._id,
//     title: item.title,
//     slug: item.slug,
//     thumbnail: item.thumbnail,
//     price: item.price,
//     compareAtPrice: item.compareAtPrice,
//     isFree: item.isFree,
//     type: item.type,
//     category: item.category,
//     averageRating: item.averageRating,
//     reviewCount: item.reviewCount,
//     sellerId: item.sellerId,
//     viewedAt: item.viewedAt,
//   }));

//   const next = {
//     ...previous,
//     recentProducts,
//   };
//   writeSessionJson(PERSONALIZATION_KEY, next);
//   return next;
// };

// const normalizeDistribution = (ratingSummary, reviews) => {
//   const fallback = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
//   if (ratingSummary?.distribution) {
//     return { ...fallback, ...ratingSummary.distribution };
//   }
//   reviews.forEach((review) => {
//     const rating = Math.round(Number(review.rating) || 0);
//     if (rating >= 1 && rating <= 5) fallback[rating] += 1;
//   });
//   return fallback;
// };

// const reviewLocation = (review) => review.country || review.buyerId?.country || '';
// const isInternationalReview = (review) => {
//   const country = reviewLocation(review).trim().toLowerCase();
//   return country && country !== 'india' && country !== 'in';
// };
// const reviewRatingValue = (review) => Math.round(Number(review.rating) || 0);
// const sortReviewsByRating = (items, rating) => {
//   if (!rating) return items;
//   return [...items].sort((first, second) => {
//     const firstMatches = reviewRatingValue(first) === rating;
//     const secondMatches = reviewRatingValue(second) === rating;
//     if (firstMatches !== secondMatches) return firstMatches ? -1 : 1;
//     return new Date(second.createdAt || 0) - new Date(first.createdAt || 0);
//   });
// };

// const ProductDetail = () => {
//   const { slug } = useParams();
//   const { user } = useContext(AuthContext);
//   const navigate = useNavigate();

//   const [product, setProduct] = useState(null);
//   const [reviews, setReviews] = useState([]);
//   const [ratingSummary, setRatingSummary] = useState(null);
//   const [related, setRelated] = useState([]);
//   const [recentViewedProducts, setRecentViewedProducts] = useState([]);
//   const [otherProducts, setOtherProducts] = useState([]);
//   const [recentLoading, setRecentLoading] = useState(false);
//   const [othersLoading, setOthersLoading] = useState(false);
//   const [loading, setLoading] = useState(true);
//   const [cartOpen, setCartOpen] = useState(false);
//   const [activeFaq, setActiveFaq] = useState(null);
//   const [activeImg, setActiveImg] = useState(0);
//   const [imageZoom, setImageZoom] = useState({ active: false, x: 50, y: 50, lensX: 0, lensY: 0 });
//   const [imageViewerOpen, setImageViewerOpen] = useState(false);
//   const [imageViewerZoomed, setImageViewerZoomed] = useState(false);
//   const [imageViewerZoomFocus, setImageViewerZoomFocus] = useState(VIEWER_ZOOM_CENTER);
//   const [cartAdding, setCartAdding] = useState(false);
//   const [wishlisted, setWishlisted] = useState(false);
//   const [copied, setCopied] = useState(false);
//   const [activeInfoTab, setActiveInfoTab] = useState('description');
//   const [activeReviewRating, setActiveReviewRating] = useState(null);
//   const [deliveryOpen, setDeliveryOpen] = useState(false);
//   const [deliveryPincode, setDeliveryPincode] = useState(getStoredPincode);
//   const [deliveryEstimate, setDeliveryEstimate] = useState(null);
//   const [deliveryLoading, setDeliveryLoading] = useState(false);
//   const [deliveryError, setDeliveryError] = useState('');
//   const mainImageRef = useRef(null);
//   const infoTabRailRef = useRef(null);
//   const infoTabDragRef = useRef({ isDown: false, startX: 0, scrollLeft: 0, moved: false });

//   useLayoutEffect(() => {
//     scrollProductPageToTop();
//   }, [slug]);

//   useEffect(() => {
//     setLoading(true);
//     setActiveImg(0);
//     setActiveFaq(null);
//     setActiveInfoTab('description');
//     setActiveReviewRating(null);
//     setImageZoom({ active: false, x: 50, y: 50, lensX: 0, lensY: 0 });
//     setImageViewerOpen(false);
//     setImageViewerZoomed(false);
//     setImageViewerZoomFocus(VIEWER_ZOOM_CENTER);
//     setDeliveryOpen(false);
//     setDeliveryEstimate(null);
//     setDeliveryError('');
//     setRecentViewedProducts([]);
//     setOtherProducts([]);

//     api.get(`/marketplace/${slug}`)
//       .then(({ data }) => {
//         setProduct(data.product);
//         setReviews(data.reviews || []);
//         setRatingSummary(data.ratingSummary || null);
//         setRelated(data.related || []);
//       })
//       .catch(() => navigate('/marketplace'))
//       .finally(() => setLoading(false));
//   }, [slug, navigate]);

//   useEffect(() => {
//     if (!product?._id) return undefined;

//     let cancelled = false;
//     const currentProductId = String(product._id);
//     const localBefore = loadMarketplacePersonalization();
//     setRecentViewedProducts(uniqueRailProducts(localBefore.recentProducts || [], [currentProductId]));
//     rememberLocalProductView(product);

//     if (!user) return undefined;

//     setRecentLoading(true);
//     api.post('/marketplace/personalization/view', { productId: product._id })
//       .catch(() => null)
//       .then(() => api.get('/marketplace/personalization'))
//       .then(({ data }) => {
//         if (cancelled) return;
//         const localAfter = loadMarketplacePersonalization();
//         setRecentViewedProducts(uniqueRailProducts([
//           ...(data.personalization?.recentProducts || []),
//           ...(localAfter.recentProducts || []),
//         ], [currentProductId]));
//       })
//       .catch(() => {
//         if (!cancelled) {
//           const localAfter = loadMarketplacePersonalization();
//           setRecentViewedProducts(uniqueRailProducts(localAfter.recentProducts || [], [currentProductId]));
//         }
//       })
//       .finally(() => {
//         if (!cancelled) setRecentLoading(false);
//       });

//     return () => {
//       cancelled = true;
//     };
//   }, [product, user]);

//   useEffect(() => {
//     if (!product?._id) return undefined;

//     let cancelled = false;
//     setOthersLoading(true);
//     api.get('/marketplace', {
//       params: {
//         limit: 48,
//         sort: 'popular',
//       },
//     })
//       .then(({ data }) => {
//         if (cancelled) return;
//         setOtherProducts(balanceRailProductsByType(data.products || [], [String(product._id)]));
//       })
//       .catch(() => {
//         if (!cancelled) setOtherProducts([]);
//       })
//       .finally(() => {
//         if (!cancelled) setOthersLoading(false);
//       });

//     return () => {
//       cancelled = true;
//     };
//   }, [product?._id]);

//   useEffect(() => {
//     if (!user || !product?._id) {
//       setWishlisted(false);
//       return undefined;
//     }

//     let cancelled = false;
//     api.get('/marketplace/wishlist')
//       .then(({ data }) => {
//         if (cancelled) return;
//         const savedIds = getWishlistItems(data).map(getWishlistProductId);
//         setWishlisted(savedIds.includes(String(product._id)));
//       })
//       .catch(() => {
//         if (!cancelled) setWishlisted(false);
//       });

//     return () => {
//       cancelled = true;
//     };
//   }, [product?._id, user]);

//   const computedRatingSummary = useMemo(() => {
//     const distribution = normalizeDistribution(ratingSummary, reviews);
//     const total = Number(ratingSummary?.total ?? product?.reviewCount ?? reviews.length) || 0;
//     const average = Number(ratingSummary?.average ?? product?.averageRating ?? 0) || 0;
//     return { average, total, distribution };
//   }, [product?.averageRating, product?.reviewCount, ratingSummary, reviews]);

//   const reviewImages = useMemo(
//     () => reviews.flatMap((review) => review.images || []).map(getSafeImageUrl).filter(Boolean).slice(0, 10),
//     [reviews]
//   );

//   const topReviews = useMemo(
//     () => sortReviewsByRating(reviews.filter((review) => !isInternationalReview(review)), activeReviewRating),
//     [activeReviewRating, reviews]
//   );

//   const internationalReviews = useMemo(
//     () => sortReviewsByRating(reviews.filter(isInternationalReview), activeReviewRating),
//     [activeReviewRating, reviews]
//   );

//   const productThemes = useMemo(
//     () => [...new Set([...(product?.tags || []), ...(product?.category || [])].filter(Boolean))].slice(0, 8),
//     [product?.category, product?.tags]
//   );

//   const productImages = useMemo(() => {
//     const gallery = Array.isArray(product?.images) ? product.images.filter(Boolean) : [];
//     const sources = gallery.length ? gallery : [product?.thumbnail];
//     return [...new Set(sources.map(getSafeImageUrl).filter(Boolean))];
//   }, [product?.images, product?.thumbnail]);

//   const activeImage = productImages[activeImg] || productImages[0] || '';

//   useEffect(() => {
//     if (activeImg <= productImages.length - 1) return;
//     setActiveImg(0);
//   }, [activeImg, productImages.length]);

//   useEffect(() => {
//     if (!imageViewerOpen) return undefined;

//     const previousOverflow = document.body.style.overflow;
//     const handleKeyDown = (event) => {
//       if (event.key === 'Escape') {
//         setImageViewerOpen(false);
//         setImageViewerZoomFocus(VIEWER_ZOOM_CENTER);
//       }
//       if (event.key === '+' || event.key === '=') setImageViewerZoomed(true);
//       if (event.key === '-') {
//         setImageViewerZoomed(false);
//         setImageViewerZoomFocus(VIEWER_ZOOM_CENTER);
//       }
//     };

//     document.body.style.overflow = 'hidden';
//     window.addEventListener('keydown', handleKeyDown);

//     return () => {
//       document.body.style.overflow = previousOverflow;
//       window.removeEventListener('keydown', handleKeyDown);
//     };
//   }, [imageViewerOpen]);

//   if (loading) return <ProductDetailLoading />;
//   if (!product) return null;

//   const discount = product.compareAtPrice && product.compareAtPrice > product.price
//     ? Math.round(((product.compareAtPrice - product.price) / product.compareAtPrice) * 100)
//     : 0;

//   const seller = product.sellerId;
//   const sellerAverageRating = Number(seller?.storeRating?.averageRating || 0);
//   const safeSellerProfileImage = getSafeImageUrl(seller?.profileImage);
//   const isValidPincode = PINCODE_REGEX.test(deliveryPincode.trim());
//   const baseDeliveryEstimate = {
//     estimatedDeliveryDays: product.physical?.estimatedDeliveryDays || 7,
//     shippingFee: product.physical?.shippingFee || 0,
//     isFreeShipping: !product.physical?.shippingFee,
//     deliverable: Number(product.physical?.stock || 0) > 0,
//   };
//   const shownDeliveryEstimate = deliveryEstimate || baseDeliveryEstimate;
//   const shippingText = shownDeliveryEstimate.shippingFee > 0
//     ? formatPrice(shownDeliveryEstimate.shippingFee)
//     : 'Free';

//   const updateImageZoom = (event) => {
//     const rect = event.currentTarget.getBoundingClientRect();
//     const x = Math.min(100, Math.max(0, ((event.clientX - rect.left) / rect.width) * 100));
//     const y = Math.min(100, Math.max(0, ((event.clientY - rect.top) / rect.height) * 100));
//     const lensSize = 132;
//     const lensX = Math.min(rect.width - lensSize, Math.max(0, event.clientX - rect.left - lensSize / 2));
//     const lensY = Math.min(rect.height - lensSize, Math.max(0, event.clientY - rect.top - lensSize / 2));

//     setImageZoom({ active: true, x, y, lensX, lensY });
//   };

//   const getViewerZoomFocus = (event) => {
//     const rect = event.currentTarget.getBoundingClientRect();
//     if (!rect.width || !rect.height) return VIEWER_ZOOM_CENTER;

//     return {
//       x: Math.min(100, Math.max(0, ((event.clientX - rect.left) / rect.width) * 100)),
//       y: Math.min(100, Math.max(0, ((event.clientY - rect.top) / rect.height) * 100)),
//     };
//   };

//   const updateViewerZoomFocus = (event) => {
//     if (!imageViewerZoomed) return;
//     setImageViewerZoomFocus(getViewerZoomFocus(event));
//   };

//   const toggleImageViewerZoom = (event) => {
//     if (imageViewerZoomed) {
//       setImageViewerZoomed(false);
//       setImageViewerZoomFocus(VIEWER_ZOOM_CENTER);
//       return;
//     }

//     setImageViewerZoomFocus(getViewerZoomFocus(event));
//     setImageViewerZoomed(true);
//   };

//   const toggleImageViewerZoomFromControl = () => {
//     if (imageViewerZoomed) setImageViewerZoomFocus(VIEWER_ZOOM_CENTER);
//     setImageViewerZoomed(zoomed => !zoomed);
//   };

//   const openImageViewer = (index = activeImg) => {
//     setActiveImg(index);
//     setImageZoom({ active: false, x: 50, y: 50, lensX: 0, lensY: 0 });
//     setImageViewerZoomed(false);
//     setImageViewerZoomFocus(VIEWER_ZOOM_CENTER);
//     setImageViewerOpen(true);
//   };

//   const selectViewerImage = (index) => {
//     setActiveImg(index);
//     setImageViewerZoomed(false);
//     setImageViewerZoomFocus(VIEWER_ZOOM_CENTER);
//   };

//   const addToCart = async () => {
//     setCartAdding(true);
//     try {
//       if (user) {
//         await api.post('/marketplace/cart/add', { productId: product._id, qty: 1 });
//         window.dispatchEvent(new Event('cartUpdated'));
//       } else {
//         addGuestCartItem(product, 1);
//       }
//       setCartOpen(true);
//     } catch {}
//     setCartAdding(false);
//   };

//   const toggleWishlist = async () => {
//     if (!user) return navigate('/login');
//     try {
//       const { data } = await api.post(`/marketplace/wishlist/${product._id}`);
//       setWishlisted(data.added);
//       window.dispatchEvent(new CustomEvent('lekhon:saved-items-updated', {
//         detail: { type: 'product', id: product._id, saved: data.added },
//       }));
//     } catch {}
//   };

//   const handleExternalClick = async () => {
//     await api.post(`/marketplace/${product._id}/click`).catch(() => {});
//     const safeExternalUrl = getSafeHttpUrl(product.external?.url);
//     if (safeExternalUrl) window.open(safeExternalUrl, '_blank', 'noopener,noreferrer');
//   };

//   const copyLink = () => {
//     navigator.clipboard.writeText(window.location.href);
//     setCopied(true);
//     setTimeout(() => setCopied(false), 2000);
//   };

//   const checkDeliveryEstimate = async (event) => {
//     event?.preventDefault();
//     const pincode = deliveryPincode.trim();
//     if (!PINCODE_REGEX.test(pincode)) {
//       setDeliveryError('Enter a valid 6 digit Indian pincode.');
//       return;
//     }

//     setDeliveryLoading(true);
//     setDeliveryError('');
//     try {
//       const { data } = await api.get(`/marketplace/${product._id}/delivery-estimate`, {
//         params: { pincode },
//       });
//       setDeliveryEstimate(data.estimate);
//       saveStoredPincode(pincode);
//     } catch (error) {
//       setDeliveryError(error.response?.data?.message || 'Delivery estimate is unavailable right now.');
//     }
//     setDeliveryLoading(false);
//   };

//   const tabs = [
//     { id: 'description', label: 'Description', icon: FaInfoCircle },
//     { id: 'specifications', label: 'Specifications', icon: FaClipboardList },
//     { id: 'warranty', label: 'Warranty', icon: FaShieldAlt },
//     { id: 'origin', label: 'Country of Origin', icon: FaGlobeAsia },
//     { id: 'reviews', label: 'Rating & Reviews', icon: FaRegImages },
//     { id: 'qa', label: 'Questions & Answers', icon: FaQuestionCircle },
//     { id: 'returns', label: 'Return Policy', icon: FaBoxOpen },
//   ];

//   const handleInfoTabWheel = (event) => {
//     const rail = infoTabRailRef.current;
//     if (!rail || rail.scrollWidth <= rail.clientWidth) return;
//     if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
//     event.preventDefault();
//     rail.scrollLeft += event.deltaY;
//   };

//   const handleInfoTabMouseDown = (event) => {
//     const rail = infoTabRailRef.current;
//     if (!rail || rail.scrollWidth <= rail.clientWidth) return;
//     infoTabDragRef.current = {
//       isDown: true,
//       startX: event.clientX,
//       scrollLeft: rail.scrollLeft,
//       moved: false,
//     };
//   };

//   const stopInfoTabDrag = () => {
//     const wasMoved = infoTabDragRef.current.moved;
//     infoTabDragRef.current.isDown = false;
//     if (wasMoved) {
//       window.setTimeout(() => {
//         infoTabDragRef.current.moved = false;
//       }, 0);
//     }
//   };

//   const handleInfoTabMouseMove = (event) => {
//     const rail = infoTabRailRef.current;
//     const drag = infoTabDragRef.current;
//     if (!rail || !drag.isDown) return;

//     const distance = event.clientX - drag.startX;
//     if (Math.abs(distance) > 4) drag.moved = true;
//     rail.scrollLeft = drag.scrollLeft - distance;
//     if (drag.moved) event.preventDefault();
//   };

//   const handleInfoTabClick = (event, tabId) => {
//     if (infoTabDragRef.current.moved) {
//       event.preventDefault();
//       return;
//     }
//     setActiveInfoTab(tabId);
//   };

//   const renderDescription = () => (
//     <div className="prose prose-sm max-w-none text-[var(--text-secondary)] dark:prose-invert">
//       {toSafeDescriptionText(product.description) ? (
//         <p className="whitespace-pre-line">{toSafeDescriptionText(product.description)}</p>
//       ) : (
//         <p>No product description has been added yet.</p>
//       )}
//     </div>
//   );

//   const renderSpecifications = () => {
//     const specs = product.specifications || [];
//     return (
//       <div className="space-y-4">
//         {specs.length > 0 ? (
//           <div className="overflow-hidden rounded-xl border border-[var(--border-color)]">
//             {specs.map((item, index) => (
//               <div key={`${item.key}-${index}`} className="grid sm:grid-cols-[220px_1fr] border-b border-[var(--border-color)] last:border-b-0">
//                 <div className="bg-[var(--bg-secondary)] px-4 py-3 text-sm font-semibold text-[var(--text-primary)]">
//                   {item.key || 'Specification'}
//                 </div>
//                 <div className="px-4 py-3 text-sm text-[var(--text-secondary)]">
//                   {item.value || '-'}
//                 </div>
//               </div>
//             ))}
//           </div>
//         ) : (
//           <p className="text-sm text-[var(--text-muted)]">No specifications have been added yet.</p>
//         )}

//         {product.type === 'physical' && (
//           <div className="grid sm:grid-cols-3 gap-3">
//             <div className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-3">
//               <p className="text-xs text-[var(--text-muted)]">SKU</p>
//               <p className="mt-1 text-sm font-semibold text-[var(--text-primary)]">{product.physical?.sku || '-'}</p>
//             </div>
//             <div className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-3">
//               <p className="text-xs text-[var(--text-muted)]">Weight</p>
//               <p className="mt-1 text-sm font-semibold text-[var(--text-primary)]">{product.physical?.weight ? `${product.physical.weight} g` : '-'}</p>
//             </div>
//             <div className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-3">
//               <p className="text-xs text-[var(--text-muted)]">Minimum order</p>
//               <p className="mt-1 text-sm font-semibold text-[var(--text-primary)]">{product.physical?.minimumOrderQuantity || 1}</p>
//             </div>
//           </div>
//         )}

//         {product.type === 'service' && (
//           <div className="grid sm:grid-cols-2 gap-4">
//             {product.service?.includes?.length > 0 && (
//               <div className="p-4 rounded-2xl bg-green-50 dark:bg-green-900/10 border border-green-200 dark:border-green-900">
//                 <h3 className="font-semibold text-green-700 dark:text-green-400 mb-2 text-sm">Included</h3>
//                 <ul className="space-y-1">
//                   {product.service.includes.map((item, index) => (
//                     <li key={index} className="text-sm text-[var(--text-secondary)] flex items-center gap-1.5">
//                       <FaCheckCircle size={11} className="text-green-500 shrink-0" />{item}
//                     </li>
//                   ))}
//                 </ul>
//               </div>
//             )}
//             {product.service?.excludes?.length > 0 && (
//               <div className="p-4 rounded-2xl bg-red-50 dark:bg-red-900/10 border border-red-200 dark:border-red-900">
//                 <h3 className="font-semibold text-red-600 dark:text-red-400 mb-2 text-sm">Not included</h3>
//                 <ul className="space-y-1">
//                   {product.service.excludes.map((item, index) => (
//                     <li key={index} className="text-sm text-[var(--text-secondary)] flex items-center gap-1.5">
//                       <FaExclamationCircle size={11} className="text-red-400 shrink-0" />{item}
//                     </li>
//                   ))}
//                 </ul>
//               </div>
//             )}
//           </div>
//         )}
//       </div>
//     );
//   };

//   const renderReviews = () => {
//     const total = computedRatingSummary.total || reviews.length;
//     const average = computedRatingSummary.average || 0;
//     const activeRatingCount = activeReviewRating
//       ? Number(computedRatingSummary.distribution[activeReviewRating] || 0)
//       : 0;
//     return (
//       <div className="space-y-8">
//         <div className="grid lg:grid-cols-[280px_1fr] gap-6">
//           <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-5">
//             <h3 className="text-xl font-bold text-[var(--text-primary)]">Customer reviews</h3>
//             <div className="mt-2 flex items-center gap-2">
//               <StarRating value={average} size={18} />
//               <span className="font-semibold text-[var(--text-primary)]">{average.toFixed(1)} out of 5</span>
//             </div>
//             <p className="mt-2 text-sm text-[var(--text-muted)]">{total.toLocaleString('en-IN')} customer ratings</p>
//             <div className="mt-4 space-y-2">
//               {[5, 4, 3, 2, 1].map((star) => {
//                 const count = Number(computedRatingSummary.distribution[star] || 0);
//                 const percent = total > 0 ? Math.round((count / total) * 100) : 0;
//                 const isSelected = activeReviewRating === star;
//                 return (
//                   <button
//                     key={star}
//                     type="button"
//                     aria-pressed={isSelected}
//                     onClick={() => setActiveReviewRating(isSelected ? null : star)}
//                     className={`grid w-full grid-cols-[42px_1fr_42px] items-center gap-2 rounded-lg px-1 py-1 text-left text-sm transition-colors ${
//                       isSelected
//                         ? 'bg-amber-50 text-amber-700 dark:bg-amber-900/20 dark:text-amber-200'
//                         : 'text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)]'
//                     }`}
//                     title={`Show ${star} star reviews first`}
//                   >
//                     <span className={isSelected ? 'font-semibold' : 'text-blue-600 dark:text-blue-300'}>{star} star</span>
//                     <div className="h-5 overflow-hidden rounded border border-[var(--border-color)] bg-[var(--bg-secondary)]">
//                       <div className="h-full bg-amber-500" style={{ width: `${percent}%` }} />
//                     </div>
//                     <span className={isSelected ? 'text-right font-semibold' : 'text-right text-blue-600 dark:text-blue-300'}>{percent}%</span>
//                   </button>
//                 );
//               })}
//             </div>
//             {activeReviewRating && (
//               <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-900/20 dark:text-amber-100">
//                 <span>
//                   {activeRatingCount > 0
//                     ? `Showing ${activeReviewRating}-star reviews first`
//                     : `No ${activeReviewRating}-star reviews yet`}
//                 </span>
//                 <button
//                   type="button"
//                   onClick={() => setActiveReviewRating(null)}
//                   className="font-semibold text-amber-700 hover:text-amber-900 dark:text-amber-200 dark:hover:text-white"
//                 >
//                   Clear
//                 </button>
//               </div>
//             )}
//           </div>

//           <div className="space-y-4">
//             <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-5">
//               <h3 className="text-lg font-bold text-[var(--text-primary)]">Customers say</h3>
//               <p className="mt-2 text-sm leading-6 text-[var(--text-secondary)]">
//                 Review highlights and buyer themes will become more accurate as more customers review this product.
//               </p>
//               {productThemes.length > 0 && (
//                 <div className="mt-4 flex flex-wrap gap-2">
//                   {productThemes.map((theme) => (
//                     <span key={theme} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-color)] bg-[var(--bg-secondary)] px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)]">
//                       <FaTag size={10} className="text-green-600 dark:text-green-400" />
//                       {theme}
//                     </span>
//                   ))}
//                 </div>
//               )}
//             </div>

//             {reviewImages.length > 0 && (
//               <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-5">
//                 <div className="flex items-center justify-between gap-3">
//                   <h3 className="text-lg font-bold text-[var(--text-primary)]">Reviews with images</h3>
//                   <span className="text-xs font-semibold text-violet-600 dark:text-violet-300">See all photos</span>
//                 </div>
//                 <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
//                   {reviewImages.map((image, index) => (
//                     <img
//                       key={`${image}-${index}`}
//                       src={image}
//                       alt=""
//                       className="h-24 w-24 shrink-0 rounded-xl border border-[var(--border-color)] object-cover"
//                       referrerPolicy="no-referrer"
//                     />
//                   ))}
//                 </div>
//               </div>
//             )}
//           </div>
//         </div>

//         <ReviewList title="Top reviews" reviews={topReviews} emptyText="No reviews yet. Buyers can review this product after purchase." />
//         {internationalReviews.length > 0 && (
//           <ReviewList title="Top reviews from other countries" reviews={internationalReviews} />
//         )}
//       </div>
//     );
//   };

//   const renderInfoContent = () => {
//     if (activeInfoTab === 'description') return renderDescription();
//     if (activeInfoTab === 'specifications') return renderSpecifications();
//     if (activeInfoTab === 'warranty') {
//       return product.warranty
//         ? <p className="text-sm leading-6 text-[var(--text-secondary)]">{product.warranty}</p>
//         : <p className="text-sm text-[var(--text-muted)]">Warranty information has not been added yet.</p>;
//     }
//     if (activeInfoTab === 'origin') {
//       return (
//         <div className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-4 text-sm text-[var(--text-secondary)]">
//           <span className="font-semibold text-[var(--text-primary)]">Country of origin:</span> {product.countryOfOrigin || 'Not specified'}
//         </div>
//       );
//     }
//     if (activeInfoTab === 'reviews') return renderReviews();
//     if (activeInfoTab === 'qa') {
//       const faqs = product.decoration?.faqs || [];
//       return faqs.length > 0 ? (
//         <div className="space-y-2">
//           {faqs.map((faq, index) => (
//             <div key={index} className="overflow-hidden rounded-xl border border-[var(--border-color)]">
//               <button
//                 className="w-full flex justify-between items-center px-4 py-3 text-left text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] transition-colors"
//                 onClick={() => setActiveFaq(activeFaq === index ? null : index)}
//               >
//                 {faq.question}
//                 {activeFaq === index ? <FaChevronUp size={12} /> : <FaChevronDown size={12} />}
//               </button>
//               {activeFaq === index && (
//                 <div className="px-4 pb-3 text-sm text-[var(--text-secondary)]">{faq.answer}</div>
//               )}
//             </div>
//           ))}
//         </div>
//       ) : (
//         <p className="text-sm text-[var(--text-muted)]">Buyer questions and seller answers will appear here.</p>
//       );
//     }
//     return (
//       <div className="space-y-3 text-sm leading-6 text-[var(--text-secondary)]">
//         <p>Return requests can be managed from the order details page when the order and product are eligible.</p>
//         <p>The seller and platform support team can review return details, item condition, and delivery status before approval.</p>
//       </div>
//     );
//   };

//   return (
//     <div className="min-h-screen bg-[var(--bg-primary)]">
//       <div className="max-w-6xl mx-auto px-3 sm:px-4 py-4 sm:py-6">
//         <nav className="text-xs text-[var(--text-muted)] mb-5 flex items-center gap-1.5">
//           <Link to="/marketplace" className="hover:text-violet-500">Marketplace</Link>
//           <span>/</span>
//           {product.category?.[0] && <><span>{product.category[0]}</span><span>/</span></>}
//           <span className="text-[var(--text-secondary)] truncate max-w-[200px]">{product.title}</span>
//         </nav>

//         <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 lg:gap-8 mb-8 sm:mb-10">
//           <div className="space-y-3">
//             <div className="relative lg:overflow-visible">
//               <button
//                 ref={mainImageRef}
//                 type="button"
//                 onMouseMove={activeImage ? updateImageZoom : undefined}
//                 onMouseEnter={activeImage ? updateImageZoom : undefined}
//                 onMouseLeave={() => setImageZoom(z => ({ ...z, active: false }))}
//                 onClick={() => activeImage && openImageViewer(activeImg)}
//                 className="group relative block aspect-[4/3] w-full overflow-hidden rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-left sm:aspect-square"
//                 aria-label="Open product image fullscreen"
//               >
//                 {activeImage ? (
//                   <>
//                     <img src={activeImage} alt={product.title} className="h-full w-full object-cover" referrerPolicy="no-referrer" />
//                     <span className="absolute right-3 top-3 grid h-10 w-10 place-items-center rounded-full border border-white/30 bg-black/45 text-white opacity-90 shadow-lg transition-transform group-hover:scale-105">
//                       <FaExpand size={14} />
//                     </span>
//                     <span className="absolute inset-x-0 bottom-0 hidden bg-gradient-to-t from-black/60 to-transparent px-4 py-3 text-center text-xs font-semibold text-white sm:block">
//                       Click to see full view
//                     </span>
//                     {imageZoom.active && (
//                       <span
//                         className="pointer-events-none absolute hidden h-[132px] w-[132px] rounded-xl border border-white/70 bg-violet-500/15 shadow-[0_0_0_9999px_rgba(0,0,0,0.05)] lg:block"
//                         style={{ left: imageZoom.lensX, top: imageZoom.lensY }}
//                       />
//                     )}
//                   </>
//                 ) : (
//                   <div className="grid h-full w-full place-items-center text-[var(--text-muted)]">
//                     <FaShoppingBag size={56} />
//                   </div>
//                 )}
//               </button>

//               {activeImage && imageZoom.active && (
//                 <div className="pointer-events-none absolute left-[calc(100%+1rem)] top-0 z-40 hidden h-full w-[min(48vw,640px)] overflow-hidden rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] shadow-2xl lg:block">
//                   <div
//                     className="h-full w-full bg-no-repeat"
//                     style={{
//                       backgroundImage: `url("${activeImage}")`,
//                       backgroundSize: '230%',
//                       backgroundPosition: `${imageZoom.x}% ${imageZoom.y}%`,
//                     }}
//                   />
//                 </div>
//               )}
//             </div>
//             {productImages.length > 1 && (
//               <div className="flex gap-2 overflow-x-auto pb-1">
//                 {productImages.map((img, index) => (
//                   <button
//                     key={img}
//                     type="button"
//                     onClick={() => {
//                       setActiveImg(index);
//                       setImageZoom(z => ({ ...z, active: false }));
//                     }}
//                     className={`shrink-0 w-16 h-16 rounded-xl overflow-hidden border-2 transition-colors ${activeImg === index ? 'border-violet-500' : 'border-[var(--border-color)]'}`}
//                     aria-label={`View product image ${index + 1}`}
//                   >
//                     <img src={img} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
//                   </button>
//                 ))}
//               </div>
//             )}
//           </div>

//           <div className="flex flex-col gap-4">
//             <div className="flex flex-wrap gap-2">
//               {product.decoration?.badges?.map((badge) => (
//                 <span key={badge} className="px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">{badge}</span>
//               ))}
//               {product.type === 'digital' && <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-semibold bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300"><FaDownload size={10} />Digital Download</span>}
//               {product.type === 'service' && <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-semibold bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300"><FaStore size={10} />Service</span>}
//             </div>

//             {product.decoration?.promoBanner && (
//               <div className="px-4 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300 text-sm font-medium">
//                 {product.decoration.promoBanner}
//               </div>
//             )}

//             <h1 className="text-xl sm:text-2xl font-bold text-[var(--text-primary)] leading-snug">{product.title}</h1>

//             {product.reviewCount > 0 && (
//               <button
//                 type="button"
//                 onClick={() => setActiveInfoTab('reviews')}
//                 className="w-fit"
//               >
//                 <StarRating value={product.averageRating} count={product.reviewCount} size={14} />
//               </button>
//             )}

//             <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
//               {product.isFree ? (
//                 <span className="text-2xl sm:text-3xl font-bold text-green-600 dark:text-green-400">Free</span>
//               ) : (
//                 <>
//                   <span className="text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">{formatPrice(product.price)}</span>
//                   {product.compareAtPrice > product.price && (
//                     <>
//                       <span className="text-lg text-[var(--text-muted)] line-through">{formatPrice(product.compareAtPrice)}</span>
//                       <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-red-100 text-red-600 dark:bg-red-900/40 dark:text-red-400">{discount}% off</span>
//                     </>
//                   )}
//                 </>
//               )}
//             </div>

//             {product.type === 'digital' && (
//               <div className="grid grid-cols-3 gap-2 text-center">
//                 {[
//                   { label: 'Format', value: product.digital?.fileFormat?.toUpperCase() || '-' },
//                   { label: 'Downloads', value: `Up to ${product.digital?.maxDownloads || 5}` },
//                   { label: 'Delivery', value: 'Instant' },
//                 ].map((item) => (
//                   <div key={item.label} className="py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-color)]">
//                     <p className="text-[10px] text-[var(--text-muted)]">{item.label}</p>
//                     <p className="text-xs font-semibold text-[var(--text-primary)] mt-0.5">{item.value}</p>
//                   </div>
//                 ))}
//               </div>
//             )}

//             {product.type === 'service' && (
//               <div className="grid grid-cols-3 gap-2 text-center">
//                 {[
//                   { label: 'Delivery', value: `${product.service?.deliveryDays || 3} days` },
//                   { label: 'Revisions', value: product.service?.revisions || 1 },
//                   { label: 'Response', value: 'Within 24h' },
//                 ].map((item) => (
//                   <div key={item.label} className="py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-color)]">
//                     <p className="text-[10px] text-[var(--text-muted)]">{item.label}</p>
//                     <p className="text-xs font-semibold text-[var(--text-primary)] mt-0.5">{item.value}</p>
//                   </div>
//                 ))}
//               </div>
//             )}

//             {product.type === 'physical' && (
//               <div className="rounded-2xl border border-[var(--border-color)] bg-gradient-to-br from-[var(--bg-card)] to-[var(--bg-secondary)] p-3.5 sm:p-4">
//                 <div className="flex flex-wrap items-center gap-x-5 gap-y-3 text-sm text-[var(--text-secondary)]">
//                   <p className="inline-flex items-center gap-2">
//                     <span className="grid h-7 w-7 place-items-center rounded-full bg-amber-500/10 text-amber-500">
//                       <FaBox size={13} />
//                     </span>
//                     <span>Estimated delivery: <strong className="text-[var(--text-primary)]">{shownDeliveryEstimate.estimatedDeliveryDays} days</strong></span>
//                   </p>
//                   <p className="inline-flex items-center gap-2">
//                     <span className="grid h-7 w-7 place-items-center rounded-full bg-green-500/10 text-green-600 dark:text-green-400">
//                       <FaTruck size={13} />
//                     </span>
//                     <span>Shipping: <strong className="text-[var(--text-primary)]">{shippingText}</strong></span>
//                   </p>
//                   {deliveryEstimate?.pincode && (
//                     <p className="inline-flex items-center gap-2 text-[var(--text-muted)]">
//                       <span className="grid h-7 w-7 place-items-center rounded-full bg-violet-500/10 text-violet-500">
//                         <FaMapMarkerAlt size={12} />
//                       </span>
//                       <span>Deliver to pincode {deliveryEstimate.pincode}</span>
//                     </p>
//                   )}
//                   {product.physical?.stock < 10 && product.physical?.stock > 0 && (
//                     <p className="inline-flex items-center gap-2 text-amber-600 dark:text-amber-400">
//                       <FaExclamationCircle className="shrink-0" />
//                       <span>Only {product.physical.stock} left in stock.</span>
//                     </p>
//                   )}
//                 </div>

//                 <div className="mt-3 border-t border-[var(--border-color)]/70 pt-3">
//                   {!deliveryOpen ? (
//                     <button
//                       type="button"
//                       onClick={() => setDeliveryOpen(true)}
//                       className="inline-flex items-center gap-2 rounded-full px-0 py-1 text-sm font-semibold text-violet-600 transition-colors hover:text-violet-700 dark:text-violet-300 dark:hover:text-violet-200"
//                     >
//                       <FaMapMarkerAlt size={12} />
//                       <span>Check delivery time and fees</span>
//                     </button>
//                   ) : (
//                     <form onSubmit={checkDeliveryEstimate} className="space-y-2">
//                       <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
//                         <label className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)] sm:w-36">
//                           <FaMapMarkerAlt className="text-violet-500" />
//                           Deliver to
//                         </label>
//                         <div className="relative flex-1">
//                           <input
//                             value={deliveryPincode}
//                             onChange={(event) => {
//                               setDeliveryPincode(event.target.value.replace(/\D/g, '').slice(0, 6));
//                               setDeliveryError('');
//                             }}
//                             placeholder="Enter pin code"
//                             inputMode="numeric"
//                             className="w-full rounded-full border border-[var(--border-color)] bg-[var(--bg-primary)] px-4 py-2.5 pr-11 text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-violet-500"
//                           />
//                           {isValidPincode && (
//                             <button
//                               type="submit"
//                               disabled={deliveryLoading}
//                               className="absolute right-1.5 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full bg-violet-600 text-white hover:bg-violet-700 disabled:opacity-60"
//                               aria-label="Check delivery"
//                             >
//                               {deliveryLoading ? <FaSpinner className="animate-spin" size={12} /> : <FaArrowRight size={12} />}
//                             </button>
//                           )}
//                         </div>
//                       </div>
//                       {deliveryPincode && !isValidPincode && (
//                         <p className="text-xs text-red-500 sm:pl-36">Enter a valid 6 digit Indian pincode.</p>
//                       )}
//                       {deliveryError && <p className="text-xs text-red-500 sm:pl-36">{deliveryError}</p>}
//                     </form>
//                   )}
//                 </div>
//               </div>
//             )}

//             {product.type === 'external' ? (
//               <button
//                 onClick={handleExternalClick}
//                 className="flex items-center justify-center gap-2 w-full py-3.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-semibold text-sm transition-colors"
//               >
//                 <FaExternalLinkAlt size={13} />
//                 Buy on {product.external?.platform || 'External Store'}
//               </button>
//             ) : (
//               <div className="flex flex-col gap-2 sm:flex-row">
//                 <button
//                   onClick={addToCart}
//                   disabled={cartAdding}
//                   className="flex-1 flex items-center justify-center gap-2 py-3.5 rounded-xl border-2 border-violet-500 text-violet-600 dark:text-violet-400 font-semibold text-sm hover:bg-violet-50 dark:hover:bg-violet-900/20 transition-colors disabled:opacity-60"
//                 >
//                   <FaShoppingCart size={14} />
//                   {cartAdding ? 'Adding...' : 'Add to Cart'}
//                 </button>
//                 <button
//                   onClick={async () => { await addToCart(); navigate('/checkout'); }}
//                   className="flex-1 flex items-center justify-center gap-2 py-3.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white font-semibold text-sm transition-colors"
//                 >
//                   <FaBolt size={12} />
//                   Buy Now
//                 </button>
//               </div>
//             )}

//             <div className="flex gap-2">
//               <button onClick={toggleWishlist} className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[var(--border-color)] text-xs text-[var(--text-muted)] hover:text-red-500 hover:border-red-300 transition-colors">
//                 {wishlisted ? <FaHeart size={12} className="text-red-500" /> : <FaRegHeart size={12} />}
//                 {wishlisted ? 'Saved' : 'Save'}
//               </button>
//               <button
//                 onClick={copyLink}
//                 className="flex items-center gap-1.5 px-2.5 py-2 rounded-xl border border-[var(--border-color)] text-xs text-[var(--text-muted)] hover:text-violet-500 hover:border-violet-300 transition-colors"
//                 title="Copy link"
//               >
//                 <FaShareAlt size={11} />
//                 {copied ? 'Copied' : 'Copy'}
//               </button>
//               <a
//                 href={`https://api.whatsapp.com/send?text=${encodeURIComponent(`${product.title} - ${formatPrice(product.price)} | ${window.location.href}`)}`}
//                 target="_blank"
//                 rel="noopener noreferrer"
//                 className="flex items-center gap-1 px-2.5 py-2 rounded-xl border border-[var(--border-color)] text-xs text-green-600 dark:text-green-400 hover:border-green-400 hover:bg-green-50 dark:hover:bg-green-900/20 transition-colors"
//                 title="Share on WhatsApp"
//               >
//                 <FaWhatsapp size={12} />
//                 WA
//               </a>
//               <a
//                 href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(`${product.title} - Check it out on Lekhon`)}&url=${encodeURIComponent(window.location.href)}`}
//                 target="_blank"
//                 rel="noopener noreferrer"
//                 className="flex items-center gap-1 px-2.5 py-2 rounded-xl border border-[var(--border-color)] text-xs text-sky-500 hover:border-sky-400 hover:bg-sky-50 dark:hover:bg-sky-900/20 transition-colors"
//                 title="Share on Twitter/X"
//               >
//                 <FaXTwitter size={11} />
//                 X
//               </a>
//             </div>

//             {seller && (
//               <Link to={`/store/${seller.username}`} className="flex items-center gap-3 p-3 rounded-xl border border-[var(--border-color)] hover:border-violet-400 transition-colors mt-1">
//                 {safeSellerProfileImage ? (
//                   <img src={safeSellerProfileImage} alt="" className="w-10 h-10 rounded-full object-cover bg-[var(--bg-secondary)]" referrerPolicy="no-referrer" />
//                 ) : (
//                   <span className="grid w-10 h-10 place-items-center rounded-full bg-[var(--bg-secondary)] text-[var(--text-muted)]">
//                     <FaUserCircle size={24} />
//                   </span>
//                 )}
//                 <div className="flex-1 min-w-0">
//                   <div className="flex items-center gap-1.5">
//                     <span className="text-sm font-semibold text-[var(--text-primary)] truncate">{seller.name || seller.username}</span>
//                     {seller.isVerified && <MdVerified size={14} className="text-blue-500 shrink-0" />}
//                     <SellerBadge size="xs" withLabel />
//                   </div>
//                   <p className="flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
//                     <span>View Store</span>
//                     {sellerAverageRating > 0 && (
//                       <StarRating
//                         value={sellerAverageRating}
//                         size={12}
//                         className="shrink-0"
//                       />
//                     )}
//                   </p>
//                 </div>
//               </Link>
//             )}
//           </div>
//         </div>

//         <section className="mb-8 overflow-hidden rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)]">
//           <div
//             ref={infoTabRailRef}
//             onWheel={handleInfoTabWheel}
//             onMouseDown={handleInfoTabMouseDown}
//             onMouseMove={handleInfoTabMouseMove}
//             onMouseUp={stopInfoTabDrag}
//             onMouseLeave={stopInfoTabDrag}
//             className="flex cursor-grab select-none gap-1 overflow-x-auto overscroll-x-contain border-b border-[var(--border-color)] bg-[var(--bg-secondary)] p-2 active:cursor-grabbing"
//           >
//             {tabs.map((tab) => {
//               const Icon = tab.icon;
//               const isActive = activeInfoTab === tab.id;
//               return (
//                 <button
//                   key={tab.id}
//                   type="button"
//                   onClick={(event) => handleInfoTabClick(event, tab.id)}
//                   className={`shrink-0 inline-flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition-colors ${
//                     isActive
//                       ? 'bg-violet-600 text-white shadow-sm'
//                       : 'text-[var(--text-secondary)] hover:bg-[var(--bg-card)] hover:text-[var(--text-primary)]'
//                   }`}
//                 >
//                   <Icon size={12} />
//                   {tab.label}
//                 </button>
//               );
//             })}
//           </div>
//           <div className="p-5 sm:p-6">
//             {renderInfoContent()}
//           </div>
//         </section>

//         {related.length > 0 && (
//           <div>
//             <h2 className="text-lg font-bold text-[var(--text-primary)] mb-4">You may also like</h2>
//             <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
//               {related.map((item) => {
//                 const safeThumbnail = getSafeImageUrl(item.thumbnail);
//                 return (
//                   <Link key={item._id} to={`/marketplace/${item.slug}`} className="group text-center">
//                     <div className="aspect-square rounded-xl overflow-hidden bg-[var(--bg-secondary)] mb-1.5 border border-[var(--border-color)] group-hover:border-violet-400 transition-colors">
//                       {safeThumbnail ? (
//                         <img src={safeThumbnail} alt={item.title} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
//                       ) : (
//                         <div className="w-full h-full grid place-items-center text-[var(--text-muted)]">
//                           <FaShoppingBag size={24} />
//                         </div>
//                       )}
//                     </div>
//                     <p className="text-xs font-medium text-[var(--text-primary)] line-clamp-1">{item.title}</p>
//                     <p className="text-xs text-[var(--text-muted)]">{formatPrice(item.price)}</p>
//                   </Link>
//                 );
//               })}
//             </div>
//           </div>
//         )}

//         <ProductRail
//           title="Recent Views"
//           subtitle="Products you opened recently, kept close for quick comparison."
//           products={recentViewedProducts}
//           loading={recentLoading}
//           emptyText="Open a few products and your recent views will appear here."
//           actionLabel="Browse"
//         />

//         <ProductRail
//           title="Others"
//           subtitle="A broader mix from the marketplace across available product types."
//           products={otherProducts}
//           loading={othersLoading}
//           emptyText="No extra marketplace products are available yet."
//           actionLabel="View all"
//         />
//       </div>

//       {imageViewerOpen && activeImage && (
//         <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/75 p-3 sm:p-5 lg:p-6">
//           <div className="relative flex h-full w-full flex-col overflow-hidden rounded-2xl border border-white/15 bg-white text-slate-950 shadow-2xl dark:bg-[#0f1711] dark:text-white lg:h-[68vh] lg:w-[88vw] lg:max-w-[1600px] lg:flex-row">
//             <button
//               type="button"
//               onClick={() => setImageViewerOpen(false)}
//               className="absolute right-4 top-4 z-20 grid h-10 w-10 place-items-center rounded-full border border-black/10 bg-white/90 text-slate-900 shadow-lg transition-colors hover:bg-white dark:border-white/15 dark:bg-black/70 dark:text-white dark:hover:bg-black"
//               aria-label="Close image viewer"
//             >
//               <FaTimes size={16} />
//             </button>

//             <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-white p-3 sm:p-6 dark:bg-[#0b110d]">
//               <button
//                 type="button"
//                 onClick={toggleImageViewerZoom}
//                 onMouseMove={updateViewerZoomFocus}
//                 onMouseEnter={updateViewerZoomFocus}
//                 className={`flex h-full min-h-[320px] w-full items-center justify-center overflow-auto ${imageViewerZoomed ? 'cursor-zoom-out' : 'cursor-zoom-in'}`}
//                 aria-label="Toggle image zoom"
//               >
//                 <img
//                   src={activeImage}
//                   alt={product.title}
//                   className={`max-h-full max-w-full object-contain transition-transform ${imageViewerZoomed ? 'scale-[1.85] duration-75 ease-out lg:scale-[3]' : 'scale-100 duration-200'}`}
//                   referrerPolicy="no-referrer"
//                   style={{ transformOrigin: `${imageViewerZoomFocus.x}% ${imageViewerZoomFocus.y}%` }}
//                 />
//               </button>
//             </div>

//             <aside className="shrink-0 border-t border-black/10 bg-white p-4 dark:border-white/10 dark:bg-[#101a12] lg:w-80 lg:border-l lg:border-t-0">
//               <div className="flex items-start gap-3 pr-12 lg:pr-0">
//                 <div className="min-w-0 flex-1">
//                   <p className="text-base font-bold leading-snug text-slate-950 dark:text-white">{product.title}</p>
//                   <p className="mt-2 text-sm text-slate-500 dark:text-white/60">
//                     Number of Images: {productImages.length}
//                   </p>
//                 </div>
//                 <button
//                   type="button"
//                   onClick={toggleImageViewerZoomFromControl}
//                   className="hidden h-10 w-10 shrink-0 place-items-center rounded-full border border-slate-200 text-slate-700 transition-colors hover:border-violet-300 hover:text-violet-600 dark:border-white/10 dark:text-white/75 dark:hover:border-violet-400 dark:hover:text-violet-300 lg:grid"
//                   aria-label="Toggle image zoom"
//                 >
//                   {imageViewerZoomed ? <FaSearchMinus size={13} /> : <FaSearchPlus size={13} />}
//                 </button>
//               </div>

//               <div className="mt-4 flex gap-2 overflow-x-auto pb-1 lg:grid lg:max-h-[calc(100vh-16rem)] lg:grid-cols-3 lg:overflow-y-auto lg:overflow-x-hidden lg:pb-0">
//                 {productImages.map((img, index) => (
//                   <button
//                     key={`${img}-${index}`}
//                     type="button"
//                     onClick={() => selectViewerImage(index)}
//                     className={`h-16 w-16 shrink-0 overflow-hidden rounded-lg border-2 bg-slate-100 transition-colors dark:bg-white/5 lg:h-20 lg:w-full ${
//                       activeImg === index ? 'border-violet-500' : 'border-slate-200 dark:border-white/15'
//                     }`}
//                     aria-label={`Open product image ${index + 1}`}
//                   >
//                     <img src={img} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" />
//                   </button>
//                 ))}
//               </div>
//             </aside>
//           </div>
//         </div>
//       )}

//       <CartDrawer open={cartOpen} onClose={() => setCartOpen(false)} />
//     </div>
//   );
// };

// const ReviewList = ({ title, reviews, emptyText }) => (
//   <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-5">
//     <h3 className="text-lg font-bold text-[var(--text-primary)]">{title}</h3>
//     {reviews.length === 0 ? (
//       <p className="mt-3 text-sm text-[var(--text-muted)]">{emptyText || 'No reviews available.'}</p>
//     ) : (
//       <div className="mt-4 space-y-5">
//         {reviews.map((review) => {
//           const safeBuyerProfileImage = getSafeImageUrl(review.buyerId?.profileImage);
//           const safeReviewImages = (review.images || []).map(getSafeImageUrl).filter(Boolean);
//           return (
//           <article key={review._id} className="border-b border-[var(--border-color)] pb-5 last:border-b-0 last:pb-0">
//             <div className="flex items-center gap-2">
//               {safeBuyerProfileImage ? (
//                 <img src={safeBuyerProfileImage} alt="" className="w-9 h-9 rounded-full object-cover bg-[var(--bg-secondary)]" referrerPolicy="no-referrer" />
//               ) : (
//                 <span className="grid w-9 h-9 place-items-center rounded-full bg-[var(--bg-secondary)] text-[var(--text-muted)]">
//                   <FaUserCircle size={20} />
//                 </span>
//               )}
//               <div>
//                 <p className="text-sm font-medium text-[var(--text-primary)]">{review.buyerId?.name || review.buyerId?.username || 'Customer'}</p>
//                 {reviewLocation(review) && (
//                   <p className="text-[11px] text-[var(--text-muted)]">Reviewed in {reviewLocation(review)}</p>
//                 )}
//               </div>
//             </div>
//             <div className="mt-2 flex flex-wrap items-center gap-2">
//               <StarRating value={review.rating} size={13} />
//               {review.title && <span className="text-sm font-semibold text-[var(--text-primary)]">{review.title}</span>}
//             </div>
//             <div className="mt-1 flex flex-wrap gap-2 text-[11px] text-[var(--text-muted)]">
//               <span>Reviewed on {new Date(review.createdAt).toLocaleDateString()}</span>
//               {review.isVerifiedPurchase && (
//                 <span className="inline-flex items-center gap-1 font-semibold text-amber-600 dark:text-amber-300">
//                   <FaCheckCircle size={10} /> Verified purchase
//                 </span>
//               )}
//             </div>
//             {review.body && <p className="mt-3 text-sm leading-6 text-[var(--text-secondary)]">{review.body}</p>}
//             {safeReviewImages.length > 0 && (
//               <div className="mt-3 flex gap-2 overflow-x-auto">
//                 {safeReviewImages.map((image, index) => (
//                   <img key={`${image}-${index}`} src={image} alt="" className="h-20 w-20 shrink-0 rounded-lg border border-[var(--border-color)] object-cover" referrerPolicy="no-referrer" />
//                 ))}
//               </div>
//             )}
//             {review.sellerReply && (
//               <div className="mt-3 rounded-xl border-l-2 border-violet-400 bg-[var(--bg-secondary)] px-3 py-2">
//                 <p className="text-xs font-semibold text-violet-600 dark:text-violet-300">Seller replied:</p>
//                 <p className="mt-1 text-xs text-[var(--text-secondary)]">{review.sellerReply}</p>
//               </div>
//             )}
//             <div className="mt-3 flex items-center gap-3">
//               <button type="button" className="rounded-full border border-[var(--border-color)] px-4 py-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)]">
//                 Helpful
//               </button>
//               <button type="button" className="inline-flex items-center gap-1 text-xs text-[var(--text-muted)] hover:text-red-500">
//                 <FaFlag size={10} /> Report
//               </button>
//             </div>
//           </article>
//           );
//         })}
//       </div>
//     )}
//   </div>
// );

// export default ProductDetail;


////////////

import ProductReport from '../components/ProductReport';
import useProductWishlist from '../hooks/useProductWishlist';
import { marketplaceProductPath, selectableVariants, selectVariant } from '../utils/marketplaceProductPath';
import React, { useState, useEffect, useLayoutEffect, useContext, useMemo, useRef } from 'react';
import { useParams, useNavigate, useLocation, Link } from 'react-router-dom';
import { AuthContext } from '../context/AuthContext';
import api from '../services/api';
import { loadVisibleHistory } from '../utils/marketplaceAvailability';
import StarRating from '../components/StarRating';
import SellerBadge from '../components/SellerBadge';
import CartDrawer from '../components/CartDrawer';
import ProductCard from '../components/ProductCard';
import FrequentlyBoughtTogether from '../components/FrequentlyBoughtTogether';
import { SponsoredProducts, useSponsored } from '../components/SponsoredProducts';
import BackInStockAlert from '../components/BackInStockAlert';
import PdpSellerCard from '../components/PdpSellerCard';
import { CouponInput } from '../components/CouponInput';
import { addGuestCartItem } from '../utils/guestCart';
import { storeRedirectAfterLogin } from '../utils/authRedirects';
import { readSessionJson, readSessionValue, writeSessionJson, writeSessionValue } from '../utils/sessionBackedStorage';
import {
  getSafeHttpUrl,
  getSafeImageUrl,
  getSafeVideoRenderInfo,
  SAFE_EMBED_IFRAME_ALLOW,
  SAFE_EMBED_IFRAME_SANDBOX,
  SAFE_EMBED_REFERRER_POLICY,
} from '../utils/safeMediaUrls';
import { getAPlusModules, getListingMetadata } from './AddProduct/productFormUtils';
import { LOCAL_HANDMADE_CATEGORY, MIN_PHYSICAL_RETURN_WINDOW_DAYS } from './AddProduct/constants';
import './ProductDetail.css';
import { MdVerified } from 'react-icons/md';
import {
  FaArrowRight,
  FaBolt,
  FaBoxOpen,
  FaCheckCircle,
  FaChevronDown,
  FaChevronLeft,
  FaChevronRight,
  FaChevronUp,
  FaClipboardList,
  FaDownload,
  FaExclamationCircle,
  FaExpand,
  FaExternalLinkAlt,
  FaFlag,
  FaHeart,
  FaInfoCircle,
  FaLayerGroup,
  FaLock,
  FaMapMarkerAlt,
  FaMinus,
  FaPlay,
  FaPlus,
  FaQuestionCircle,
  FaRegHeart,
  FaRegImages,
  FaShareAlt,
  FaShieldAlt,
  FaShoppingBag,
  FaShoppingCart,
  FaSpinner,
  FaStore,
  FaTimes,
  FaUserCircle,
  FaWhatsapp,
  FaSearchMinus,
  FaSearchPlus,
} from 'react-icons/fa';
import { FaXTwitter } from 'react-icons/fa6';

// ---------------------------------------------------------------------------
// This page mirrors the information architecture of a real product detail
// page (breadcrumb -> gallery/title/buy box -> compare -> about/description ->
// A+ content -> product information -> warranty -> Q&A -> reviews -> related
// carousels) while keeping Lekhon's own minimal visual language (CSS custom
// properties + violet accent) rather than copying anyone's brand skin.
//
// Two optional, additive fields are read if present, and simply don't render
// anything when they're not (no backend change required to ship this file):
//   product.decoration.highlights    -> string[]   "About this item" bullets
//   product.decoration.aPlusContent  -> Module[]    rich brand content blocks
//
// aPlusContent module shapes (rendered by renderAPlusModule below):
//   { type: 'hero', image, headline, subtext }
//   { type: 'imageText', image, heading, body, imagePosition: 'left'|'right' }
//   { type: 'imageGrid', images: [{ src, caption }] }
//   { type: 'comparisonChart', headers: string[], rows: [{ label, values: string[] }] }
//   { type: 'textBlock', heading, body }
// This is a natural landing spot for whatever the A+ Content Studio editor
// eventually exports for a product.
// ---------------------------------------------------------------------------

const PINCODE_REGEX = /^[1-9][0-9]{5}$/;
const DELIVERY_PINCODE_KEY = 'lekhon-delivery-pincode';
const PERSONALIZATION_KEY = 'lekhon-marketplace-personalization:v1';
const PRODUCT_RAIL_LIMIT = 12;
const PRODUCT_TYPE_ORDER = ['physical', 'digital', 'service', 'external'];
const VIEWER_ZOOM_CENTER = { x: 50, y: 50 };

const emptyPersonalization = {
  version: 1,
  recentSearches: [],
  recentProducts: [],
  recommendedProducts: [],
  categoryCounts: {},
  typeCounts: {},
};

const formatPrice = (value = 0) => `Rs. ${Number(value || 0).toLocaleString('en-IN')}`;
const fileSizeUnits = ['B', 'KB', 'MB', 'GB'];
const formatFileSize = (bytes) => {
  if (!Number.isSafeInteger(bytes) || bytes <= 0) return '';
  const unit = Math.min(Math.floor(Math.log2(bytes) / 10), fileSizeUnits.length - 1);
  return `${(bytes / 1024 ** unit).toLocaleString(undefined, { maximumFractionDigits: 1 })} ${fileSizeUnits[unit]}`;
};
const getArray = (value) => (Array.isArray(value) ? value : []);
const toSafeDescriptionText = (value = '') => String(value || '')
  .replace(/<\s*br\s*\/?>/gi, '\n')
  .replace(/<\/p>/gi, '\n\n')
  .replace(/<[^>]*>/g, '')
  .replace(/&nbsp;/gi, ' ')
  .trim();

const scrollProductPageToTop = () => {
  if (typeof window === 'undefined') return;

  window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  const scroller = document.scrollingElement || document.documentElement;
  if (scroller) scroller.scrollTop = 0;
  document.body.scrollTop = 0;
};

const ProductDetailLoading = () => (
  <div className="min-h-screen bg-[var(--bg-primary)] px-4 py-6">
    <div className="marketplace-detail-skeleton mx-auto max-w-6xl" role="status" aria-live="polite" aria-label="Loading product details">
      <div className="marketplace-detail-skeleton__gallery">
        <span className="marketplace-skeleton-line marketplace-detail-skeleton__image" />
        <div className="marketplace-detail-skeleton__thumbs">
          {[0, 1, 2, 3].map((item) => (
            <span key={item} className="marketplace-skeleton-line" />
          ))}
        </div>
      </div>
      <div className="marketplace-detail-skeleton__info">
        <span className="marketplace-skeleton-line marketplace-detail-skeleton__pill" />
        <span className="marketplace-skeleton-line marketplace-detail-skeleton__title" />
        <span className="marketplace-skeleton-line marketplace-detail-skeleton__title marketplace-detail-skeleton__title--short" />
        <div className="marketplace-detail-skeleton__price-row">
          <span className="marketplace-skeleton-line" />
          <span className="marketplace-skeleton-line" />
        </div>
        <div className="marketplace-detail-skeleton__actions">
          <span className="marketplace-skeleton-line" />
          <span className="marketplace-skeleton-line" />
        </div>
        <div className="marketplace-detail-skeleton__seller">
          <span className="marketplace-skeleton-line" />
          <span className="marketplace-skeleton-line" />
        </div>
      </div>
      <div className="marketplace-detail-skeleton__tabs">
        {[0, 1, 2, 3, 4].map((item) => (
          <span key={item} className="marketplace-skeleton-line" />
        ))}
      </div>
    </div>
  </div>
);

// A titled section with a hairline top divider, matching a real product
// page's flat stacked layout instead of boxing every block in its own card.
const Section = ({ id, title, icon: Icon, innerRef, action, children }) => (
  <section id={id} ref={innerRef} className="border-t border-[var(--border-color)] pt-8 first:border-t-0 first:pt-0 scroll-mt-4">
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <h2 className="flex items-center gap-2 text-lg font-bold text-[var(--text-primary)]">
        {Icon && <Icon size={15} className="text-violet-500 shrink-0" />}
        {title}
      </h2>
      {action}
    </div>
    {children}
  </section>
);

const InfoTable = ({ title, rows }) => {
  if (!rows.length) return null;
  return (
    <div>
      {title && <h3 className="mb-2 text-sm font-bold text-[var(--text-primary)]">{title}</h3>}
      <dl className="overflow-hidden rounded-lg border border-[var(--border-color)]">
        {rows.map((row, index) => (
          <div key={`${row.label}-${index}`} className="grid grid-cols-[45%_55%] border-b border-[var(--border-color)] text-sm last:border-b-0">
            <dt className="break-words bg-[var(--bg-secondary)] px-3 py-2 font-medium text-[var(--text-secondary)]">{row.label}</dt>
            <dd className="m-0 break-words px-3 py-2 text-[var(--text-primary)]">{row.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
};

const PACKAGE_CONTENTS_LABELS = new Set([
  'package includes', 'package contents', 'box contents', 'in the box',
  'what s in the box', 'whats in the box', 'included components', 'items included',
]);

const isPackageContentsLabel = (label) => PACKAGE_CONTENTS_LABELS.has(
  String(label || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
);

const QuantityStepper = ({ value, onChange, min, max }) => (
  <div className="inline-flex items-center rounded-full border border-[var(--border-color)]">
    <button
      type="button"
      onClick={() => onChange(Math.max(min, value - 1))}
      disabled={value <= min}
      className="grid h-9 w-9 place-items-center text-[var(--text-secondary)] disabled:opacity-40"
      aria-label="Decrease quantity"
    >
      <FaMinus size={10} />
    </button>
    <span className="w-8 text-center text-sm font-semibold text-[var(--text-primary)]">{value}</span>
    <button
      type="button"
      onClick={() => onChange(Math.min(max, value + 1))}
      disabled={value >= max}
      className="grid h-9 w-9 place-items-center text-[var(--text-secondary)] disabled:opacity-40"
      aria-label="Increase quantity"
    >
      <FaPlus size={10} />
    </button>
  </div>
);

// Renders one module of A+-style brand content. Unknown module types are
// skipped so a partially-populated or evolving content schema never breaks
// the page.
const renderAPlusModule = (module = {}, index, productImages = []) => {
  const key = `aplus-${index}`;
  const content = module.content || {};
  const galleryImage = (indexOrUrl) => {
    if (Number.isInteger(indexOrUrl)) return productImages[indexOrUrl] || '';
    return getSafeImageUrl(indexOrUrl?.url || indexOrUrl);
  };

  if (module.type === 'hero_banner') {
    const image = galleryImage(content.image);
    return (
      <div key={key} className="relative overflow-hidden rounded-lg border border-[var(--border-color)] bg-[var(--bg-secondary)]">
        {image && <img src={image} alt={content.headline || ''} className="aspect-[21/9] w-full object-cover" referrerPolicy="no-referrer" />}
        {(content.headline || content.subtext) && <div className={`${image ? 'absolute inset-0 bg-black/35' : ''} flex flex-col items-center justify-center p-6 text-center`}>
          {content.headline && <h3 className={`text-xl font-bold ${image ? 'text-white' : 'text-[var(--text-primary)]'}`}>{content.headline}</h3>}
          {content.subtext && <p className={`mt-2 text-sm ${image ? 'text-white/90' : 'text-[var(--text-secondary)]'}`}>{content.subtext}</p>}
        </div>}
      </div>
    );
  }

  if (module.type === 'image_text' || module.type === 'brand_story_split') {
    const image = galleryImage(content.image);
    const imageFirst = content.imagePosition !== 'right';
    const imageBlock = image && <img key="image" src={image} alt={content.title || ''} className="h-full min-h-56 w-full object-cover" referrerPolicy="no-referrer" />;
    const textBlock = <div key="text" className="flex min-h-56 flex-col justify-center p-5 sm:p-8">{content.title && <h3 className="text-xl font-bold text-[var(--text-primary)]">{content.title}</h3>}{content.body && <p className="mt-3 whitespace-pre-line text-sm leading-6 text-[var(--text-secondary)]">{content.body}</p>}</div>;
    return <div key={key} className="grid overflow-hidden rounded-lg border border-[var(--border-color)] sm:grid-cols-2">{imageFirst ? [imageBlock, textBlock] : [textBlock, imageBlock]}</div>;
  }

  if (module.type === 'three_column') {
    return <div key={key} className="grid gap-4 sm:grid-cols-3">{(content.columns || []).map((column, columnIndex) => <div key={columnIndex} className="border-t border-[var(--border-color)] pt-3 text-center"><p className="text-lg">{column.icon}</p>{column.title && <h3 className="mt-1 text-sm font-bold text-[var(--text-primary)]">{column.title}</h3>}{column.text && <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">{column.text}</p>}</div>)}</div>;
  }

  if (module.type === 'comparison_table') {
    const headers = String(content.columnHeaders || '').split(',').map((item) => item.trim()).filter(Boolean);
    return <div key={key} className="overflow-x-auto"><table className="w-full min-w-[420px] border border-[var(--border-color)] text-left text-sm"><thead className="bg-[var(--bg-secondary)]"><tr><th className="px-3 py-2" />{headers.map((header) => <th key={header} className="px-3 py-2 font-semibold text-[var(--text-primary)]">{header}</th>)}</tr></thead><tbody>{(content.rows || []).map((row, rowIndex) => <tr key={rowIndex} className="border-t border-[var(--border-color)]"><th className="px-3 py-2 font-medium text-[var(--text-secondary)]">{row.label}</th>{headers.map((_, valueIndex) => <td key={valueIndex} className="px-3 py-2 text-[var(--text-primary)]">{String(row.values || '').split(',')[valueIndex]?.trim() || '-'}</td>)}</tr>)}</tbody></table></div>;
  }

  if (module.type === 'image_carousel') {
    return <div key={key} className="flex gap-3 overflow-x-auto pb-1">{(content.images || []).map((imageIndex) => galleryImage(imageIndex) && <img key={imageIndex} src={galleryImage(imageIndex)} alt="" className="h-44 w-44 shrink-0 rounded-lg object-cover" referrerPolicy="no-referrer" />)}</div>;
  }

  if (module.type === 'text_block') {
    return <div key={key} className="mx-auto max-w-3xl text-center">{content.title && <h3 className="text-xl font-bold text-[var(--text-primary)]">{content.title}</h3>}{content.body && <p className="mt-3 whitespace-pre-line text-sm leading-6 text-[var(--text-secondary)]">{content.body}</p>}</div>;
  }

  if (module.type === 'video_embed') {
    const videoUrl = getSafeHttpUrl(content.videoUrl);
    return <div key={key}>{videoUrl ? <a href={videoUrl} target="_blank" rel="noopener noreferrer" className="grid aspect-video place-items-center rounded-lg bg-black text-sm font-semibold text-white">Watch product video</a> : null}{content.caption && <p className="mt-2 text-center text-xs text-[var(--text-muted)]">{content.caption}</p>}</div>;
  }

  if (module.type === 'full_bleed_image') {
    const image = galleryImage(content.image);
    return <div key={key} className="relative overflow-hidden rounded-lg bg-[var(--bg-secondary)]">{image && <img src={image} alt={content.overlayText || ''} className="aspect-[16/6] w-full object-cover" referrerPolicy="no-referrer" />}{content.overlayText && <div className={`${image ? 'absolute inset-0 bg-black/25 text-white' : 'text-[var(--text-primary)]'} grid place-items-center p-6 text-center text-xl font-bold`}>{content.overlayText}</div>}</div>;
  }

  if (module.type === 'hero') {
    const image = getSafeImageUrl(module.image);
    return (
      <div key={key} className="overflow-hidden rounded-2xl border border-[var(--border-color)]">
        {image && (
          <img src={image} alt={module.headline || ''} className="max-h-[420px] w-full object-cover" referrerPolicy="no-referrer" />
        )}
        {(module.headline || module.subtext) && (
          <div className="p-5 text-center">
            {module.headline && <h3 className="text-xl font-bold text-[var(--text-primary)]">{module.headline}</h3>}
            {module.subtext && <p className="mt-2 text-sm text-[var(--text-secondary)]">{module.subtext}</p>}
          </div>
        )}
      </div>
    );
  }

  if (module.type === 'imageText') {
    const image = getSafeImageUrl(module.image);
    const imageFirst = module.imagePosition !== 'right';
    const textBlock = (
      <div key="text">
        {module.heading && <h3 className="text-lg font-bold text-[var(--text-primary)]">{module.heading}</h3>}
        {module.body && <p className="mt-2 text-sm leading-6 text-[var(--text-secondary)] whitespace-pre-line">{module.body}</p>}
      </div>
    );
    const imageBlock = image ? (
      <div key="image" className="overflow-hidden rounded-2xl bg-[var(--bg-secondary)]">
        <img src={image} alt={module.heading || ''} className="h-full w-full object-cover" referrerPolicy="no-referrer" />
      </div>
    ) : null;
    return (
      <div key={key} className="grid items-center gap-5 sm:grid-cols-2">
        {imageFirst ? [imageBlock, textBlock] : [textBlock, imageBlock]}
      </div>
    );
  }

  if (module.type === 'imageGrid' && Array.isArray(module.images)) {
    return (
      <div key={key} className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {module.images.map((item, itemIndex) => {
          const image = getSafeImageUrl(item?.src);
          return (
            <div key={itemIndex} className="overflow-hidden rounded-xl border border-[var(--border-color)]">
              {image && <img src={image} alt={item?.caption || ''} className="aspect-square w-full object-cover" referrerPolicy="no-referrer" />}
              {item?.caption && <p className="px-2 py-1.5 text-xs text-[var(--text-secondary)]">{item.caption}</p>}
            </div>
          );
        })}
      </div>
    );
  }

  if (module.type === 'comparisonChart' && Array.isArray(module.rows)) {
    return (
      <div key={key} className="overflow-x-auto">
        <table className="w-full min-w-[420px] text-left text-sm">
          <thead>
            <tr className="border-b border-[var(--border-color)]">
              <th className="py-2 pr-3 font-medium text-[var(--text-muted)]"> </th>
              {(module.headers || []).map((header, headerIndex) => (
                <th key={headerIndex} className="px-3 py-2 font-semibold text-[var(--text-primary)]">{header}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {module.rows.map((row, rowIndex) => (
              <tr key={rowIndex} className="border-b border-[var(--border-color)] last:border-b-0">
                <td className="py-2 pr-3 font-medium text-[var(--text-secondary)]">{row.label}</td>
                {(row.values || []).map((value, valueIndex) => (
                  <td key={valueIndex} className="px-3 py-2 text-[var(--text-primary)]">{value}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (module.type === 'textBlock') {
    return (
      <div key={key}>
        {module.heading && <h3 className="text-lg font-bold text-[var(--text-primary)]">{module.heading}</h3>}
        {module.body && <p className="mt-2 text-sm leading-6 text-[var(--text-secondary)] whitespace-pre-line">{module.body}</p>}
      </div>
    );
  }

  return null;
};

const ProductRail = ({
  title,
  subtitle,
  products,
  loading = false,
  emptyText,
  actionLabel,
  actionTo = '/marketplace',
}) => {
  const railRef = useRef(null);
  const scrollRail = (direction) => {
    const rail = railRef.current;
    if (!rail) return;
    rail.scrollBy({ left: direction * Math.min(rail.clientWidth * 0.9, 480), behavior: 'smooth' });
  };

  return (
    <section className="mt-8 space-y-3">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[var(--text-primary)]">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs text-[var(--text-muted)]">{subtitle}</p>}
        </div>
        {actionLabel && (
          <Link
            to={actionTo}
            className="shrink-0 text-xs font-semibold text-violet-600 transition-colors hover:text-violet-500 dark:text-violet-400"
          >
            {actionLabel}
          </Link>
        )}
      </div>

      {loading && products.length === 0 ? (
        <div className="grid grid-flow-col auto-cols-[minmax(10.25rem,11.5rem)] gap-3 overflow-x-auto pb-2 sm:auto-cols-[minmax(11.5rem,13rem)]">
          {[0, 1, 2, 3].map(item => (
            <div key={item} className="h-64 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] p-3">
              <div className="h-32 animate-pulse rounded-lg bg-[var(--bg-secondary)]" />
              <div className="mt-3 h-3 w-2/3 animate-pulse rounded bg-[var(--bg-secondary)]" />
              <div className="mt-2 h-3 w-full animate-pulse rounded bg-[var(--bg-secondary)]" />
              <div className="mt-5 h-8 animate-pulse rounded-lg bg-[var(--bg-secondary)]" />
            </div>
          ))}
        </div>
      ) : products.length > 0 ? (
        <div className="relative -mx-4 px-4 sm:mx-0 sm:px-0">
          <div ref={railRef} className="overflow-x-auto overscroll-x-contain pb-2 scroll-smooth">
            <div className="grid grid-flow-col auto-cols-[minmax(10.25rem,11.5rem)] gap-3 sm:auto-cols-[minmax(11.5rem,13rem)]">
              {products.map(product => (
                <ProductCard
                  key={product._id}
                  product={product}
                  onProductView={rememberLocalProductView}
                  className="h-full min-w-0"
                />
              ))}
            </div>
          </div>
          {products.length > 3 && (
            <>
              <button
                type="button"
                onClick={() => scrollRail(-1)}
                className="absolute left-0 top-1/3 hidden h-9 w-9 -translate-x-1/2 items-center justify-center rounded-full border border-[var(--border-color)] bg-[var(--bg-card)] text-[var(--text-secondary)] shadow-md transition-colors hover:text-violet-600 sm:flex"
                aria-label="Scroll left"
              >
                <FaChevronLeft size={12} />
              </button>
              <button
                type="button"
                onClick={() => scrollRail(1)}
                className="absolute right-0 top-1/3 hidden h-9 w-9 translate-x-1/2 items-center justify-center rounded-full border border-[var(--border-color)] bg-[var(--bg-card)] text-[var(--text-secondary)] shadow-md transition-colors hover:text-violet-600 sm:flex"
                aria-label="Scroll right"
              >
                <FaChevronRight size={12} />
              </button>
            </>
          )}
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed border-[var(--border-color)] bg-[var(--bg-card)] px-4 py-5 text-sm text-[var(--text-muted)]">
          {emptyText}
        </div>
      )}
    </section>
  );
};

// Lightweight horizontal carousel for the "related" list, which arrives from
// the API in its own shape (not run through normalizeRailProduct/ProductCard
// like the personalization rails), so it keeps its original manual markup.
const RelatedCarousel = ({ title, items }) => {
  const railRef = useRef(null);
  const scrollRail = (direction) => {
    const rail = railRef.current;
    if (!rail) return;
    rail.scrollBy({ left: direction * Math.min(rail.clientWidth * 0.9, 480), behavior: 'smooth' });
  };

  if (!items.length) return null;

  return (
    <section className="mt-8">
      <h2 className="mb-3 text-lg font-bold text-[var(--text-primary)]">{title}</h2>
      <div className="relative -mx-4 px-4 sm:mx-0 sm:px-0">
        <div ref={railRef} className="overflow-x-auto overscroll-x-contain pb-2 scroll-smooth">
          <div className="grid grid-flow-col auto-cols-[minmax(9rem,10rem)] gap-3 sm:auto-cols-[minmax(10.5rem,11.5rem)]">
            {items.map((item) => {
              const safeThumbnail = getSafeImageUrl(item.thumbnail);
              return (
                <Link key={item._id} to={marketplaceProductPath(item)} className="text-left">
                  <div className="mb-1.5 aspect-square overflow-hidden rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] transition-colors hover:border-violet-400">
                    {safeThumbnail ? (
                      <img src={safeThumbnail} alt={item.title} className="h-full w-full object-cover" referrerPolicy="no-referrer" />
                    ) : (
                      <div className="grid h-full w-full place-items-center text-[var(--text-muted)]">
                        <FaShoppingBag size={22} />
                      </div>
                    )}
                  </div>
                  <p className="line-clamp-2 text-xs font-medium text-[var(--text-primary)]">{item.title}</p>
                  <p className="mt-0.5 text-xs font-semibold text-[var(--text-secondary)]">
                    {item.isFree ? 'Free' : formatPrice(item.price)}
                  </p>
                </Link>
              );
            })}
          </div>
        </div>
        {items.length > 4 && (
          <>
            <button
              type="button"
              onClick={() => scrollRail(-1)}
              className="absolute left-0 top-1/3 hidden h-9 w-9 -translate-x-1/2 items-center justify-center rounded-full border border-[var(--border-color)] bg-[var(--bg-card)] text-[var(--text-secondary)] shadow-md transition-colors hover:text-violet-600 sm:flex"
              aria-label="Scroll left"
            >
              <FaChevronLeft size={12} />
            </button>
            <button
              type="button"
              onClick={() => scrollRail(1)}
              className="absolute right-0 top-1/3 hidden h-9 w-9 translate-x-1/2 items-center justify-center rounded-full border border-[var(--border-color)] bg-[var(--bg-card)] text-[var(--text-secondary)] shadow-md transition-colors hover:text-violet-600 sm:flex"
              aria-label="Scroll right"
            >
              <FaChevronRight size={12} />
            </button>
          </>
        )}
      </div>
    </section>
  );
};

// "Compare with similar items" — this item alongside a handful of related
// products, lined up on price/rating so a shopper can scan across them.
const ComparisonSection = ({ current, items }) => {
  const columns = [{ ...current, isCurrent: true }, ...items.slice(0, 4)];

  return (
    <section className="mb-10">
      <h2 className="mb-3 flex items-center gap-2 text-lg font-bold text-[var(--text-primary)]">
        <FaLayerGroup size={15} className="text-violet-500" />
        Compare with similar items
      </h2>
      <div className="overflow-x-auto">
        <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(150px, 1fr))` }}>
          {columns.map((item) => {
            const thumb = getSafeImageUrl(item.thumbnail);
            return (
              <div
                key={item._id}
                className={`rounded-xl border p-3 ${item.isCurrent ? 'border-violet-500 ring-1 ring-violet-500' : 'border-[var(--border-color)]'}`}
              >
                {item.isCurrent && (
                  <p className="mb-2 text-[10px] font-bold uppercase tracking-wide text-violet-600">This item</p>
                )}
                <div className="mb-2 aspect-square overflow-hidden rounded-lg bg-[var(--bg-secondary)]">
                  {thumb ? (
                    <img src={thumb} alt={item.title} className="h-full w-full object-cover" referrerPolicy="no-referrer" />
                  ) : (
                    <div className="grid h-full place-items-center text-[var(--text-muted)]">
                      <FaShoppingBag size={20} />
                    </div>
                  )}
                </div>
                <p className="line-clamp-2 min-h-[2.2em] text-xs font-medium text-[var(--text-primary)]">{item.title}</p>
                <div className="mt-1"><StarRating value={item.averageRating || 0} size={11} /></div>
                <p className="mt-1 text-sm font-bold text-[var(--text-primary)]">
                  {item.isFree ? 'Free' : formatPrice(item.price)}
                </p>
                {!item.isCurrent && (
                  <Link
                    to={marketplaceProductPath(item)}
                    className="mt-2 block rounded-lg border border-[var(--border-color)] py-1.5 text-center text-xs font-semibold text-violet-600 hover:border-violet-400 hover:text-violet-500"
                  >
                    View item
                  </Link>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};

const getStoredPincode = () => {
  return readSessionValue(DELIVERY_PINCODE_KEY);
};

const saveStoredPincode = (pincode) => {
  writeSessionValue(DELIVERY_PINCODE_KEY, pincode);
};

const normalizeRailProduct = (item = {}) => {
  const id = item._id || item.id || item.productId?._id || item.productId;
  const title = String(item.title || item.productId?.title || '').trim();
  const slug = String(item.slug || item.productId?.slug || '').trim();
  if (!id || !title || !slug) return null;

  return {
    ...item,
    _id: String(id),
    title,
    slug,
    thumbnail: getSafeImageUrl(item.thumbnail || item.productId?.thumbnail),
    price: Number(item.price ?? item.productId?.price ?? 0),
    compareAtPrice: Number(item.compareAtPrice ?? item.productId?.compareAtPrice ?? 0),
    isFree: Boolean(item.isFree ?? item.productId?.isFree),
    type: item.type || item.productId?.type || 'digital',
    category: getArray(item.category || item.productId?.category),
    averageRating: Number(item.averageRating ?? item.productId?.averageRating ?? 0),
    reviewCount: Number(item.reviewCount ?? item.productId?.reviewCount ?? 0),
    sellerId: item.sellerId || item.productId?.sellerId || null,
    viewedAt: item.viewedAt || item.ts || Date.now(),
  };
};

const uniqueRailProducts = (items = [], excludeIds = []) => {
  const excluded = new Set(excludeIds.filter(Boolean).map(String));
  const productMap = new Map();

  items.forEach(item => {
    const product = normalizeRailProduct(item);
    if (!product || excluded.has(String(product._id))) return;
    const existing = productMap.get(product._id);
    const existingTime = new Date(existing?.viewedAt || 0).getTime();
    const nextTime = new Date(product.viewedAt || 0).getTime();
    if (!existing || nextTime >= existingTime) productMap.set(product._id, product);
  });

  return [...productMap.values()].slice(0, PRODUCT_RAIL_LIMIT);
};

const balanceRailProductsByType = (items = [], excludeIds = []) => {
  const excluded = new Set(excludeIds.filter(Boolean).map(String));
  const seen = new Set();
  const groups = new Map(PRODUCT_TYPE_ORDER.map(type => [type, []]));

  items.forEach(item => {
    const product = normalizeRailProduct(item);
    if (!product || excluded.has(product._id) || seen.has(product._id)) return;
    seen.add(product._id);
    const type = PRODUCT_TYPE_ORDER.includes(product.type) ? product.type : 'other';
    if (!groups.has(type)) groups.set(type, []);
    groups.get(type).push(product);
  });

  const order = [
    ...PRODUCT_TYPE_ORDER,
    ...[...groups.keys()].filter(type => !PRODUCT_TYPE_ORDER.includes(type)),
  ];
  const balanced = [];
  while (balanced.length < PRODUCT_RAIL_LIMIT && order.some(type => groups.get(type)?.length)) {
    order.forEach(type => {
      if (balanced.length >= PRODUCT_RAIL_LIMIT) return;
      const nextProduct = groups.get(type)?.shift();
      if (nextProduct) balanced.push(nextProduct);
    });
  }

  return balanced;
};

const loadMarketplacePersonalization = () => ({
  ...emptyPersonalization,
  ...readSessionJson(PERSONALIZATION_KEY, emptyPersonalization),
});

const rememberLocalProductView = (product) => {
  if (!product?._id) return emptyPersonalization;

  const previous = loadMarketplacePersonalization();
  const nextProduct = {
    id: product._id,
    title: product.title,
    slug: product.slug,
    thumbnail: getSafeImageUrl(product.thumbnail),
    price: product.price,
    compareAtPrice: product.compareAtPrice,
    isFree: product.isFree,
    type: product.type,
    category: getArray(product.category),
    averageRating: product.averageRating,
    reviewCount: product.reviewCount,
    sellerId: product.sellerId,
    viewedAt: Date.now(),
  };
  const recentProducts = uniqueRailProducts([
    nextProduct,
    ...(previous.recentProducts || []),
  ]).map(item => ({
    id: item._id,
    title: item.title,
    slug: item.slug,
    thumbnail: item.thumbnail,
    price: item.price,
    compareAtPrice: item.compareAtPrice,
    isFree: item.isFree,
    type: item.type,
    category: item.category,
    averageRating: item.averageRating,
    reviewCount: item.reviewCount,
    sellerId: item.sellerId,
    viewedAt: item.viewedAt,
  }));

  const next = {
    ...previous,
    recentProducts,
  };
  writeSessionJson(PERSONALIZATION_KEY, next);
  return next;
};

const normalizeDistribution = (ratingSummary, reviews) => {
  const fallback = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  if (ratingSummary?.distribution) {
    return { ...fallback, ...ratingSummary.distribution };
  }
  reviews.forEach((review) => {
    const rating = Math.round(Number(review.rating) || 0);
    if (rating >= 1 && rating <= 5) fallback[rating] += 1;
  });
  return fallback;
};

const reviewLocation = (review) => review.country || review.buyerId?.country || '';
const isInternationalReview = (review) => {
  const country = reviewLocation(review).trim().toLowerCase();
  return country && country !== 'india' && country !== 'in';
};

const ProductPriceHistory = React.lazy(() => import('../components/ProductPriceHistory'));

const ProductDetail = () => {
  const { slug } = useParams();
  const { pathname, search } = useLocation();
  const { user } = useContext(AuthContext);
  const navigate = useNavigate();

  const [product, setProduct] = useState(null);
  const [reviews, setReviews] = useState([]);
  const [ratingSummary, setRatingSummary] = useState(null);
  const [related, setRelated] = useState([]);
  const [recentViewedProducts, setRecentViewedProducts] = useState([]);
  const [otherProducts, setOtherProducts] = useState([]);
  const [recentLoading, setRecentLoading] = useState(false);
  const [othersLoading, setOthersLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [activeFaq, setActiveFaq] = useState(null);
  const [activeImg, setActiveImg] = useState(0);
  const [selectedVideoSrc, setSelectedVideoSrc] = useState('');
  const [imageZoom, setImageZoom] = useState({ active: false, x: 50, y: 50, lensX: 0, lensY: 0 });
  const [imageViewerOpen, setImageViewerOpen] = useState(false);
  const [imageViewerZoomed, setImageViewerZoomed] = useState(false);
  const [imageViewerZoomFocus, setImageViewerZoomFocus] = useState(VIEWER_ZOOM_CENTER);
  const [cartAdding, setCartAdding] = useState(false);
  const [couponQuote, setCouponQuote] = useState(null);
  const [priceHistoryOpen, setPriceHistoryOpen] = useState(false);
  const [cartError, setCartError] = useState('');
  const [cartNeedsReview, setCartNeedsReview] = useState(false);
  const [refreshCount, setRefreshCount] = useState(0);
  const wishlist = useProductWishlist(user, product);
  const [copied, setCopied] = useState(false);
  const [qty, setQty] = useState(1);
  const [activeReviewRating, setActiveReviewRating] = useState(null);
  const [reviewPhotoIndex, setReviewPhotoIndex] = useState(0);
  const [reviewSort, setReviewSort] = useState('recent');
  const [reviewFilter, setReviewFilter] = useState('all');
  const [reviewVariantOnly, setReviewVariantOnly] = useState(false);
  const [reviewResults, setReviewResults] = useState(null);
  const [reviewRetry, setReviewRetry] = useState(0);
  const [reviewPage, setReviewPage] = useState(1);
  const [moreReviews, setMoreReviews] = useState(false);
  const [deliveryOpen, setDeliveryOpen] = useState(false);
  const [deliveryPincode, setDeliveryPincode] = useState(getStoredPincode);
  const [deliveryEstimate, setDeliveryEstimate] = useState(null);
  const [deliveryLoading, setDeliveryLoading] = useState(false);
  const [deliveryError, setDeliveryError] = useState('');
  const deliveryRequestRef = useRef(null);
  const mainImageRef = useRef(null);
  const reviewsSectionRef = useRef(null);
  const buyerPhotosDialogRef = useRef(null);

  useLayoutEffect(() => {
    scrollProductPageToTop();
  }, [slug]);
  useEffect(() => () => deliveryRequestRef.current?.abort(), [slug]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setUnavailable(false);
    setProduct(null);
    setActiveImg(0);
    setSelectedVideoSrc('');
    setActiveFaq(null);
    setActiveReviewRating(null);
    setReviewSort('recent');
    setReviewFilter('all');
    setReviewVariantOnly(false);
    setReviewPage(1);
    setReviewResults(null);
    setQty(1);
    setImageZoom({ active: false, x: 50, y: 50, lensX: 0, lensY: 0 });
    setImageViewerOpen(false);
    setImageViewerZoomed(false);
    setImageViewerZoomFocus(VIEWER_ZOOM_CENTER);
    setDeliveryOpen(false);
    setDeliveryEstimate(null);
    setDeliveryLoading(false);
    setDeliveryError('');
    setCartError('');
    setCartNeedsReview(false);
    setCouponQuote(null);
    setPriceHistoryOpen(false);
    setRecentViewedProducts([]);
    setOtherProducts([]);

    api.get(`/marketplace/${slug}`, { signal: controller.signal })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        setProduct(data.product);
        setReviews(data.reviews || []);
        setMoreReviews(Boolean(data.moreReviews));
        setRatingSummary(data.ratingSummary || null);
        setRelated(data.related || []);
      })
      .catch(error => {
        if (!controller.signal.aborted) setUnavailable(error.response?.status === 404);
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [slug, refreshCount]);


  useEffect(() => {
    if (!product?._id) return undefined;

    let cancelled = false;
    const currentProductId = String(product._id);
    const controller = new AbortController();
    const recent = loadMarketplacePersonalization().recentProducts;
    rememberLocalProductView(product);
    setRecentLoading(true);
    const record = user
      ? api.post('/marketplace/personalization/view', { productId: product._id }, { signal: controller.signal })
        .catch(() => null)
      : Promise.resolve();
    record.then(() => loadVisibleHistory(api, Boolean(user), recent, controller.signal))
      .then(history => {
        if (!cancelled) setRecentViewedProducts(uniqueRailProducts(history.recentProducts || [], [currentProductId]));
      })
      .catch(() => { if (!cancelled) setRecentViewedProducts([]); })
      .finally(() => { if (!cancelled) setRecentLoading(false); });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [product, user]);

  useEffect(() => {
    if (!product?._id) return undefined;

    let cancelled = false;
    setOthersLoading(true);
    api.get('/marketplace', {
      params: {
        limit: 48,
        sort: 'popular',
      },
    })
      .then(({ data }) => {
        if (cancelled) return;
        setOtherProducts(balanceRailProductsByType(data.products || [], [String(product._id)]));
      })
      .catch(() => {
        if (!cancelled) setOtherProducts([]);
      })
      .finally(() => {
        if (!cancelled) setOthersLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [product?._id]);

  const computedRatingSummary = useMemo(() => {
    const distribution = normalizeDistribution(ratingSummary, reviews);
    const total = Number(ratingSummary?.total ?? product?.reviewCount ?? reviews.length) || 0;
    const average = Number(ratingSummary?.average ?? product?.averageRating ?? 0) || 0;
    return { average, total, distribution };
  }, [product?.averageRating, product?.reviewCount, ratingSummary, reviews]);

  const productImages = useMemo(() => {
    const gallery = Array.isArray(product?.images) ? product.images.filter(Boolean) : [];
    const sources = gallery.length ? gallery : [product?.thumbnail];
    return [...new Set(sources.map(getSafeImageUrl).filter(Boolean))];
  }, [product?.images, product?.thumbnail]);

  const listingMetadata = useMemo(() => ({ ...getListingMetadata(product?.specifications), ...product?.listingIdentity }), [product?.specifications, product?.listingIdentity]);
  const nativeVariantListings = useMemo(
    () => selectableVariants(product?.variantListings || []),
    [product?.variantListings]
  );
  const hasNativeVariantListings = nativeVariantListings.length > 0;
  const variantCombinations = useMemo(
    () => product?.variantListings?.length
      ? nativeVariantListings
      : (listingMetadata.variants?.combinations || []).filter((variant) => variant.active !== false),
    [product?.variantListings, listingMetadata, nativeVariantListings]
  );
  const qtyMin = product?.type === 'physical' ? Math.max(1, Number(product.physical?.minimumOrderQuantity) || 1) : 1;
  const requestedVariant = new URLSearchParams(search).get('variant');
  const selectedVariant = selectVariant(variantCombinations, requestedVariant, qtyMin);
  const chooseVariant = id => {
    const params = new URLSearchParams(search);
    if (id) params.set('variant', id);
    else params.delete('variant');
    navigate({ pathname, search: params.toString() }, { replace: true, preventScrollReset: true });
    setReviewPage(1);
    setQty(qtyMin);
    setCartError('');
    setCartNeedsReview(false);
    setCouponQuote(null);
  };
  const reviewVariantId = hasNativeVariantListings && reviewVariantOnly ? selectedVariant?.id || '' : '';
  const reviewQuery = new URLSearchParams();
  if (activeReviewRating) reviewQuery.set('rating', activeReviewRating);
  if (reviewFilter !== 'all') reviewQuery.set('filter', reviewFilter);
  if (reviewSort !== 'recent') reviewQuery.set('sort', reviewSort);
  if (reviewVariantId) reviewQuery.set('variantId', reviewVariantId);
  if (reviewPage > 1) reviewQuery.set('page', String(reviewPage));
  const reviewUrl = product?._id && reviewQuery.size ? `/marketplace/${product._id}/reviews?${reviewQuery}` : '';
  const reviewResultKey = `${reviewUrl}:${reviewRetry}`;
  const currentReviewResults = reviewResults?.key === reviewResultKey ? reviewResults : null;
  const visibleReviews = reviewUrl ? currentReviewResults?.reviews || [] : reviews;
  const topReviews = visibleReviews.filter(review => !isInternationalReview(review));
  const internationalReviews = visibleReviews.filter(isInternationalReview);
  const reviewImages = visibleReviews.flatMap(review => review.images || []).map(getSafeImageUrl).filter(Boolean).slice(0, 10);

  useEffect(() => {
    if (!reviewUrl) return undefined;
    const controller = new AbortController();
    api.get(reviewUrl, { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) setReviewResults({ key: reviewResultKey, reviews: data.reviews || [], more: Boolean(data.moreReviews) });
      })
      .catch(() => {
        if (!controller.signal.aborted) setReviewResults({ key: reviewResultKey, error: true });
      });
    return () => controller.abort();
  }, [reviewUrl, reviewResultKey]);
  const selectedVariantImages = useMemo(() => {
    if (!hasNativeVariantListings) return productImages;
    const gallery = Array.isArray(selectedVariant?.images) ? selectedVariant.images : [];
    const images = gallery.map(getSafeImageUrl).filter(Boolean);
    return [...new Set(images.length ? images : productImages)];
  }, [hasNativeVariantListings, productImages, selectedVariant?.images]);
  const activeImage = selectedVariantImages[activeImg] || selectedVariantImages[0] || '';

  const qtyMax = product?.type === 'physical'
    ? Math.max(qtyMin, Math.min(99, Number(selectedVariant?.stock ?? product?.physical?.stock ?? 0)))
    : 1;

  useEffect(() => {
    if (activeImg <= selectedVariantImages.length - 1) return;
    setActiveImg(0);
  }, [activeImg, selectedVariantImages.length]);

  useEffect(() => {
    setQty((current) => Math.min(Math.max(qtyMin, current), qtyMax));
  }, [qtyMin, qtyMax]);

  useEffect(() => {
    if (!imageViewerOpen) return undefined;

    const previousOverflow = document.body.style.overflow;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setImageViewerOpen(false);
        setImageViewerZoomFocus(VIEWER_ZOOM_CENTER);
      }
      if (event.key === '+' || event.key === '=') setImageViewerZoomed(true);
      if (event.key === '-') {
        setImageViewerZoomed(false);
        setImageViewerZoomFocus(VIEWER_ZOOM_CENTER);
      }
    };

    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [imageViewerOpen]);

  const sponsored = useSponsored('product',
    !loading && product?.slug === slug && product.type === 'physical' ? product._id : '');
  if (loading) return <ProductDetailLoading />;
  if (!product) return (
    <main className="sd-theme mx-auto max-w-xl p-6">
      <h1 className="text-xl font-semibold" role="status">
        {unavailable ? 'This product is currently unavailable.' : 'We couldn’t load this product.'}
      </h1>
      <Link className="mt-4 inline-block underline" to="/marketplace" replace>Back to Marketplace</Link>
    </main>
  );

  if (requestedVariant !== null && !selectedVariant) return (
    <main className="sd-theme mx-auto max-w-xl p-6">
      <h1 className="text-xl font-semibold" role="status">This option is no longer available.</h1>
      <p className="mt-2">{product.title}</p>
      <button type="button" className="mt-4 min-h-11 underline" onClick={() => chooseVariant(null)}>
        View current options and prices
      </button>
    </main>
  );

  const displayTitle = selectedVariant?.title || product.title;
  const displayDescription = selectedVariant?.description || product.description;
  const displayPrice = selectedVariant?.price ?? product.price;
  const displayCompareAtPrice = selectedVariant ? selectedVariant.compareAtPrice : product.compareAtPrice;
  const isPhysicalPdp = product.type === 'physical';
  const isDigitalPdp = product.type === 'digital';
  const isServicePdp = product.type === 'service';
  const isMarketplacePurchase = isPhysicalPdp || isDigitalPdp || isServicePdp;
  const debugLayout = import.meta.env.DEV && new URLSearchParams(search).get('layoutDebug') === '1';
  const digitalFileAvailable = product.digital?.downloadAvailable;
  const primaryActionLabel = isDigitalPdp ? 'Buy & Download' : isServicePdp ? 'Order service' : 'Buy Now';
  // Older metadata-only options have no stock row to reserve.
  const variantCheckoutUnavailable = isPhysicalPdp && !hasNativeVariantListings
    && Boolean(selectedVariant || product.variantListings?.length);
  const purchaseVariantId = isPhysicalPdp && hasNativeVariantListings ? selectedVariant.id : '';
  const couponSelectionKey = JSON.stringify([product._id, purchaseVariantId, qty]);
  const currentCoupon = couponQuote?.key === couponSelectionKey ? couponQuote.coupon : null;
  const displayedAsFree = purchaseVariantId ? Number(displayPrice) === 0 : product.isFree;
  const discount = displayCompareAtPrice && displayCompareAtPrice > displayPrice
    ? Math.round(((displayCompareAtPrice - displayPrice) / displayCompareAtPrice) * 100)
    : 0;

  const seller = product.sellerId;
  const sellerAverageRating = Number(seller?.storeRating?.averageRating || 0);
  const sellerRatingCount = Number(seller?.storeRating?.ratingCount || 0);
  const safeSellerProfileImage = getSafeImageUrl(seller?.profileImage);
  const sellerShopName = seller?.storeName || seller?.name || seller?.username;
  const showSellerCard = Boolean(seller?.username && seller.isSeller && product.type !== 'external');
  const showMakerCard = isPhysicalPdp && product.category?.includes(LOCAL_HANDMADE_CATEGORY)
    && !listingMetadata.brand && !listingMetadata.identifier?.value;
  const isValidPincode = PINCODE_REGEX.test(deliveryPincode.trim());
  const checkedDeliveryEstimate = deliveryEstimate?.pincode === deliveryPincode.trim()
    && (deliveryEstimate.variantId || '') === purchaseVariantId ? deliveryEstimate : null;
  const listedDelivery = checkedDeliveryEstimate || product.physical;
  const listingTime = listedDelivery?.estimatedDeliveryDays;
  const shippingFee = listedDelivery?.shippingFee;
  const shippingZones = product.physical?.shippingZones || [];
  const shippingRegion = shippingZones.includes('Worldwide') ? 'Worldwide' : shippingZones.includes('India') ? 'India' : '';
  const listedReturnWindow = product.returnPolicy?.windowDays ?? product.physical?.returnWindowDays;
  const returnWindow = Number.isSafeInteger(listedReturnWindow) && listedReturnWindow >= MIN_PHYSICAL_RETURN_WINDOW_DAYS
    ? listedReturnWindow : MIN_PHYSICAL_RETURN_WINDOW_DAYS;
  const problemClaimsOnly = product.returnPolicy?.profile === 'perishable';
  const unopenedChangeOfMindReturns = ['hygiene', 'electronics'].includes(product.returnPolicy?.profile);
  const itemSubtotal = (displayedAsFree ? 0 : Number(displayPrice)) * qty;
  const showDeliveryTotal = isPhysicalPdp && !variantCheckoutUnavailable && checkedDeliveryEstimate?.deliverable !== false
    && (checkedDeliveryEstimate?.stockAvailable === true || checkedDeliveryEstimate?.deliverable === true) && Number.isFinite(shippingFee)
    && Number.isFinite(itemSubtotal) && shippingFee >= 0;

  let stockStatus = { label: 'In Stock', tone: 'green' };
  if (product.type === 'physical') {
    const stock = Number((selectedVariant?.stock ?? product.physical?.stock) || 0);
    if (stock < Math.max(1, Number(product.physical?.minimumOrderQuantity) || 1)) {
      stockStatus = { label: stock === 0 ? 'Out of stock' : 'Below minimum order stock', tone: 'red' };
    }
    else if (stock < 10) stockStatus = { label: `Only ${stock} left in stock`, tone: 'amber' };
    else stockStatus = { label: 'In Stock', tone: 'green' };
  } else if (isDigitalPdp) {
    stockStatus = digitalFileAvailable === false
      ? { label: 'Download currently unavailable', tone: 'red' }
      : { label: 'Digital download', tone: 'green' };
  } else if (isServicePdp) {
    stockStatus = { label: 'Available to order', tone: 'green' };
  } else if (product.type === 'external') {
    stockStatus = { label: 'Available on external store', tone: 'blue' };
  }
  const stockToneClass = {
    green: 'text-green-600 dark:text-green-400',
    amber: 'text-amber-600 dark:text-amber-400',
    red: 'text-red-600 dark:text-red-400',
    blue: 'text-blue-600 dark:text-blue-400',
  }[stockStatus.tone];
  const canOfferStockAlert = isPhysicalPdp && !variantCheckoutUnavailable && stockStatus.tone === 'red';
  const purchaseUnavailable = variantCheckoutUnavailable || stockStatus.tone === 'red';
  const stockAlertSignedIn = Boolean(user && !user.isGuest && user.role !== 'guest');

  const listedBadges = selectedVariant?.badges?.length ? selectedVariant.badges : (product.decoration?.badges || []);
  const badges = canOfferStockAlert || showMakerCard
    ? listedBadges.filter(badge => !/^best[\s-]*seller$/i.test(badge.trim()))
    : listedBadges;
  const promoBanner = selectedVariant?.promoBanner || product.decoration?.promoBanner || '';
  const ribbonBadge = badges[0];
  const extraBadges = badges.slice(1);
  const faqs = product.decoration?.faqs || [];
  const persistedAPlusModules = getAPlusModules(product.decoration);
  const aPlusModules = persistedAPlusModules.length
    ? persistedAPlusModules
    : (Array.isArray(product.decoration?.aPlusContent) ? product.decoration.aPlusContent : []);
  const galleryVideos = new Map();
  if (isPhysicalPdp) {
    const listingVideos = [product.videoUrl, ...aPlusModules
      .filter(module => module?.type === 'video')
      .map(module => (module.content || module).videoUrl)];
    for (const url of listingVideos) {
      const video = getSafeVideoRenderInfo(url);
      if (video && !galleryVideos.has(video.src)) {
        galleryVideos.set(video.src, { ...video, originalUrl: getSafeHttpUrl(url) });
      }
    }
  }
  const selectedVideo = galleryVideos.get(selectedVideoSrc);

  const highlights = (() => {
    if (selectedVariant?.bulletPoints?.length) return selectedVariant.bulletPoints.filter(Boolean).slice(0, 8);
    if (listingMetadata.bulletPoints?.length) return listingMetadata.bulletPoints.filter(Boolean).slice(0, 8);
    const explicit = product.decoration?.highlights;
    if (Array.isArray(explicit) && explicit.length > 0) return explicit.filter(Boolean).slice(0, 8);

    const fallback = [];
    (product.specifications || []).slice(0, 5).forEach((item) => {
      if (item?.key && item?.value && !item.key.startsWith('__lekhon_')) fallback.push(`${item.key}: ${item.value}`);
    });
    if (product.type === 'physical' && product.physical?.weight) {
      fallback.push(`Item weight: ${product.physical.weight} g`);
    }
    if (product.countryOfOrigin) fallback.push(`Country of origin: ${product.countryOfOrigin}`);
    return fallback.slice(0, 6);
  })();

  const technicalRows = [];
  const displaySpecifications = selectedVariant?.specifications?.length ? selectedVariant.specifications : (product.specifications || []);
  const digitalFormat = product.digital?.fileFormat?.trim().toUpperCase();
  const digitalLicense = isDigitalPdp ? (product.specifications || []).find(item =>
    /^(?:license|licence)(?: type)?$/i.test(item?.key?.trim()) && item.value?.trim()
  )?.value.trim() : '';
  const serviceDays = product.service?.deliveryDays;
  const serviceTurnaround = Number.isInteger(serviceDays) && serviceDays > 0
    ? `${serviceDays} ${serviceDays === 1 ? 'day' : 'days'}` : '';
  const serviceRevisions = product.service?.revisions;
  const hasServiceRevisions = Number.isInteger(serviceRevisions) && serviceRevisions >= 0;
  const typeFacts = isDigitalPdp ? [
    ['File format', digitalFormat || 'Not listed'],
    ['File size', formatFileSize(product.digital?.fileSize) || 'Not listed'],
    ['License', digitalLicense || 'Not listed'],
    ['Delivery method', 'Download from your order'],
  ] : isServicePdp ? [
    ['Delivery timeframe', serviceTurnaround || 'Not listed'],
    ['Revisions included', hasServiceRevisions ? serviceRevisions : 'Not listed'],
  ] : [];
  const packageContents = isPhysicalPdp ? [...displaySpecifications, ...(product.specifications || [])]
    .find(item => isPackageContentsLabel(item?.key) && String(item?.value || '').trim())?.value : null;
  displaySpecifications.forEach((item) => {
    if (item?.key && !item.key.startsWith('__lekhon_')) technicalRows.push({ label: item.key, value: item.value || '-' });
  });
  if (product.type === 'physical') {
    if (product.physical?.weight) technicalRows.push({ label: 'Item weight', value: `${product.physical.weight} g` });
    const displaySku = selectedVariant?.sku || product.physical?.sku;
    if (displaySku) technicalRows.push({ label: 'SKU', value: displaySku });
  }

  const additionalRows = [];
  if (listingMetadata.brand) additionalRows.push({ label: 'Brand', value: listingMetadata.brand });
  if (listingMetadata.manufacturer) additionalRows.push({ label: 'Manufacturer', value: listingMetadata.manufacturer });
  if (listingMetadata.modelNumber) additionalRows.push({ label: 'Model number', value: listingMetadata.modelNumber });
  if (listingMetadata.condition) additionalRows.push({ label: 'Condition', value: listingMetadata.condition });
  if (listingMetadata.identifier?.type && listingMetadata.identifier?.value) additionalRows.push({ label: listingMetadata.identifier.type, value: listingMetadata.identifier.value });
  if (listingMetadata.safetyWarning) additionalRows.push({ label: 'Safety warning', value: listingMetadata.safetyWarning });
  if (product.countryOfOrigin) additionalRows.push({ label: 'Country of origin', value: product.countryOfOrigin });
  if (product.category?.length) additionalRows.push({ label: 'Category', value: product.category.join(', ') });
  if (product.type === 'physical') {
    additionalRows.push({ label: 'Minimum order quantity', value: String(product.physical?.minimumOrderQuantity || 1) });
  }
  if (product.type === 'digital') {
    additionalRows.push({ label: 'Download limit', value: `Up to ${product.digital?.maxDownloads || 5} downloads` });
  }
  if (product.warranty) additionalRows.push({ label: 'Warranty', value: product.warranty });

  const specificationGroups = [
    { title: 'Features and specifications', rows: [] },
    { title: 'Measurements', rows: [] },
    { title: 'Materials and care', rows: [] },
    { title: 'Listing details', rows: additionalRows },
  ];
  for (const row of technicalRows) {
    const group = /\b(?:dimensions?|weight|length|width|height|depth|thickness|diameter)\b/i.test(row.label)
      ? specificationGroups[1]
      : /\b(?:materials?|fabric|care|finish|cleaning)\b/i.test(row.label) ? specificationGroups[2] : specificationGroups[0];
    group.rows.push(row);
  }
  const keySpecs = [];
  if (isPhysicalPdp) {
    const specLabels = new Set();
    const brand = additionalRows.find(row => row.label === 'Brand');
    for (const row of [...(brand ? [brand] : []), ...technicalRows]) {
      const label = row.label.trim().toLowerCase();
      if (label === 'sku' || specLabels.has(label) || isPackageContentsLabel(label) || !String(row.value).trim() || row.value === '-') continue;
      keySpecs.push(row);
      specLabels.add(label);
      if (keySpecs.length === 4) break;
    }
  }

  const updateImageZoom = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.min(100, Math.max(0, ((event.clientX - rect.left) / rect.width) * 100));
    const y = Math.min(100, Math.max(0, ((event.clientY - rect.top) / rect.height) * 100));
    const lensSize = 132;
    const lensX = Math.min(rect.width - lensSize, Math.max(0, event.clientX - rect.left - lensSize / 2));
    const lensY = Math.min(rect.height - lensSize, Math.max(0, event.clientY - rect.top - lensSize / 2));

    setImageZoom({ active: true, x, y, lensX, lensY });
  };

  const getViewerZoomFocus = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return VIEWER_ZOOM_CENTER;

    return {
      x: Math.min(100, Math.max(0, ((event.clientX - rect.left) / rect.width) * 100)),
      y: Math.min(100, Math.max(0, ((event.clientY - rect.top) / rect.height) * 100)),
    };
  };

  const updateViewerZoomFocus = (event) => {
    if (!imageViewerZoomed) return;
    setImageViewerZoomFocus(getViewerZoomFocus(event));
  };

  const toggleImageViewerZoom = (event) => {
    if (imageViewerZoomed) {
      setImageViewerZoomed(false);
      setImageViewerZoomFocus(VIEWER_ZOOM_CENTER);
      return;
    }

    setImageViewerZoomFocus(getViewerZoomFocus(event));
    setImageViewerZoomed(true);
  };

  const toggleImageViewerZoomFromControl = () => {
    if (imageViewerZoomed) setImageViewerZoomFocus(VIEWER_ZOOM_CENTER);
    setImageViewerZoomed(zoomed => !zoomed);
  };

  const openImageViewer = (index = activeImg) => {
    setActiveImg(index);
    setImageZoom({ active: false, x: 50, y: 50, lensX: 0, lensY: 0 });
    setImageViewerZoomed(false);
    setImageViewerZoomFocus(VIEWER_ZOOM_CENTER);
    setImageViewerOpen(true);
  };

  const selectViewerImage = (index) => {
    setActiveImg(index);
    setImageViewerZoomed(false);
    setImageViewerZoomFocus(VIEWER_ZOOM_CENTER);
  };

  const signInForSelection = () => {
    const params = new URLSearchParams(search);
    if (purchaseVariantId) params.set('variant', purchaseVariantId);
    const query = params.toString();
    storeRedirectAfterLogin(query ? `${pathname}?${query}` : pathname);
    navigate('/login');
  };

  const addToCart = async ({ openDrawer = true } = {}) => {
    if (purchaseUnavailable || cartAdding) return false;
    if (purchaseVariantId && !user) {
      signInForSelection();
      return false;
    }
    setCartError('');
    setCartNeedsReview(false);
    setCartAdding(true);
    try {
      if (user) {
        await api.post('/marketplace/cart/add', {
          productId: product._id,
          qty,
          variantId: purchaseVariantId || undefined,
          expectedUnitPricePaise: Math.round(displayPrice * 100),
        });
        window.dispatchEvent(new Event('cartUpdated'));
      } else {
        addGuestCartItem(product, qty);
      }
      if (openDrawer) setCartOpen(true);
      return true;
    } catch (error) {
      const status = error.response?.status;
      const code = error.response?.data?.code;
      const needsReview = status === 409 && (code === 'QUOTE_CHANGED' || code === 'VARIANT_UNAVAILABLE');
      setCartNeedsReview(needsReview);
      if (needsReview) {
        setCouponQuote(null);
        resetDeliveryEstimate();
      }
      setCartError(
        error.response?.data?.message
        || (needsReview
          ? 'Price or availability changed. Review latest options before trying again.'
          : 'Could not add this item to your cart. Try again.')
      );
      return false;
    } finally {
      setCartAdding(false);
    }
  };

  const reviewLatestOptions = () => {
    setCouponQuote(null);
    resetDeliveryEstimate();
    setCartError('');
    setCartNeedsReview(false);
    setRefreshCount((count) => count + 1);
  };

  const buyNow = async () => {
    if (await addToCart({ openDrawer: false })) {
      navigate('/checkout', { state: currentCoupon ? { couponCode: currentCoupon.code } : undefined });
    }
  };


  const handleExternalClick = async () => {
    await api.post(`/marketplace/${product._id}/click`).catch(() => {});
    const safeExternalUrl = getSafeHttpUrl(product.external?.url);
    if (safeExternalUrl) window.open(safeExternalUrl, '_blank', 'noopener,noreferrer');
  };

  const copyLink = () => {
    navigator.clipboard.writeText(window.location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const resetDeliveryEstimate = () => {
    deliveryRequestRef.current?.abort();
    setDeliveryEstimate(null);
    setDeliveryLoading(false);
    setDeliveryError('');
  };

  const checkDeliveryEstimate = async (event) => {
    event?.preventDefault();
    const pincode = deliveryPincode.trim();
    if (!PINCODE_REGEX.test(pincode)) {
      setDeliveryError('Enter a valid 6 digit Indian pincode.');
      return;
    }

    resetDeliveryEstimate();
    const request = new AbortController();
    deliveryRequestRef.current = request;
    setDeliveryLoading(true);
    try {
      const { data } = await api.get(`/marketplace/${product._id}/delivery-estimate`, {
        params: { pincode, variantId: purchaseVariantId || undefined },
        signal: request.signal,
      });
      if (request.signal.aborted) return;
      setDeliveryEstimate(data.estimate);
      saveStoredPincode(pincode);
    } catch (error) {
      if (!request.signal.aborted) setDeliveryError(error.response?.data?.message || 'Delivery details are unavailable right now.');
    } finally {
      if (!request.signal.aborted) {
        deliveryRequestRef.current = null;
        setDeliveryLoading(false);
      }
    }
  };

  const scrollToReviews = () => {
    reviewsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const renderDescription = () => (
    <div className="prose prose-sm max-w-none text-[var(--text-secondary)] dark:prose-invert">
      {toSafeDescriptionText(displayDescription) ? (
        <p className="whitespace-pre-line">{toSafeDescriptionText(displayDescription)}</p>
      ) : (
        <p>No product description has been added yet.</p>
      )}
    </div>
  );

  const renderReviews = () => {
    const total = computedRatingSummary.total || reviews.length;
    const average = computedRatingSummary.average || 0;
    const sortToggle = (
      <div className="inline-flex rounded-full border border-[var(--border-color)] p-0.5 text-xs">
        <button
          type="button"
          onClick={() => { setReviewPage(1); setReviewSort('top'); }}
          className={`rounded-full px-3 py-1 font-semibold transition-colors ${reviewSort === 'top' ? 'bg-violet-600 text-white' : 'text-[var(--text-secondary)]'}`}
        >
          Highest rated
        </button>
        <button
          type="button"
          onClick={() => { setReviewPage(1); setReviewSort('recent'); }}
          className={`rounded-full px-3 py-1 font-semibold transition-colors ${reviewSort === 'recent' ? 'bg-violet-600 text-white' : 'text-[var(--text-secondary)]'}`}
        >
          Most recent
        </button>
      </div>
    );

    return (
      <div className="space-y-8">
        <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
          <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-5">
            <h3 className="text-xl font-bold text-[var(--text-primary)]">Rating breakdown</h3>
            <div className="mt-2 flex items-center gap-2">
              <StarRating value={average} size={18} />
              <span className="font-semibold text-[var(--text-primary)]">{average.toFixed(1)} out of 5</span>
            </div>
            <p className="mt-2 text-sm text-[var(--text-muted)]">{total.toLocaleString('en-IN')} customer ratings</p>
            <div className="mt-4 space-y-2">
              {[5, 4, 3, 2, 1].map((star) => {
                const count = Number(computedRatingSummary.distribution[star] || 0);
                const percent = total > 0 ? Math.round((count / total) * 100) : 0;
                const isSelected = activeReviewRating === star;
                return (
                  <button
                    key={star}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => { setReviewPage(1); setActiveReviewRating(isSelected ? null : star); }}
                    className={`grid w-full grid-cols-[42px_1fr_42px] items-center gap-2 rounded-lg px-1 py-1 text-left text-sm transition-colors ${
                      isSelected
                        ? 'bg-amber-50 text-amber-700 dark:bg-amber-900/20 dark:text-amber-200'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)]'
                    }`}
                    title={`Filter to ${star}-star reviews`}
                  >
                    <span className={isSelected ? 'font-semibold' : 'text-blue-600 dark:text-blue-300'}>{star} star</span>
                    <div className="h-5 overflow-hidden rounded border border-[var(--border-color)] bg-[var(--bg-secondary)]">
                      <div className="h-full bg-amber-500" style={{ width: `${percent}%` }} />
                    </div>
                    <span className={isSelected ? 'text-right font-semibold' : 'text-right text-blue-600 dark:text-blue-300'}>{percent}%</span>
                  </button>
                );
              })}
            </div>
            {activeReviewRating && (
              <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-900/20 dark:text-amber-100">
                <span>Rating filter · {activeReviewRating} stars</span>
                <button
                  type="button"
                  onClick={() => { setReviewPage(1); setActiveReviewRating(null); }}
                  className="font-semibold text-amber-700 hover:text-amber-900 dark:text-amber-200 dark:hover:text-white"
                >
                  Clear
                </button>
              </div>
            )}
          </div>

          <div className="space-y-4">
            {reviewImages.length > 0 && (
              <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-5">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-lg font-bold text-[var(--text-primary)]">Reviews with images</h3>
                  <button type="button" onClick={() => { setReviewPhotoIndex(0); buyerPhotosDialogRef.current?.showModal(); }} className="text-xs font-semibold text-violet-600 dark:text-violet-300">See all photos</button>
                </div>
                <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                  {reviewImages.map((image, index) => (
                    <button
                      key={`${image}-${index}`}
                      type="button"
                      onClick={() => { setReviewPhotoIndex(index); buyerPhotosDialogRef.current?.showModal(); }}
                      aria-label={`Open buyer photo ${index + 1}`}
                      className="h-24 w-24 shrink-0 overflow-hidden rounded-xl border border-[var(--border-color)]"
                    >
                      <img src={image} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-4">
          <label className="text-sm font-medium text-[var(--text-primary)]">
            Review filter
            <select value={reviewFilter} onChange={event => { setReviewPage(1); setReviewFilter(event.target.value); }} className="ml-2 rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)] px-2 py-2">
              <option value="all">All reviews</option>
              <option value="photos">With photos</option>
              <option value="critical">Critical reviews</option>
              <option value="seller-reply">Seller replied</option>
            </select>
          </label>
          {hasNativeVariantListings && (
            <label className="flex items-center gap-2 py-2 text-sm text-[var(--text-primary)]">
              <input type="checkbox" checked={reviewVariantOnly} onChange={event => { setReviewPage(1); setReviewVariantOnly(event.target.checked); }} />
              This variant only
            </label>
          )}
          {sortToggle}
        </div>
        {reviewUrl && !currentReviewResults ? <p role="status" className="text-sm">Loading reviews…</p> : currentReviewResults?.error ? (
          <div role="alert" className="text-sm">
            Reviews could not be loaded. <button type="button" className="underline" onClick={() => setReviewRetry(value => value + 1)}>Try again</button>
          </div>
        ) : (topReviews.length > 0 || visibleReviews.length === 0) && (
          <ReviewList title="Product reviews" reviews={topReviews} emptyText={reviewUrl ? 'No reviews match these filters.' : 'No reviews yet. Buyers can review this product after purchase.'} />
        )}
        {(reviewPage > 1 || (reviewUrl ? currentReviewResults?.more : moreReviews)) && (
          <nav aria-label="Review pages" className="flex items-center justify-between gap-2 text-sm">
            <button type="button" className="min-h-11 px-2 disabled:opacity-40" disabled={reviewPage === 1}
              onClick={() => setReviewPage(page => page - 1)}>Previous</button>
            <span aria-live="polite">Page {reviewPage}</span>
            <button type="button" className="min-h-11 px-2 disabled:opacity-40"
              disabled={reviewUrl ? !currentReviewResults?.more : !moreReviews}
              onClick={() => setReviewPage(page => page + 1)}>Next</button>
          </nav>
        )}
        {internationalReviews.length > 0 && (
          <ReviewList title="Top reviews from other countries" reviews={internationalReviews} />
        )}
      </div>
    );
  };

  return (
    <div className={`min-h-screen bg-[var(--bg-primary)] pb-24 lg:pb-8 ${isMarketplacePurchase ? 'pdp-on-platform' : ''} ${isPhysicalPdp ? 'physical-pdp' : ''}`}>
      <div className="pdp-container mx-auto max-w-[1200px] px-3 py-4 sm:px-4 sm:py-6">
        {debugLayout && (
          <p className="pdp-layout-key">Layout guides · Gallery / Product / Buy box / Details</p>
        )}
        <nav className="mb-5 flex flex-wrap items-center gap-1.5 text-xs text-[var(--text-muted)]">
          <Link to="/marketplace" className="hover:text-violet-500">Marketplace</Link>
          {(product.category || []).slice(0, 2).map((cat) => (
            <React.Fragment key={cat}>
              <span>/</span>
              {cat.length <= 80 && !cat.includes(',')
                ? <Link to={'/marketplace?' + new URLSearchParams({ category: cat })}>{cat}</Link>
                : <span>{cat}</span>}
            </React.Fragment>
          ))}
          <span>/</span>
          <span className="max-w-[200px] truncate text-[var(--text-secondary)]">{product.title}</span>
        </nav>

        <SponsoredProducts placement="pdp_banner" cards={sponsored}/>
        <div className={`pdp-layout mb-10 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_320px] lg:gap-8${debugLayout ? ' pdp-layout-debug' : ''}`}>
          {/* Gallery */}
          <div className="pdp-gallery space-y-3">
            <div className="pdp-stage relative lg:overflow-visible">
              <button
                ref={mainImageRef}
                hidden={Boolean(selectedVideo)}
                type="button"
                onMouseMove={activeImage ? updateImageZoom : undefined}
                onMouseEnter={activeImage ? updateImageZoom : undefined}
                onMouseLeave={() => setImageZoom(z => ({ ...z, active: false }))}
                onClick={() => activeImage && openImageViewer(activeImg)}
                className="pdp-image-stage group relative aspect-[4/3] w-full overflow-hidden rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-left sm:aspect-square"
                aria-label="Open product image fullscreen"
              >
                {activeImage ? (
                  <>
                    <img src={activeImage} alt={displayTitle} className={`h-full w-full object-cover${canOfferStockAlert ? ' opacity-70' : ''}`} referrerPolicy="no-referrer" />
                    <span className="absolute right-3 top-3 grid h-10 w-10 place-items-center rounded-full border border-white/30 bg-black/45 text-white opacity-90 shadow-lg transition-transform group-hover:scale-105">
                      <FaExpand size={14} />
                    </span>
                    <span className="absolute inset-x-0 bottom-0 hidden bg-gradient-to-t from-black/60 to-transparent px-4 py-3 text-center text-xs font-semibold text-white sm:block">
                      Click to see full view
                    </span>
                    {imageZoom.active && (
                      <span
                        className="pointer-events-none absolute hidden h-[132px] w-[132px] rounded-xl border border-white/70 bg-violet-500/15 shadow-[0_0_0_9999px_rgba(0,0,0,0.05)] lg:block"
                        style={{ left: imageZoom.lensX, top: imageZoom.lensY }}
                      />
                    )}
                  </>
                ) : (
                  <div className="grid h-full w-full place-items-center text-[var(--text-muted)]">
                    <FaShoppingBag size={56} />
                  </div>
                )}
              </button>

              {selectedVideo && (
                <div className="pdp-video-stage">
                  {selectedVideo.type === 'embed' ? (
                    <iframe
                      key={selectedVideo.src}
                      src={selectedVideo.src}
                      title="Product video"
                      allow={SAFE_EMBED_IFRAME_ALLOW}
                      sandbox={SAFE_EMBED_IFRAME_SANDBOX}
                      referrerPolicy={SAFE_EMBED_REFERRER_POLICY}
                      allowFullScreen
                    />
                  ) : (
                    <video key={selectedVideo.src} src={selectedVideo.src} controls playsInline preload="metadata" aria-label="Product video" />
                  )}
                  <a href={selectedVideo.originalUrl} target="_blank" rel="noopener noreferrer">Open video in a new tab</a>
                </div>
              )}

              {!selectedVideo && isPhysicalPdp && selectedVariantImages.length > 1 && (
                <span className="pdp-image-count">{activeImg + 1} / {selectedVariantImages.length}</span>
              )}
              {!selectedVideo && ribbonBadge && (
                <span className="absolute left-3 top-3 z-10 rounded-md bg-amber-500 px-2.5 py-1 text-[11px] font-bold text-white shadow-md">
                  {ribbonBadge}
                </span>
              )}
              {!selectedVideo && canOfferStockAlert && (
                <span className="pdp-gallery-stock">{stockStatus.label}</span>
              )}

              {!selectedVideo && activeImage && imageZoom.active && (
                <div className="pointer-events-none absolute left-[calc(100%+1rem)] top-0 z-40 hidden h-full w-[min(48vw,640px)] overflow-hidden rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] shadow-2xl lg:block">
                  <div
                    className="h-full w-full bg-no-repeat"
                    style={{
                      backgroundImage: `url("${activeImage}")`,
                      backgroundSize: '230%',
                      backgroundPosition: `${imageZoom.x}% ${imageZoom.y}%`,
                    }}
                  />
                </div>
              )}
            </div>
            {(selectedVariantImages.length > 1 || galleryVideos.size > 0) && (
              <div className="pdp-thumbnails flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Product media">
                {selectedVariantImages.map((img, index) => (
                  <button
                    key={img}
                    type="button"
                    onClick={() => {
                      setSelectedVideoSrc('');
                      setActiveImg(index);
                      setImageZoom(z => ({ ...z, active: false }));
                    }}
                    className={`shrink-0 w-16 h-16 rounded-xl overflow-hidden border-2 transition-colors ${!selectedVideo && activeImg === index ? 'border-violet-500' : 'border-[var(--border-color)]'}`}
                    aria-label={`View product image ${index + 1}`}
                    aria-current={!selectedVideo && activeImg === index ? 'true' : undefined}
                  >
                    <img src={img} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                  </button>
                ))}
                {[...galleryVideos.values()].map((video, index) => (
                  <button
                    key={video.src}
                    type="button"
                    onClick={() => {
                      setSelectedVideoSrc(video.src);
                      setImageZoom(zoom => ({ ...zoom, active: false }));
                    }}
                    className="pdp-video-thumb"
                    aria-label={`View product video ${index + 1}`}
                    aria-current={selectedVideo?.src === video.src ? 'true' : undefined}
                  >
                    <FaPlay size={13} aria-hidden="true" />
                    <span>{galleryVideos.size === 1 ? 'Video' : `Video ${index + 1}`}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="pdp-rail">
          {/* Info column */}
          <div className="pdp-info flex flex-col gap-4">
            <div className="flex flex-wrap gap-2">
              {showMakerCard && <span className="rounded-full bg-[var(--bg-secondary)] px-2 py-0.5 text-xs font-semibold text-[var(--text-primary)]">Local &amp; Handmade</span>}
              {extraBadges.map((badge) => (
                <span key={badge} className="px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">{badge}</span>
              ))}
              {product.type === 'digital' && <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-semibold bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300"><FaDownload size={10} />Digital Download</span>}
              {product.type === 'service' && <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-semibold bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300"><FaStore size={10} />Service</span>}
            </div>

            {promoBanner && (
              <div className="px-4 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300 text-sm font-medium">
                {promoBanner}
              </div>
            )}

            <h1 className="pdp-title text-xl sm:text-2xl font-bold text-[var(--text-primary)] leading-snug">{displayTitle}</h1>
            {listingMetadata.brand && (
              <Link to={`/marketplace?${new URLSearchParams({ q: listingMetadata.brand })}`}
                aria-label={`Search marketplace for ${listingMetadata.brand}`}
                className="-mt-2 w-fit text-xs font-semibold text-[var(--text-secondary)] underline underline-offset-4">
                {listingMetadata.brand}
              </Link>
            )}

            {seller?.username && !showSellerCard && (
              <Link to={`/store/${seller.username}`} className="-mt-2 flex w-fit flex-wrap items-center gap-1.5 text-xs text-[var(--text-secondary)] hover:text-violet-500">
                {safeSellerProfileImage ? (
                  <img src={safeSellerProfileImage} alt="" className="h-6 w-6 rounded-full object-cover bg-[var(--bg-secondary)]" referrerPolicy="no-referrer" />
                ) : (
                  <span className="grid h-6 w-6 place-items-center rounded-full bg-[var(--bg-secondary)] text-[var(--text-muted)]">
                    <FaUserCircle size={14} />
                  </span>
                )}
                <span className="font-medium">Visit the {sellerShopName} Store</span>
                {seller.isVerified && <MdVerified size={13} className="shrink-0 text-blue-500" />}
                <SellerBadge size="xs" withLabel />
                {!isPhysicalPdp && sellerAverageRating > 0 && <StarRating value={sellerAverageRating} size={11} className="shrink-0" />}
              </Link>
            )}

            {product.reviewCount > 0 && (
              <button type="button" onClick={scrollToReviews} className="w-fit">
                <StarRating value={product.averageRating} count={product.reviewCount} size={14} />
              </button>
            )}

            <div className="pdp-price border-t border-[var(--border-color)] pt-4">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                {displayedAsFree ? (
                  <span className="text-2xl sm:text-3xl font-bold text-green-600 dark:text-green-400">Free</span>
                ) : (
                  <>
                    <span className="text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">{formatPrice(displayPrice)}</span>
                    {displayCompareAtPrice > displayPrice && (
                      <>
                        <span className="text-lg text-[var(--text-muted)] line-through">{formatPrice(displayCompareAtPrice)}</span>
                        <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-red-100 text-red-600 dark:bg-red-900/40 dark:text-red-400">{discount}% off</span>
                      </>
                    )}
                  </>
                )}
              </div>
              {!displayedAsFree && <p className="mt-1 text-[11px] text-[var(--text-muted)]">Inclusive of all taxes</p>}
              {isPhysicalPdp && !displayedAsFree && discount > 0 && (
                <details className="mt-2 text-xs text-[var(--text-secondary)]">
                  <summary className="cursor-pointer">How this price is shown</summary>
                  <p className="mt-2">The current item price is {formatPrice(displayPrice)}, a saving of {formatPrice(displayCompareAtPrice - displayPrice)} off the listed MRP.</p>
                </details>
              )}
              {isPhysicalPdp && !selectedVariant && !product.variantListings?.length && (
                <details key={product._id} className="pdp-history" onToggle={event => setPriceHistoryOpen(event.currentTarget.open)}>
                  <summary>Price history</summary>
                  {priceHistoryOpen && (
                    <React.Suspense fallback={<p role="status">Loading price history…</p>}>
                      <ProductPriceHistory key={product._id} productId={product._id} />
                    </React.Suspense>
                  )}
                </details>
              )}
            </div>

            {!isPhysicalPdp && highlights.length > 0 && (
              <div>
                <h2 className="mb-2 text-sm font-bold text-[var(--text-primary)]">About this item</h2>
                <ul className="space-y-1.5">
                  {highlights.map((point, index) => (
                    <li key={index} className="flex gap-2 text-sm leading-6 text-[var(--text-secondary)]">
                      <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-[var(--text-muted)]" />
                      {point}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {variantCombinations.length > 0 && (
              <div className="border-t border-[var(--border-color)] pt-4">
                <p className="text-sm font-bold text-[var(--text-primary)]">Choose option</p>
                <div className="pdp-variants mt-2 flex gap-2 overflow-x-auto pb-1">
                  {variantCombinations.map((variant) => {
                    const label = variant.title || Object.values(variant.values || {}).filter(Boolean).join(' / ') || 'Variant';
                    const cover = getSafeImageUrl(variant.images?.[0]);
                    const isSelected = selectedVariant?.id === variant.id;
                    return (
                      <button
                        key={variant.id}
                        type="button"
                        onClick={() => {
                          chooseVariant(variant.id);
                          setSelectedVideoSrc('');
                          resetDeliveryEstimate();
                          setActiveImg(hasNativeVariantListings ? 0 : (Number.isInteger(variant.imageIndex) ? variant.imageIndex : 0));
                          setImageZoom((zoom) => ({ ...zoom, active: false }));
                        }}
                        className={`flex min-w-[5.5rem] max-w-28 shrink-0 items-center gap-2 rounded-lg border p-1.5 text-left transition-colors ${isSelected ? 'border-violet-500 bg-violet-50 dark:bg-violet-950/30' : 'border-[var(--border-color)] hover:border-violet-300'}`}
                        aria-pressed={isSelected}
                      >
                        {cover ? <img src={cover} alt="" className="h-10 w-10 shrink-0 rounded object-cover" referrerPolicy="no-referrer" /> : <span className="grid h-10 w-10 shrink-0 place-items-center rounded bg-[var(--bg-secondary)] text-[10px] text-[var(--text-muted)]">Option</span>}
                        <span className={`min-w-0 truncate text-xs font-semibold text-[var(--text-primary)] ${isPhysicalPdp && Number(variant.stock) < qtyMin ? 'line-through' : ''}`}>{label}</span>
                        {isPhysicalPdp && hasNativeVariantListings && (
                          <span className="text-xs text-[var(--text-secondary)]">
                            {Number(variant.stock) >= qtyMin ? formatPrice(variant.price) : 'Out of stock'}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
                {selectedVariant?.sku && <p className="mt-2 text-xs text-[var(--text-muted)]">SKU: {selectedVariant.sku}</p>}
              </div>
            )}

          </div>

          {keySpecs.length > 0 && (
            <section className="pdp-key-specs" aria-labelledby="pdp-key-specs-heading">
              <h2 id="pdp-key-specs-heading">Key specifications</h2>
              <dl>
                {keySpecs.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
              </dl>
              <a href="#pdp-product-information">See all specifications</a>
            </section>
          )}

          {/* Buy box */}
          <aside aria-label="Buying options" className="pdp-buy-box h-fit rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-4 sm:p-5 lg:sticky lg:top-4">
            {!isPhysicalPdp && <>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              {displayedAsFree ? (
                <span className="text-2xl font-bold text-green-600 dark:text-green-400">Free</span>
              ) : (
                <>
                  <span className="text-2xl font-bold text-[var(--text-primary)]">{formatPrice(displayPrice)}</span>
                  {displayCompareAtPrice > displayPrice && (
                    <span className="text-sm text-[var(--text-muted)] line-through">{formatPrice(displayCompareAtPrice)}</span>
                  )}
                </>
              )}
            </div>
            {!displayedAsFree && displayCompareAtPrice > displayPrice && (
              <p className="mt-0.5 text-xs font-semibold text-green-600 dark:text-green-400">
                You save {formatPrice(displayCompareAtPrice - displayPrice)} ({discount}%)
              </p>
            )}
            </>}

            {showSellerCard && (
              <PdpSellerCard seller={seller} shopName={sellerShopName} maker={showMakerCard}
                listingSales={product.stats?.sales} listingType={product.type} />
            )}
            <div className="mt-3 space-y-2 border-t border-[var(--border-color)] pt-3 text-sm">
              <p className={`font-semibold ${stockToneClass}`}>
                {stockStatus.tone === 'amber' && <FaExclamationCircle size={11} className="mr-1 inline" />}
                {stockStatus.label}
              </p>

              {typeFacts.length > 0 && (
                <dl className="pdp-type-facts" aria-label={isDigitalPdp ? 'Download details' : 'Service details'}>
                  {typeFacts.map(([label, value]) => (
                    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
                  ))}
                </dl>
              )}

              {product.type === 'physical' && (
                <>
                  <dl className="pdp-delivery-terms">
                    {shippingRegion && <div><dt>Seller’s shipping region</dt><dd>{shippingRegion}</dd></div>}
                    {Number.isFinite(listingTime) && listingTime > 0 && <div><dt>Seller’s time estimate</dt><dd>{listingTime} {listingTime === 1 ? 'day' : 'days'}</dd></div>}
                    {Number.isFinite(shippingFee) && shippingFee >= 0 && <div><dt>Listed shipping fee</dt><dd>{formatPrice(shippingFee)}</dd></div>}
                    <div><dt>Standard return window</dt><dd>{returnWindow} days after delivery</dd></div>
                  </dl>
                  <p className="text-xs text-[var(--text-secondary)]">Carrier coverage and arrival dates are unconfirmed.</p>
                  {!deliveryOpen ? (
                    <button
                      type="button"
                      onClick={() => setDeliveryOpen(true)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-violet-600 hover:text-violet-700 dark:text-violet-300"
                    >
                      <FaMapMarkerAlt size={11} /> Check delivery pincode
                    </button>
                  ) : (
                    <form onSubmit={checkDeliveryEstimate} className="space-y-1.5">
                      <div className="relative">
                        <input
                          value={deliveryPincode}
                          onChange={(event) => {
                            setDeliveryPincode(event.target.value.replace(/\D/g, '').slice(0, 6));
                            resetDeliveryEstimate();
                          }}
                          placeholder="Enter pin code"
                          aria-label="Delivery PIN code"
                          inputMode="numeric"
                          className="w-full rounded-full border border-[var(--border-color)] bg-[var(--bg-primary)] px-4 py-2 pr-11 text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-violet-500"
                        />
                        {isValidPincode && (
                          <button
                            type="submit"
                            disabled={deliveryLoading}
                            className="absolute right-1.5 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-full bg-violet-600 text-white hover:bg-violet-700 disabled:opacity-60"
                            aria-label="Check delivery"
                          >
                            {deliveryLoading ? <FaSpinner className="animate-spin" size={11} /> : <FaArrowRight size={11} />}
                          </button>
                        )}
                      </div>
                      {deliveryPincode && !isValidPincode && (
                        <p className="text-xs text-red-500">Enter a valid 6 digit Indian pincode.</p>
                      )}
                      {deliveryError && <p className="text-xs text-red-500">{deliveryError}</p>}
                      {checkedDeliveryEstimate && (
                        <p role="status" className="text-xs text-[var(--text-secondary)]">
                          {checkedDeliveryEstimate.stockAvailable === false
                            ? 'The seller does not have enough stock for the minimum order.'
                            : checkedDeliveryEstimate.serviceability === 'unavailable'
                              ? 'This option is unavailable for that PIN code. Check another address.'
                              : checkedDeliveryEstimate.serviceability === 'district_required'
                                ? 'This PIN code covers multiple states. Confirm your district at checkout.'
                                : checkedDeliveryEstimate.serviceability === 'eligible'
                                  ? 'The seller covers this PIN code. Delivery is checked again at checkout.'
                                  : 'PIN code recognized. Carrier coverage is unconfirmed.'}
                        </p>
                      )}
                    </form>
                  )}
                </>
              )}
            </div>

            {isPhysicalPdp && !purchaseUnavailable && (
              <div className="mt-4 flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--text-secondary)]">Quantity{qtyMin > 1 && ' (minimum ' + qtyMin + ')'}</span>
                <QuantityStepper min={qtyMin} value={qty} onChange={value => { setCouponQuote(null); setQty(value); }} max={qtyMax} />
              </div>
            )}

            {showDeliveryTotal && (
              <dl className="pdp-landed">
                <div><dt>Items</dt><dd>{formatPrice(itemSubtotal)}</dd></div>
                <div><dt>Listed shipping fee</dt><dd>{formatPrice(shippingFee)}</dd></div>
                <div><dt>Estimated total before checkout adjustments</dt><dd>{formatPrice(itemSubtotal + shippingFee)}</dd></div>
              </dl>
            )}
            {isPhysicalPdp && !variantCheckoutUnavailable && stockStatus.tone !== 'red' && (product.currency || 'INR') === 'INR' && (
              <details className="pdp-coupon">
                <summary>Check a coupon</summary>
                <p>Check a code for the selected item and quantity. Checkout verifies it again against your cart.</p>
                {user ? (
                  <>
                    <CouponInput
                      key={couponSelectionKey}
                      cartItems={[{ productId: product._id, variantId: purchaseVariantId || undefined, qty }]}
                      appliedCoupon={currentCoupon}
                      buttonLabel="Check"
                      onApply={coupon => setCouponQuote({ key: couponSelectionKey, coupon })}
                      onRemove={() => setCouponQuote(null)}
                    />
                    {currentCoupon && (
                      <dl className="pdp-landed" aria-label="Coupon estimate" aria-live="polite">
                        <div><dt>Item subtotal</dt><dd>{formatPrice(currentCoupon.eligibleSubtotal)}</dd></div>
                        <div><dt>{currentCoupon.source} coupon discount</dt><dd>{formatPrice(currentCoupon.discount)}</dd></div>
                        <div><dt>Estimated items total</dt><dd>{formatPrice(Math.max(0, currentCoupon.eligibleSubtotal - currentCoupon.discount))}</dd></div>
                      </dl>
                    )}
                  </>
                ) : <button type="button" className="underline underline-offset-4" onClick={signInForSelection}>Sign in to check a code</button>}
              </details>
            )}
            {variantCheckoutUnavailable && <p className="mt-3 text-sm text-[var(--text-secondary)]">Online checkout is currently unavailable for this product’s variants.</p>}
            {cartError && (
              <div className="mt-3 space-y-1.5">
                <p role="alert" className="text-sm text-red-600 dark:text-red-400">{cartError}</p>
                {cartNeedsReview && (
                  <button
                    type="button"
                    onClick={reviewLatestOptions}
                    className="inline-flex min-h-9 items-center rounded-lg border border-[var(--border-color)] px-3 py-1.5 text-xs font-semibold text-violet-600 transition-colors hover:border-violet-400 hover:bg-violet-50 focus:outline-none focus:ring-2 focus:ring-violet-500 dark:text-violet-400 dark:hover:bg-violet-900/20"
                  >
                    Review latest options
                  </button>
                )}
              </div>
            )}
            <div className="mt-4 space-y-2">
              {product.type === 'external' ? (
                <button
                  onClick={handleExternalClick}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-orange-500 py-3 text-sm font-semibold text-white transition-colors hover:bg-orange-600"
                >
                  <FaExternalLinkAlt size={12} /> Buy on {product.external?.platform || 'External Store'}
                </button>
              ) : canOfferStockAlert ? (
                <BackInStockAlert key={JSON.stringify([product._id, purchaseVariantId, stockAlertSignedIn])}
                  productId={product._id} variantId={purchaseVariantId} signedIn={stockAlertSignedIn} onSignIn={signInForSelection} />
              ) : (
                <>
                  <button
                    onClick={addToCart}
                    disabled={cartAdding || purchaseUnavailable}
                    className="pdp-cart-action flex w-full items-center justify-center gap-2 rounded-xl border-2 border-violet-500 py-3 text-sm font-semibold text-violet-600 transition-colors hover:bg-violet-50 disabled:opacity-50 dark:text-violet-400 dark:hover:bg-violet-900/20"
                  >
                    <FaShoppingCart size={13} /> {cartAdding ? 'Adding...' : 'Add to Cart'}
                  </button>
                  <button
                    onClick={buyNow}
                    disabled={cartAdding || purchaseUnavailable}
                    className="pdp-buy-action flex w-full items-center justify-center gap-2 rounded-xl bg-violet-600 py-3 text-sm font-semibold text-white transition-colors hover:bg-violet-700 disabled:opacity-50"
                  >
                    <FaBolt size={12} /> {primaryActionLabel}
                  </button>
                </>
              )}
              <button
                type="button" disabled={wishlist.busy} aria-pressed={Boolean(wishlist.saved)}
                onClick={wishlist.signedIn ? wishlist.toggle : signInForSelection}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--border-color)] py-2.5 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:border-red-300 hover:text-red-500"
              >
                {wishlist.saved ? <FaHeart size={12} className="text-red-500" /> : <FaRegHeart size={12} />}
                {wishlist.busy ? 'Checking wishlist…' : wishlist.error ? 'Check wishlist again' :
                  wishlist.saved ? 'Saved to wish list' : 'Add to Wish List'}
              </button>
            </div>

            {wishlist.error && <p role="alert" className="mt-2 text-sm">{wishlist.error}</p>}

            {seller?.username && (
              <div className="mt-4 space-y-1 border-t border-[var(--border-color)] pt-4 text-xs text-[var(--text-secondary)]">
                {!showSellerCard && <p>
                  {product.type === 'physical' ? 'Ships from & sold by' : product.type === 'service' ? 'Provided by' : product.type === 'external' ? 'Sold on' : 'Delivered by'}{' '}
                  <Link to={`/store/${seller.username}`} className="font-semibold text-violet-600 hover:text-violet-500">
                    {seller.name || seller.username}
                  </Link>
                  {seller.isVerified && <MdVerified size={12} className="ml-1 inline text-blue-500" />}
                </p>}
                <p className="flex items-center gap-1.5 text-[var(--text-muted)]">
                  <FaLock size={9} /> Secure transaction
                </p>
              </div>
            )}

            <div className="mt-4 flex items-center gap-2 border-t border-[var(--border-color)] pt-4">
              <button
                onClick={copyLink}
                className="flex items-center gap-1.5 rounded-full border border-[var(--border-color)] px-2.5 py-1.5 text-[11px] text-[var(--text-muted)] transition-colors hover:border-violet-300 hover:text-violet-500"
              >
                <FaShareAlt size={10} /> {copied ? 'Copied' : 'Share'}
              </button>
              <a
                href={`https://api.whatsapp.com/send?text=${encodeURIComponent(`${displayTitle} - ${formatPrice(displayPrice)} | ${window.location.href}`)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1 rounded-full border border-[var(--border-color)] px-2.5 py-1.5 text-[11px] text-green-600 transition-colors hover:border-green-400 hover:bg-green-50 dark:text-green-400 dark:hover:bg-green-900/20"
                title="Share on WhatsApp"
              >
                <FaWhatsapp size={11} />
              </a>
              <a
                href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(`${displayTitle} - Check it out on Lekhon`)}&url=${encodeURIComponent(window.location.href)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1 rounded-full border border-[var(--border-color)] px-2.5 py-1.5 text-[11px] text-sky-500 transition-colors hover:border-sky-400 hover:bg-sky-50 dark:hover:bg-sky-900/20"
                title="Share on Twitter/X"
              >
                <FaXTwitter size={10} />
              </a>
            </div>
            <ProductReport key={JSON.stringify([product._id, purchaseVariantId, user?._id])}
              productId={product._id} variantId={purchaseVariantId} label={displayTitle}
              signedIn={stockAlertSignedIn} onSignIn={signInForSelection} />
          </aside>
          </div>
        </div>

        {isPhysicalPdp && (
          <FrequentlyBoughtTogether
            key={product._id}
            current={{
              productId: product._id,
              variantId: purchaseVariantId,
              currency: product.currency,
              price: displayedAsFree ? 0 : displayPrice,
              qty: Math.max(qty, product.physical?.minimumOrderQuantity || 1),
              available: !variantCheckoutUnavailable && stockStatus.tone !== 'red',
            }}
            signedIn={Boolean(user)}
            onSignIn={signInForSelection}
            onCartAdded={() => setCartOpen(true)}
          />
        )}

        {related.length > 0 && <ComparisonSection current={{ ...product, thumbnail: product.thumbnail || productImages[0] }} items={related} />}

        <div className={`pdp-details space-y-8 mb-10${debugLayout ? ' pdp-details-debug' : ''}`}>
          {isPhysicalPdp && highlights.length > 0 && (
            <Section title="Highlights">
              <ul className="list-disc space-y-1 pl-5 text-sm leading-6 text-[var(--text-secondary)]">
                {highlights.map((point, index) => <li key={index}>{point}</li>)}
              </ul>
            </Section>
          )}
          <Section title="Product description" icon={FaInfoCircle}>
            {renderDescription()}
          </Section>

          {aPlusModules.length > 0 && (
            <Section title={isPhysicalPdp ? 'From the seller' : 'From the brand'}>
              {isPhysicalPdp && sellerShopName && <p className="mb-4 text-sm text-[var(--text-secondary)]">Content by {sellerShopName}</p>}
              <div className="space-y-6">
                {aPlusModules.map((module, index) => renderAPlusModule(module, index, productImages))}
              </div>
            </Section>
          )}

          <Section id="pdp-product-information" title="Product information" icon={FaClipboardList}>
            {isPhysicalPdp && (technicalRows.length > 0 || additionalRows.length > 0) ? (
              <div className="pdp-spec-groups">
                {specificationGroups.filter(group => group.rows.length).map((group, index) => (
                  <details key={group.title} open={index === 0}>
                    <summary>{group.title}</summary>
                    <InfoTable rows={group.rows} />
                  </details>
                ))}
              </div>
            ) : (technicalRows.length > 0 || additionalRows.length > 0) ? (
              <div className={`grid gap-6 ${technicalRows.length > 0 && additionalRows.length > 0 ? 'lg:grid-cols-2' : ''}`}>
                {technicalRows.length > 0 && <InfoTable title="Technical details" rows={technicalRows} />}
                {additionalRows.length > 0 && <InfoTable title="Additional information" rows={additionalRows} />}
              </div>
            ) : (
              <p className="text-sm text-[var(--text-muted)]">No additional product information has been added yet.</p>
            )}

            {product.type === 'service' && (product.service?.includes?.length > 0 || product.service?.excludes?.length > 0) && (
              <div className="mt-6 grid gap-4 sm:grid-cols-2">
                {product.service?.includes?.length > 0 && (
                  <div className="p-4 rounded-2xl bg-green-50 dark:bg-green-900/10 border border-green-200 dark:border-green-900">
                    <h3 className="font-semibold text-green-700 dark:text-green-400 mb-2 text-sm">Included</h3>
                    <ul className="space-y-1">
                      {product.service.includes.map((item, index) => (
                        <li key={index} className="text-sm text-[var(--text-secondary)] flex items-center gap-1.5">
                          <FaCheckCircle size={11} className="text-green-500 shrink-0" />{item}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {product.service?.excludes?.length > 0 && (
                  <div className="p-4 rounded-2xl bg-red-50 dark:bg-red-900/10 border border-red-200 dark:border-red-900">
                    <h3 className="font-semibold text-red-600 dark:text-red-400 mb-2 text-sm">Not included</h3>
                    <ul className="space-y-1">
                      {product.service.excludes.map((item, index) => (
                        <li key={index} className="text-sm text-[var(--text-secondary)] flex items-center gap-1.5">
                          <FaExclamationCircle size={11} className="text-red-400 shrink-0" />{item}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </Section>

          {packageContents && (
            <Section title="What’s in the box" icon={FaBoxOpen}>
              <p className="whitespace-pre-line text-sm leading-6 text-[var(--text-secondary)]">{packageContents}</p>
            </Section>
          )}

          {product.warranty && (
            <Section title="Warranty & Support" icon={FaShieldAlt}>
              <p className="text-sm leading-6 text-[var(--text-secondary)]">{product.warranty}</p>
            </Section>
          )}

          <Section title="Return & replacement policy" icon={FaBoxOpen}>
            <div className="space-y-3 text-sm leading-6 text-[var(--text-secondary)]">
              {isPhysicalPdp ? (
                <>
                  <p>Request an eligible return within {returnWindow} days of recorded delivery from your order details.</p>
                  {problemClaimsOnly && <p>This category accepts order-problem claims. Change-of-mind returns are unavailable.</p>}
                  {unopenedChangeOfMindReturns && <p>Change-of-mind returns require the unopened item.</p>}
                  <p>You can report an order problem for review after the standard window.</p>
                </>
              ) : <p>Contact Lekhon support from your order details for help with this purchase.</p>}
              <Link to="/policies/cancellations-returns-refunds" className="underline underline-offset-4">Read the returns and refunds policy</Link>
            </div>
          </Section>

          <Section title="Customer questions & answers" icon={FaQuestionCircle}>
            {faqs.length > 0 ? (
              <div className="space-y-2">
                {faqs.map((faq, index) => (
                  <div key={index} className="overflow-hidden rounded-xl border border-[var(--border-color)]">
                    <button
                      className="w-full flex justify-between items-center px-4 py-3 text-left text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] transition-colors"
                      onClick={() => setActiveFaq(activeFaq === index ? null : index)}
                    >
                      {faq.question}
                      {activeFaq === index ? <FaChevronUp size={12} /> : <FaChevronDown size={12} />}
                    </button>
                    {activeFaq === index && (
                      <div className="px-4 pb-3 text-sm text-[var(--text-secondary)]">{faq.answer}</div>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-[var(--text-muted)]">Buyer questions and seller answers will appear here.</p>
            )}
          </Section>

          <Section title="Customer reviews" icon={FaRegImages} innerRef={reviewsSectionRef}>
            {renderReviews()}
          </Section>
          {(isPhysicalPdp || showSellerCard) && sellerAverageRating > 0 && sellerAverageRating <= 5 && sellerRatingCount > 0 && (
            <Section id="pdp-seller-feedback" title="Seller feedback">
              <div className="flex flex-wrap items-center gap-2 text-sm text-[var(--text-secondary)]">
                <span>{sellerShopName}</span>
                <span aria-hidden="true"><StarRating value={sellerAverageRating} size={14} /></span>
                <span>{sellerAverageRating.toFixed(1)}/5 seller rating ({sellerRatingCount.toLocaleString()})</span>
              </div>
            </Section>
          )}
        </div>

        <RelatedCarousel title={isPhysicalPdp ? 'More in this category' : 'Products related to this item'} items={related} />
        <SponsoredProducts placement="pdp_related" cards={sponsored}/>

        <ProductRail
          title="Your browsing history"
          subtitle="Products you opened recently, kept close for quick comparison."
          products={recentViewedProducts}
          loading={recentLoading}
          emptyText="Open a few products and your recent views will appear here."
          actionLabel="Browse"
        />

        <ProductRail
          title="More from the marketplace"
          subtitle="A broader mix from the marketplace across available product types."
          products={otherProducts}
          loading={othersLoading}
          emptyText="No extra marketplace products are available yet."
          actionLabel="View all"
        />
      </div>

      {/* Sticky mobile action bar */}
      {product.type === 'external' ? (
        <div className="pdp-mobile-actions fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border-color)] bg-[var(--bg-card)] p-3 shadow-[0_-4px_16px_rgba(0,0,0,0.12)] lg:hidden">
          <button
            onClick={handleExternalClick}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-orange-500 py-2.5 text-sm font-semibold text-white"
          >
            <FaExternalLinkAlt size={12} /> Buy on {product.external?.platform || 'External Store'}
          </button>
        </div>
      ) : canOfferStockAlert ? (
        <div className="pdp-mobile-actions fixed inset-x-0 bottom-0 z-30 flex items-center justify-between gap-2 border-t border-[var(--border-color)] bg-[var(--bg-card)] p-3 lg:hidden">
          <span className="text-xs font-semibold text-[var(--text-primary)]">{stockStatus.label}</span>
          <a href="#stock-alert" className="pdp-buy-action rounded-xl px-4 py-2.5 text-xs font-semibold">Stock alert</a>
        </div>
      ) : (
        <div className="pdp-mobile-actions fixed inset-x-0 bottom-0 z-30 flex items-center gap-2 border-t border-[var(--border-color)] bg-[var(--bg-card)] p-3 shadow-[0_-4px_16px_rgba(0,0,0,0.12)] lg:hidden">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold text-[var(--text-primary)]">{displayedAsFree ? 'Free' : formatPrice(displayPrice)}</p>
            <p className={`text-[11px] font-semibold ${stockToneClass}`}>{variantCheckoutUnavailable ? 'Variant checkout unavailable' : stockStatus.label}</p>
          </div>
          <button
            onClick={addToCart}
            disabled={cartAdding || purchaseUnavailable}
            className="pdp-cart-action shrink-0 rounded-xl border-2 border-violet-500 px-2.5 py-2.5 text-xs font-semibold text-violet-600 disabled:opacity-50 min-[400px]:px-4 dark:text-violet-400"
          >
            Add to Cart
          </button>
          <button
            onClick={buyNow}
            disabled={cartAdding || purchaseUnavailable}
            className="pdp-buy-action shrink-0 rounded-xl bg-violet-600 px-2.5 py-2.5 text-xs font-semibold text-white disabled:opacity-50 min-[400px]:px-4"
          >
            {primaryActionLabel}
          </button>
        </div>
      )}

      {reviewImages.length > 0 && (
        <dialog ref={buyerPhotosDialogRef} className="sd-theme pdp-review-photos" aria-labelledby="pdp-review-photo-heading">
          <div className="flex items-center justify-between gap-3">
            <h2 id="pdp-review-photo-heading" className="sd-display text-lg font-semibold" style={{ color: 'var(--sd-text-primary)' }}>Photos from buyers</h2>
            <form method="dialog">
              <button type="submit" className="sd-home-btn-secondary sd-home-btn-xs">Close</button>
            </form>
          </div>
          {reviewImages[reviewPhotoIndex] && (
            <img src={reviewImages[reviewPhotoIndex]} alt={`Buyer photo ${reviewPhotoIndex + 1}`} referrerPolicy="no-referrer" />
          )}
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              className="sd-home-btn-secondary sd-home-btn-xs"
              onClick={() => setReviewPhotoIndex(index => (index + reviewImages.length - 1) % reviewImages.length)}
              disabled={reviewImages.length < 2}
            >
              Previous photo
            </button>
            <span className="text-xs font-medium" style={{ color: 'var(--sd-text-secondary)' }} aria-live="polite">
              {reviewPhotoIndex + 1} / {reviewImages.length}
            </span>
            <button
              type="button"
              className="sd-home-btn-secondary sd-home-btn-xs"
              onClick={() => setReviewPhotoIndex(index => (index + 1) % reviewImages.length)}
              disabled={reviewImages.length < 2}
            >
              Next photo
            </button>
          </div>
        </dialog>
      )}

      {imageViewerOpen && activeImage && (
        <div
          className="sd-theme sd-home-modal-backdrop fixed inset-0 z-[80] flex items-center justify-center p-3 sm:p-5 lg:p-6"
          onClick={(event) => {
            if (event.target === event.currentTarget) setImageViewerOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={displayTitle || 'Product image viewer'}
            className="relative flex h-full w-full flex-col overflow-hidden rounded-2xl border lg:h-[68vh] lg:w-[88vw] lg:max-w-[1600px] lg:flex-row"
            style={{
              background: 'var(--sd-bg-surface)',
              borderColor: 'var(--sd-border-strong)',
              color: 'var(--sd-text-primary)',
            }}
          >
            <button
              type="button"
              onClick={() => setImageViewerOpen(false)}
              className="sd-icon-btn absolute right-4 top-4 z-20"
              style={{
                width: 36,
                height: 36,
                background: 'var(--sd-bg-surface)',
                border: '1px solid var(--sd-border-strong)',
              }}
              aria-label="Close image viewer"
            >
              <FaTimes size={15} />
            </button>

            <div
              className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-3 sm:p-6"
              style={{ background: 'var(--sd-bg-page)' }}
            >
              <button
                type="button"
                onClick={toggleImageViewerZoom}
                onMouseMove={updateViewerZoomFocus}
                onMouseEnter={updateViewerZoomFocus}
                className={`flex h-full min-h-[320px] w-full items-center justify-center overflow-auto ${imageViewerZoomed ? 'cursor-zoom-out' : 'cursor-zoom-in'}`}
                aria-label="Toggle image zoom"
              >
                <img
                  src={activeImage}
                  alt={displayTitle}
                  className={`max-h-full max-w-full object-contain transition-transform ${imageViewerZoomed ? 'scale-[1.85] duration-75 ease-out lg:scale-[3]' : 'scale-100 duration-200'}`}
                  referrerPolicy="no-referrer"
                  style={{ transformOrigin: `${imageViewerZoomFocus.x}% ${imageViewerZoomFocus.y}%` }}
                />
              </button>
            </div>

            <aside
              className="shrink-0 border-t p-4 lg:w-80 lg:border-l lg:border-t-0"
              style={{
                background: 'var(--sd-bg-surface)',
                borderColor: 'var(--sd-border)',
              }}
            >
              <div className="flex items-start gap-3 pr-12 lg:pr-0">
                <div className="min-w-0 flex-1">
                  <p className="sd-display text-base font-semibold leading-snug" style={{ color: 'var(--sd-text-primary)' }}>{displayTitle}</p>
                  <p className="mt-2 text-xs font-medium" style={{ color: 'var(--sd-text-secondary)' }}>
                    Number of Images: {selectedVariantImages.length}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={toggleImageViewerZoomFromControl}
                  className="sd-icon-btn hidden shrink-0 lg:grid"
                  style={{
                    width: 36,
                    height: 36,
                    border: '1px solid var(--sd-border-strong)',
                  }}
                  aria-label="Toggle image zoom"
                >
                  {imageViewerZoomed ? <FaSearchMinus size={13} /> : <FaSearchPlus size={13} />}
                </button>
              </div>

              <div className="mt-4 flex gap-2 overflow-x-auto pb-1 lg:grid lg:max-h-[calc(100vh-16rem)] lg:grid-cols-3 lg:overflow-y-auto lg:overflow-x-hidden lg:pb-0">
                {selectedVariantImages.map((img, index) => (
                  <button
                    key={`${img}-${index}`}
                    type="button"
                    onClick={() => selectViewerImage(index)}
                    className="h-16 w-16 shrink-0 overflow-hidden rounded-lg border-2 transition-colors lg:h-20 lg:w-full"
                    style={{
                      background: 'var(--sd-bg-surface-2)',
                      borderColor: activeImg === index ? 'var(--sd-brand-primary)' : 'var(--sd-border)',
                    }}
                    aria-label={`Open product image ${index + 1}`}
                  >
                    <img src={img} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" />
                  </button>
                ))}
              </div>
            </aside>
          </div>
        </div>
      )}

      <CartDrawer open={cartOpen} onClose={() => setCartOpen(false)} />
    </div>
  );
};

const ReviewList = ({ title, reviews, emptyText }) => (
  <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h3 className="text-lg font-bold text-[var(--text-primary)]">{title}</h3>
    </div>
    {reviews.length === 0 ? (
      <p className="mt-3 text-sm text-[var(--text-muted)]">{emptyText || 'No reviews available.'}</p>
    ) : (
      <div className="mt-4 space-y-5">
        {reviews.map((review) => {
          const safeBuyerProfileImage = getSafeImageUrl(review.buyerId?.profileImage);
          const safeReviewImages = (review.images || []).map(getSafeImageUrl).filter(Boolean);
          return (
          <article key={review._id} className="border-b border-[var(--border-color)] pb-5 last:border-b-0 last:pb-0">
            <div className="flex items-center gap-2">
              {safeBuyerProfileImage ? (
                <img src={safeBuyerProfileImage} alt="" className="w-9 h-9 rounded-full object-cover bg-[var(--bg-secondary)]" referrerPolicy="no-referrer" />
              ) : (
                <span className="grid w-9 h-9 place-items-center rounded-full bg-[var(--bg-secondary)] text-[var(--text-muted)]">
                  <FaUserCircle size={20} />
                </span>
              )}
              <div>
                <p className="text-sm font-medium text-[var(--text-primary)]">{review.buyerId?.name || review.buyerId?.username || 'Customer'}</p>
                {reviewLocation(review) && (
                  <p className="text-[11px] text-[var(--text-muted)]">Reviewed in {reviewLocation(review)}</p>
                )}
              </div>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <StarRating value={review.rating} size={13} />
              {review.title && <span className="text-sm font-semibold text-[var(--text-primary)]">{review.title}</span>}
            </div>
            <div className="mt-1 flex flex-wrap gap-2 text-[11px] text-[var(--text-muted)]">
              <span>Reviewed on {new Date(review.createdAt).toLocaleDateString()}</span>
              {review.variantLabel && <span>Purchased variant · {review.variantLabel}</span>}
              {review.isVerifiedPurchase && (
                <span className="inline-flex items-center gap-1 font-semibold text-amber-600 dark:text-amber-300">
                  <FaCheckCircle size={10} /> Verified purchase
                </span>
              )}
            </div>
            {review.body && <p className="mt-3 text-sm leading-6 text-[var(--text-secondary)]">{review.body}</p>}
            {safeReviewImages.length > 0 && (
              <div className="mt-3 flex gap-2 overflow-x-auto">
                {safeReviewImages.map((image, index) => (
                  <img key={`${image}-${index}`} src={image} alt="" className="h-20 w-20 shrink-0 rounded-lg border border-[var(--border-color)] object-cover" referrerPolicy="no-referrer" />
                ))}
              </div>
            )}
            {review.sellerReply && (
              <div className="mt-3 rounded-xl border-l-2 border-violet-400 bg-[var(--bg-secondary)] px-3 py-2">
                <p className="text-xs font-semibold text-violet-600 dark:text-violet-300">Seller replied:</p>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">{review.sellerReply}</p>
              </div>
            )}
            <div className="mt-3 flex items-center gap-3">
              <button type="button" className="rounded-full border border-[var(--border-color)] px-4 py-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)]">
                Helpful
              </button>
              <button type="button" className="inline-flex items-center gap-1 text-xs text-[var(--text-muted)] hover:text-red-500">
                <FaFlag size={10} /> Report
              </button>
            </div>
          </article>
          );
        })}
      </div>
    )}
  </div>
);

export default ProductDetail;
