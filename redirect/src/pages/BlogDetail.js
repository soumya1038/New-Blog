import PostVideos from '../components/PostVideos';
import BlogFeedback from '../components/BlogFeedback';
import React, { useState, useEffect, useContext, useMemo, useRef } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../context/ThemeContext';
import ReadingProgressBar from '../components/ReadingProgressBar';
import { AuthContext } from '../context/AuthContext';
import api from '../services/api';
import socketService from '../services/socket';
import SafeMarkdown from '../components/SafeMarkdown';
import {
  ArrowRight,
  AtSign,
  BadgeCheck,
  BookOpen,
  Bookmark,
  Briefcase,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Eye,
  EyeOff,
  Feather,
  FileText,
  Flag,
  Globe,
  Heart,
  Link2,
  ListFilter,
  Lock,
  Mail,
  MessageCircle,
  MessageSquarePlus,
  MoreVertical,
  Pencil,
  Repeat2,
  Share2,
  Trash2,
  UserCheck,
  UserPlus,
  UserRound,
  UserX,
  Video,
  X,
  Zap,
} from 'lucide-react';
import { BlogDetailSkeleton } from '../components/SkeletonLoader';
import soundNotification from '../utils/soundNotifications';
import { BarLoader, ScaleLoader } from 'react-spinners';
import toast, { Toaster } from 'react-hot-toast';
import Avatar from '../components/Avatar';
import AudioControls from '../components/AudioControls';
import ScrollToTop from '../components/ScrollToTop';
import EnhancedComment from '../components/EnhancedComment';
import StatusViewer from '../components/StatusViewer';
import LivingDotfield from '../components/seller/LivingDotfield';
import ChevronLeftIcon from '../components/icons/ChevronLeftIcon';
import SEOHead from '../components/SEOHead';
import '../components/SellerDashboardLayout.css';
import './Home.css';
import './BlogDetail.css';
import { bumpReplyCount, removeCommentFromReplyMap, updateCommentsById, updateReplyMapById } from '../utils/commentTree';
import TwoFactorVerificationModal from '../components/TwoFactorVerificationModal';
import SensitiveActionAuthModal from '../components/SensitiveActionAuthModal';
import {
  buildSensitiveActionHeaders,
  getTwoFactorRequirement,
  requestAuthenticatedTwoFactorChallenge,
  verifyAuthenticatedTwoFactorChallenge,
} from '../utils/twoFactorFlow';
import {
  getSavedUserKey,
  isSavedContentMeta,
  removeSavedContentMeta,
  saveSavedContentMeta,
} from '../utils/savedItemsStorage';
import { isRegisteredUser, requestLoginRequired } from '../utils/authRequired';
import {
  SAFE_EMBED_IFRAME_ALLOW,
  SAFE_EMBED_IFRAME_SANDBOX,
  SAFE_EMBED_REFERRER_POLICY,
  getSafeHttpUrl,
  getSafeDirectVideoUrl,
  getSafeImageUrl,
  getSafeVideoRenderInfo,
} from '../utils/safeMediaUrls';

const compactCount = (value = 0) => {
  const count = Number(value || 0);
  return new Intl.NumberFormat('en-US', {
    notation: count >= 1000 ? 'compact' : 'standard',
    maximumFractionDigits: 1,
  }).format(count);
};

const estimateReadTime = (content = '') => {
  const wordCount = String(content).trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(wordCount / 220));
};

const stripInlineMarkdown = (value = '') =>
  String(value)
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_`~>#-]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const hashString = (value = '') => {
  const text = String(value || '');
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) {
    hash = ((hash << 5) - hash) + text.charCodeAt(index);
    hash |= 0;
  }
  return Math.abs(hash);
};

const getAuthorFirstName = (name = '') => String(name || 'Author').trim().split(/\s+/)[0] || 'Author';

const getMarketplaceProductKey = (product) =>
  `product:${product?._id || product?.id || product?.slug || product?.title || ''}`;

const getExternalProductKey = (link, index) =>
  `external:${link?.url || link?.title || index}`;

const formatProductPrice = (product) => {
  if (product?.isFree) return 'Free';
  if (product?.price === undefined || product?.price === null) return 'Marketplace product';
  const currency = product.currency || 'INR';
  return `${currency} ${Number(product.price).toLocaleString('en-IN')}`;
};

const clampPercent = (value, fallback) => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.max(4, Math.min(96, numeric));
};

const normalizeBlogImages = (blog) => {
  const seen = new Set();
  return [blog?.coverImage, ...(Array.isArray(blog?.galleryImages) ? blog.galleryImages : [])]
    .map((url) => String(url || '').trim())
    .filter(Boolean)
    .filter((url) => {
      if (seen.has(url)) return false;
      seen.add(url);
      return true;
    });
};

const normalizeVideoUrls = (blog) => {
  const seen = new Set();
  return (Array.isArray(blog?.videoUrls) ? blog.videoUrls : [])
    .map((url) => String(url || '').trim())
    .filter(Boolean)
    .filter((url) => {
      if (seen.has(url)) return false;
      seen.add(url);
      return true;
    });
};

const isDirectVideoUrl = (url) => Boolean(getSafeDirectVideoUrl(url));

const normalizeBlogGalleryMedia = (blog) => [
  ...normalizeBlogImages(blog).map((src, index) => ({
    id: `image-${index}-${src}`,
    type: 'image',
    src,
  })),
  ...normalizeVideoUrls(blog)
    .map((src, index) => {
      const renderInfo = getSafeVideoRenderInfo(src);
      if (!renderInfo) return null;

      return {
        id: `video-${index}-${renderInfo.src}`,
        type: 'video',
        src: renderInfo.src,
        embedSrc: renderInfo.type === 'embed' ? renderInfo.src : '',
      };
    })
    .filter(Boolean),
];

const normalizeBlogProductTags = (blog) => {
  const productMap = new Map();
  const addProduct = (product) => {
    if (!product || typeof product !== 'object') return;
    const key = getMarketplaceProductKey(product);
    if (!key || key === 'product:' || productMap.has(key)) return;
    productMap.set(key, {
      key,
      source: 'marketplace',
      title: product.title || 'Marketplace product',
      image: product.transparentThumbnail || product.thumbnail || '/image/lekhon_url.png',
      meta: formatProductPrice(product),
      href: `/marketplace/${product.slug || product._id || product.id}`,
      external: false,
    });
  };

  (Array.isArray(blog?.linkedProducts) ? blog.linkedProducts : []).forEach(addProduct);
  addProduct(blog?.linkedProduct);

  const externalTags = (Array.isArray(blog?.externalProductLinks) ? blog.externalProductLinks : [])
    .filter(link => link && typeof link === 'object' && link.url)
    .map((link, index) => {
      const href = getSafeHttpUrl(link.url);
      if (!href) return null;
      return {
        key: getExternalProductKey(link, index),
        source: 'external',
        title: link.title || 'External product',
        image: getSafeHttpUrl(link.thumbnail) || '/image/lekhon_url.png',
        meta: link.priceLabel || link.platform || 'External',
        href,
        external: true,
      };
    })
    .filter(Boolean);

  return [...productMap.values(), ...externalTags];
};

const FALLBACK_PRODUCT_DOT_POSITIONS = [
  { x: 86, y: 34 },
  { x: 86, y: 54 },
  { x: 76, y: 44 },
  { x: 90, y: 68 },
  { x: 70, y: 28 },
  { x: 78, y: 72 },
];

const getRelatedPath = (item) => {
  const idOrSlug = item?.slug || item?._id || '';
  if (item?.contentType === 'article') return `/article/${idOrSlug}`;
  if (item?.contentType === 'short') return `/shorts/${idOrSlug}`;
  return `/blog/${idOrSlug}`;
};

const getRelatedImage = (item) =>
  item?.coverImage || item?.image || item?.featuredImage || item?.galleryImages?.[0] || '/image/article_logo_dark.png';

const getRelatedExcerpt = (item) =>
  stripInlineMarkdown(item?.metaDescription || item?.excerpt || item?.summary || item?.content || '').slice(0, 128);

const getRelatedAuthorName = (item) =>
  item?.author?.fullName || item?.author?.username || item?.authorName || 'Lekhon author';

const getRelatedReadMinutes = (item) =>
  item?.readingTime || item?.readTime || estimateReadTime(item?.content || item?.metaDescription || '');

const getRelatedTypeLabel = (type) => {
  if (type === 'article') return 'Article';
  if (type === 'short') return 'Short';
  return 'Blog';
};

const getRelatedTypeIcon = (type) => {
  if (type === 'article') return Feather;
  if (type === 'short') return Zap;
  return BookOpen;
};

const getRelatedTypeClass = (type) => {
  if (type === 'article' || type === 'short') return type;
  return 'blog';
};

const RelatedContentCard = ({ item, variant = 'split', mobileVariant = '' }) => {
  if (!item) return null;
  const image = getRelatedImage(item);
  const path = getRelatedPath(item);
  const label = getRelatedTypeLabel(item.contentType);
  const TypeIcon = getRelatedTypeIcon(item.contentType);
  const typeClass = getRelatedTypeClass(item.contentType);
  const useTypeLogoMedia = item.contentType === 'blog' || item.contentType === 'short';
  const author = item?.author && typeof item.author === 'object'
    ? item.author
    : { username: getRelatedAuthorName(item) };
  const authorName = getRelatedAuthorName(item);
  const readMinutes = getRelatedReadMinutes(item);
  const tags = (Array.isArray(item.tags) ? item.tags : []).filter(Boolean).slice(0, 3);

  return (
    <Link to={path} className={`article-related-card is-${variant} ${mobileVariant ? `mobile-${mobileVariant}` : ''}`}>
      <span className={`article-related-media ${useTypeLogoMedia ? `is-type-logo is-${typeClass}` : 'is-article-image'}`}>
        {useTypeLogoMedia ? (
          <TypeIcon className="article-related-media-logo" aria-hidden="true" focusable="false" />
        ) : (
          <img src={image} alt="" loading="lazy" />
        )}
      </span>
      <span className="article-related-copy">
        <span className={`article-related-eyebrow article-related-type-icon is-${typeClass}`} aria-label={label} title={label}>
          {item.contentType === 'article' ? (
            <img src="/image/article_logo_light.png" alt="" aria-hidden="true" />
          ) : (
            <TypeIcon aria-hidden="true" focusable="false" />
          )}
        </span>
        {tags.length > 0 && (
          <span className="article-related-tags">
            {tags.map((tag) => <span key={tag}>{tag}</span>)}
          </span>
        )}
        <strong>{item.title || 'Untitled content'}</strong>
        <small>{getRelatedExcerpt(item)}</small>
        <span className="article-related-stats">
          <span><Eye size={13} strokeWidth={1.8} aria-hidden="true" /> {compactCount(item.views || 0)}</span>
          <span><Heart size={13} strokeWidth={1.8} aria-hidden="true" /> {compactCount(item.likeCount || item.likes?.length || 0)}</span>
          <span><MessageCircle size={13} strokeWidth={1.8} aria-hidden="true" /> {compactCount(item.commentCount || 0)}</span>
        </span>
        <span className="article-related-footer">
          <span className="article-related-author-mini">
            <Avatar user={author} size="xs" />
            <span>
              <span className="article-related-author-name">{authorName}</span>
              <small>{readMinutes} min read</small>
            </span>
          </span>
          <span className="article-related-heart">
            <Heart size={13} strokeWidth={1.8} aria-hidden="true" /> {compactCount(item.likeCount || item.likes?.length || 0)}
          </span>
        </span>
      </span>
    </Link>
  );
};

const BlogGalleryDock = ({
  title,
  category,
  mediaItems,
  activeIndex,
  setActiveIndex,
  productTags,
  placements,
}) => {
  const [productListOpen, setProductListOpen] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const touchStartX = useRef(null);
  const activeMedia = mediaItems[activeIndex] || mediaItems[0];
  const hasGallery = mediaItems.length > 1;
  const activeIsVideo = activeMedia?.type === 'video';

  useEffect(() => {
    setProductListOpen(false);
  }, [activeIndex]);

  useEffect(() => {
    if (!hasGallery || isPaused || lightboxOpen) return undefined;
    const interval = window.setInterval(() => {
      setActiveIndex((current) => (current + 1) % mediaItems.length);
    }, 5200);
    return () => window.clearInterval(interval);
  }, [hasGallery, mediaItems.length, isPaused, lightboxOpen, setActiveIndex]);

  useEffect(() => {
    if (!lightboxOpen) return undefined;
    const originalOverflow = document.body.style.overflow;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setLightboxOpen(false);
      if (hasGallery && event.key === 'ArrowRight') {
        setActiveIndex((current) => (current + 1) % mediaItems.length);
      }
      if (hasGallery && event.key === 'ArrowLeft') {
        setActiveIndex((current) => (current - 1 + mediaItems.length) % mediaItems.length);
      }
    };
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = originalOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [hasGallery, mediaItems.length, lightboxOpen, setActiveIndex]);

  const goToMedia = (index) => {
    setIsPaused(false);
    setActiveIndex(index);
  };

  const handleTouchStart = (event) => {
    touchStartX.current = event.touches?.[0]?.clientX ?? null;
    setIsPaused(true);
  };

  const handleTouchEnd = (event) => {
    if (!hasGallery || touchStartX.current === null) return;
    const endX = event.changedTouches?.[0]?.clientX ?? touchStartX.current;
    const deltaX = endX - touchStartX.current;
    touchStartX.current = null;
    if (Math.abs(deltaX) < 42) {
      setIsPaused(false);
      return;
    }
    setActiveIndex((current) => (
      deltaX < 0
        ? (current + 1) % mediaItems.length
        : (current - 1 + mediaItems.length) % mediaItems.length
    ));
    setIsPaused(false);
  };

  const normalizedPlacements = Array.isArray(placements) ? placements : [];
  const activeProductDots = productTags
    .map((tag, index) => {
      const explicitPlacement = normalizedPlacements.find(
        placement => placement.productKey === tag.key
      );
      const useExplicitPlacement = explicitPlacement
        && Number(explicitPlacement.imageIndex || 0) === activeIndex;

      if (explicitPlacement && !useExplicitPlacement && !activeIsVideo) {
        return null;
      }

      const fallback = FALLBACK_PRODUCT_DOT_POSITIONS[index % FALLBACK_PRODUCT_DOT_POSITIONS.length];
      return {
        ...tag,
        x: clampPercent(useExplicitPlacement ? explicitPlacement.x : undefined, fallback.x),
        y: clampPercent(useExplicitPlacement ? explicitPlacement.y : undefined, fallback.y),
      };
    })
    .filter(Boolean);
  const firstTaggedProduct = activeProductDots[0];

  if (!activeMedia) return null;

  const openLightbox = () => {
    setIsPaused(true);
    setLightboxOpen(true);
  };

  const handleVideoKeyDown = (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openLightbox();
    }
  };

  return (
    <>
      <figure className="article-editorial-gallery blog-detail-gallery">
        <div
          className="article-gallery-stage"
          onMouseEnter={() => setIsPaused(true)}
          onMouseLeave={() => setIsPaused(false)}
          onFocus={() => setIsPaused(true)}
          onBlur={() => setIsPaused(false)}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
        >
          {activeIsVideo ? (
            <div
              className="article-gallery-video-button"
              role="button"
              tabIndex={0}
              onClick={openLightbox}
              onKeyDown={handleVideoKeyDown}
              aria-label="Open blog video"
            >
              <span className="article-gallery-video-frame">
                {isDirectVideoUrl(activeMedia.src) ? (
                  <video
                    src={activeMedia.src}
                    muted
                    playsInline
                    preload="metadata"
                  />
                ) : (
                  <iframe
                    src={activeMedia.embedSrc}
                    title={`${title} video ${activeIndex + 1}`}
                    allow={SAFE_EMBED_IFRAME_ALLOW}
                    sandbox={SAFE_EMBED_IFRAME_SANDBOX}
                    referrerPolicy={SAFE_EMBED_REFERRER_POLICY}
                    loading="lazy"
                    allowFullScreen
                  />
                )}
              </span>
            </div>
          ) : (
            <button
              type="button"
              className="article-gallery-image-button"
              onClick={openLightbox}
              aria-label="Open blog image"
            >
              <img src={activeMedia.src} alt={title} />
            </button>
          )}

          {activeProductDots.length > 0 && (
            <div
              className={`blog-product-tag-overlay ${productListOpen ? 'is-open' : ''}`}
              aria-label="Tagged products"
              onClick={(event) => event.stopPropagation()}
            >
              {firstTaggedProduct?.image && (
                <img
                  className="blog-product-tag-preview"
                  src={firstTaggedProduct.image}
                  alt={firstTaggedProduct.title || 'Tagged product'}
                  loading="lazy"
                />
              )}
              <button
                type="button"
                className="blog-product-tag-trigger"
                onClick={(event) => {
                  event.stopPropagation();
                  setIsPaused(true);
                  setProductListOpen((current) => !current);
                }}
                aria-label={`View ${activeProductDots.length} tagged product${activeProductDots.length === 1 ? '' : 's'}`}
                aria-expanded={productListOpen}
              >
                <span>{activeProductDots.length} product{activeProductDots.length === 1 ? '' : 's'}</span>
                {productListOpen ? <ChevronUp size={13} strokeWidth={1.9} aria-hidden="true" /> : <ChevronDown size={13} strokeWidth={1.9} aria-hidden="true" />}
              </button>
              {productListOpen && (
                <div className="blog-product-tag-panel">
                  <div className="blog-product-tag-head">
                    <strong>Tagged products</strong>
                    <small>{activeProductDots.length} item{activeProductDots.length === 1 ? '' : 's'}</small>
                  </div>
                  <div className="blog-product-tag-list">
                    {activeProductDots.map((tag) => (
                      <div className="blog-product-tag-item" key={tag.key}>
                        <img src={tag.image || '/image/lekhon_url.png'} alt="" />
                        <span className="blog-product-tag-copy">
                          <strong>{tag.title}</strong>
                          <small>{tag.meta}</small>
                        </span>
                        {tag.external ? (
                          <a href={tag.href} target="_blank" rel="noopener noreferrer">
                            View <ExternalLink size={12} strokeWidth={1.9} aria-hidden="true" />
                          </a>
                        ) : (
                          <Link to={tag.href}>View</Link>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="article-gallery-controls">
          <div className="article-gallery-dots" aria-label="Blog media carousel">
            {mediaItems.map((media, index) => (
              <button
                key={`${media.id}-${index}`}
                type="button"
                className={`${media.type === 'video' ? 'is-video' : ''} ${activeIndex === index ? 'is-active' : ''}`.trim()}
                onClick={() => goToMedia(index)}
                aria-label={`Show ${media.type} ${index + 1} of ${mediaItems.length}`}
                aria-current={activeIndex === index ? 'true' : undefined}
              >
                {media.type === 'video' && <Video size={14} strokeWidth={1.9} aria-hidden="true" focusable="false" />}
              </button>
            ))}
          </div>
          <span className="article-gallery-counter" aria-label={`Media ${activeIndex + 1} of ${mediaItems.length}`}>
            {activeIndex + 1} / {mediaItems.length}
          </span>
        </div>

        <figcaption className="article-gallery-caption">
          <span>{category} visual gallery</span>
          <small>{hasGallery ? 'Swipe or use the dots to browse.' : activeIsVideo ? 'Video' : 'Cover image'}</small>
        </figcaption>
      </figure>

      {lightboxOpen && (
        <div
          className="article-gallery-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={activeIsVideo ? 'Blog video viewer' : 'Blog image viewer'}
          onClick={() => setLightboxOpen(false)}
        >
          <button
            type="button"
            className="article-gallery-lightbox-close"
            onClick={() => setLightboxOpen(false)}
            aria-label="Close image viewer"
          >
            <X size={18} strokeWidth={1.9} aria-hidden="true" />
          </button>
          <div className="article-gallery-lightbox-inner" onClick={(event) => event.stopPropagation()}>
            {activeIsVideo ? (
              <div className="article-gallery-lightbox-video">
                {isDirectVideoUrl(activeMedia.src) ? (
                  <video src={activeMedia.src} controls playsInline autoPlay />
                ) : (
                  <iframe
                    src={activeMedia.embedSrc}
                    title={`${title} video ${activeIndex + 1}`}
                    allow={SAFE_EMBED_IFRAME_ALLOW}
                    sandbox={SAFE_EMBED_IFRAME_SANDBOX}
                    referrerPolicy={SAFE_EMBED_REFERRER_POLICY}
                    loading="lazy"
                    allowFullScreen
                  />
                )}
              </div>
            ) : (
              <img src={activeMedia.src} alt={title} />
            )}
            {hasGallery && (
              <div className="article-gallery-lightbox-dots">
                {mediaItems.map((media, index) => (
                  <button
                    key={`${media.id}-lightbox-${index}`}
                    type="button"
                    className={`${media.type === 'video' ? 'is-video' : ''} ${activeIndex === index ? 'is-active' : ''}`.trim()}
                    onClick={() => goToMedia(index)}
                    aria-label={`Show ${media.type} ${index + 1}`}
                  >
                    {media.type === 'video' && <Video size={14} strokeWidth={1.9} aria-hidden="true" focusable="false" />}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
};

const BURST_SPARK_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315];

const BurstActionIcon = ({ Icon, size = 20, active = false, burstKey = 0 }) => (
  <span className={`sd-action-burst-wrap${active ? ' is-active' : ''}`}>
    {active && burstKey > 0 && (
      <span className="sd-action-burst-layer" key={`burst-${burstKey}`} aria-hidden="true">
        {BURST_SPARK_ANGLES.map((angle) => (
          <span
            key={angle}
            className="sd-action-spark"
            style={{ '--spark-angle': `${angle}deg` }}
          />
        ))}
      </span>
    )}
    <span
      className={`sd-action-icon-core${active && burstKey > 0 ? ' sd-action-bump-anim' : ''}`}
      key={`core-${active ? burstKey : 'idle'}`}
      style={{ width: size, height: size }}
    >
      <Icon
        size={size}
        strokeWidth={1.85}
        className="sd-action-icon-outline"
        fill="none"
        aria-hidden="true"
      />
      {active && (
        <Icon
          size={size}
          strokeWidth={1.85}
          className={`sd-action-icon-fill${burstKey > 0 ? ' sd-action-fill-anim' : ''}`}
          fill="currentColor"
          aria-hidden="true"
        />
      )}
    </span>
  </span>
);

const BlogDetail = () => {
  const { t } = useTranslation();
  const { id } = useParams();
  const { user } = useContext(AuthContext);
  const navigate = useNavigate();
  const { isDark } = useTheme();
  const [blog, setBlog] = useState(null);
  const [comments, setComments] = useState([]);
  const [newComment, setNewComment] = useState('');
  const [liked, setLiked] = useState(false);
  const [savedBlog, setSavedBlog] = useState(false);
  const [likeBurstKey, setLikeBurstKey] = useState(0);
  const [saveBurstKey, setSaveBurstKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [showShareModal, setShowShareModal] = useState(false);
  const [editLoading, setEditLoading] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [isFollowing, setIsFollowing] = useState(false);
  const [followLoading, setFollowLoading] = useState(false);
  const [activeGalleryIndex, setActiveGalleryIndex] = useState(0);
  const [relatedContent, setRelatedContent] = useState([]);
  const [relatedLoading, setRelatedLoading] = useState(false);
  const [authorContent, setAuthorContent] = useState([]);
  const [authorContentLoading, setAuthorContentLoading] = useState(false);
  const [sortBy, setSortBy] = useState('newest');
  const [showSortMenu, setShowSortMenu] = useState(false);
  const [showAllComments, setShowAllComments] = useState(false);
  const [mobileCardSeed] = useState(() => `${Date.now()}-${Math.random()}`);
  const [replies, setReplies] = useState({});
  const [showReplies, setShowReplies] = useState({});
  const [loadingReplies, setLoadingReplies] = useState({});
  const [deletingComment, setDeletingComment] = useState(null);
  const [editingComment, setEditingComment] = useState(null);
  const [editText, setEditText] = useState('');
  const [showStatusViewer, setShowStatusViewer] = useState(false);
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [feedbackMode, setFeedbackMode] = useState(null);
  const [preferenceRevision, setPreferenceRevision] = useState(0);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [showDescriptionModal, setShowDescriptionModal] = useState(false);
  const [authorAvatarError, setAuthorAvatarError] = useState(false);
  const [overlayAnimKey, setOverlayAnimKey] = useState(0);
  const [twoFactorPrompt, setTwoFactorPrompt] = useState(null);
  const [sensitiveAuthPrompt, setSensitiveAuthPrompt] = useState(false);
  const [progress, setProgress] = useState(0);
  const readerScrollRef = useRef(null);
  const commentsRef = useRef(null);
  const moreMenuRef = useRef(null);
  const backChevronRef = useRef(null);
  const contentId = blog?._id || id;
  const canUseAuthActions = isRegisteredUser(user);
  const requireLogin = (message) => requestLoginRequired({ message });

  useEffect(() => {
    setAuthorAvatarError(false);
  }, [blog?.author?.profileImage]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mql = window.matchMedia('(max-width: 767px)');
    const handleChange = (event) => {
      if (event.matches) {
        setOverlayAnimKey((current) => current + 1);
      }
    };
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', handleChange);
      return () => mql.removeEventListener('change', handleChange);
    }
    if (typeof mql.addListener === 'function') {
      mql.addListener(handleChange);
      return () => mql.removeListener(handleChange);
    }
    return undefined;
  }, []);

  useEffect(() => {
    if (!showMoreMenu) return undefined;
    const handleOutside = (event) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(event.target)) {
        setShowMoreMenu(false);
      }
    };
    const handleEscape = (event) => {
      if (event.key === 'Escape') {
        setShowMoreMenu(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [showMoreMenu]);

  useEffect(() => {
    if (!contentId) return;
    if (!canUseAuthActions) {
      setSavedBlog(false);
      return;
    }
    setSavedBlog(isSavedContentMeta({
      type: 'blog',
      userKey: getSavedUserKey(user),
      id: contentId,
    }));
  }, [canUseAuthActions, contentId, user]);

  useEffect(() => {
    if (!contentId) return;
    const likeCount = Number(blog?.likeCount ?? blog?.likes?.length ?? 0);
    const commentCount = comments.length || Number(blog?.commentCount ?? 0);

    const detail = {
      contentId,
      pathname: window.location.pathname,
      type: 'blog',
      likeCount: Number.isFinite(likeCount) ? likeCount : 0,
      commentCount: Number.isFinite(commentCount) ? commentCount : 0,
      liked,
    };
    window.__lekhonContentStats = detail;
    window.dispatchEvent(new CustomEvent('lekhon:content-stats', { detail }));
  }, [blog?.likeCount, blog?.likes, blog?.commentCount, comments.length, contentId, liked]);

  useEffect(() => {
    const update = () => {
      const reader = readerScrollRef.current;
      if (reader) {
        const scrollHeight = reader.scrollHeight - reader.clientHeight;
        setProgress(scrollHeight > 0 ? (reader.scrollTop / scrollHeight) * 100 : 0);
        return;
      }

      const el = document.documentElement;
      const scrollTop = el.scrollTop || document.body.scrollTop;
      const scrollHeight = el.scrollHeight - el.clientHeight;
      setProgress(scrollHeight > 0 ? (scrollTop / scrollHeight) * 100 : 0);
    };
    const reader = readerScrollRef.current;
    update();
    reader?.addEventListener('scroll', update, { passive: true });
    window.addEventListener('scroll', update, { passive: true });
    return () => {
      reader?.removeEventListener('scroll', update);
      window.removeEventListener('scroll', update);
    };
  }, [contentId, loading]);

  useEffect(() => {
    fetchBlog();
    fetchComments();
  }, [id]);

  useEffect(() => {
    setShowAllComments(false);
    setActiveGalleryIndex(0);
  }, [id]);

  useEffect(() => {
    if (!blog?._id) {
      setRelatedContent([]);
      setAuthorContent([]);
      setRelatedLoading(false);
      setAuthorContentLoading(false);
      return undefined;
    }

    let cancelled = false;
    setRelatedLoading(true);
    api.get(`/blogs/${blog._id}/related?limit=12`)
      .then(({ data }) => {
        if (!cancelled) setRelatedContent(Array.isArray(data.related) ? data.related : []);
      })
      .catch((error) => {
        console.error('Error fetching related blog content:', error);
        if (!cancelled) setRelatedContent([]);
      })
      .finally(() => {
        if (!cancelled) setRelatedLoading(false);
      });

    setAuthorContentLoading(true);
    api.get(`/blogs/${blog._id}/author-content?limit=12`)
      .then(({ data }) => {
        if (!cancelled) setAuthorContent(Array.isArray(data.authorContent) ? data.authorContent : []);
      })
      .catch((error) => {
        console.error('Error fetching author blog content:', error);
        if (!cancelled) setAuthorContent([]);
      })
      .finally(() => {
        if (!cancelled) setAuthorContentLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [blog?._id, user?._id, preferenceRevision]);

  useEffect(() => {
    const handleNewComment = () => {
      fetchComments();
    };

    window.addEventListener('newComment', handleNewComment);

    const socket = socketService.getSocket();
    if (socket) {
      socket.on('comment:new', (data) => {
        if (String(data.blogId) === String(id) || String(data.blogId) === String(blog?._id)) {
          fetchComments();
        }
      });

      socket.on('comment:updated', (data) => {
        if (String(data.blogId) === String(id) || String(data.blogId) === String(blog?._id)) {
          fetchComments();
        }
      });

      socket.on('comment:deleted', (data) => {
        if (String(data.blogId) === String(id) || String(data.blogId) === String(blog?._id)) {
          fetchComments();
        }
      });
    }

    return () => {
      window.removeEventListener('newComment', handleNewComment);
      if (socket) {
        socket.off('comment:new');
        socket.off('comment:updated');
        socket.off('comment:deleted');
      }
    };
  }, [id, blog?._id]);

  const fetchBlog = async () => {
    try {
      const { data } = await api.get(`/blogs/${id}`);
      setBlog(data.blog);
      setLiked(data.blog.likes?.some(like => like._id === user?._id));
      if (typeof data.blog?.author?.isFollowing === 'boolean') {
        setIsFollowing(data.blog.author.isFollowing);
      }

      if (data.redirect?.shouldRedirect && data.redirect?.to) {
        navigate(data.redirect.to, { replace: true });
      }
    } catch (error) {
      console.error('Error fetching blog:', error);
    } finally {
      setLoading(false);
    }
  };

  const checkFollowStatus = async () => {
    if (user && blog?.author?._id && blog.author._id !== user._id) {
      try {
        const { data } = await api.get('/users/profile');
        // following is populated with user objects, extract _id
        const followingIds = data.user.following?.map(f => typeof f === 'object' ? f._id : f) || [];
        setIsFollowing(followingIds.includes(blog.author._id));
      } catch (error) {
        console.error('Error checking follow status:', error);
      }
    }
  };

  useEffect(() => {
    if (blog && user) {
      checkFollowStatus();
    }
  }, [blog?.author?._id, user?._id]);

  const fetchComments = async () => {
    try {
      const { data } = await api.get(`/comments/${contentId}`);
      setComments((data.comments || []).map((comment) => ({
        ...comment,
        replyCount: comment.replyCount || 0
      })));
    } catch (error) {
      console.error('Error fetching comments:', error);
    }
  };

  const fetchReplies = async (commentId, keepOpen = false) => {
    setLoadingReplies(prev => ({ ...prev, [commentId]: true }));
    try {
      const { data } = await api.get(`/comments/${commentId}/replies`);
      setReplies(prev => ({ ...prev, [commentId]: data.replies }));

      if (keepOpen) {
        setShowReplies(prev => ({ ...prev, [commentId]: true }));
      } else {
        setShowReplies(prev => ({ ...prev, [commentId]: !prev[commentId] }));
      }
    } catch (error) {
      console.error('Error fetching replies:', error);
    } finally {
      setLoadingReplies(prev => ({ ...prev, [commentId]: false }));
    }
  };

  const handleLike = async () => {
    if (!canUseAuthActions) {
      requireLogin('Login to like this blog.');
      return;
    }
    try {
      const { data } = await api.post(`/blogs/${contentId}/like`);
      setLiked(data.liked);
      setBlog((current) => ({ ...current, likeCount: data.likeCount }));

      if (data.liked) {
        setLikeBurstKey((current) => current + 1);
        soundNotification.playLikeActionSound();
      }
    } catch (error) {
      console.error('Error liking blog:', error);
    }
  };

  const handleComment = async (e) => {
    e.preventDefault();
    if (!canUseAuthActions) {
      requireLogin('Login to comment on this blog.');
      return;
    }
    try {
      const { data } = await api.post(`/comments/${contentId}`, { content: newComment });
      await fetchComments();
      setNewComment('');
      window.dispatchEvent(new CustomEvent('newComment'));
    } catch (error) {
      console.error('Error posting comment:', error);
    }
  };

  const handleReply = async (parentCommentId, content, replyToUserId) => {
    if (!canUseAuthActions) {
      requireLogin('Login to reply to comments.');
      return;
    }
    try {
      await api.post(`/comments/${contentId}`, {
        content,
        parentComment: parentCommentId,
        replyTo: replyToUserId
      });

      setComments(prev => updateCommentsById(prev, parentCommentId, comment => bumpReplyCount(comment, 1)));
      setReplies(prev => updateReplyMapById(prev, parentCommentId, comment => bumpReplyCount(comment, 1)));

      await fetchReplies(parentCommentId, true);
      window.dispatchEvent(new CustomEvent('newComment'));
    } catch (error) {
      console.error('Error adding reply:', error);
    }
  };

  const handleLikeComment = async (commentId) => {
    if (!canUseAuthActions) {
      requireLogin('Login to react to comments.');
      return;
    }
    try {
      const { data } = await api.post(`/comments/${commentId}/like`);

      setComments(prev => prev.map(comment =>
        comment._id === commentId ? { ...comment, likes: data.likes, dislikes: data.dislikes } : comment
      ));

      setReplies(prev => {
        const newReplies = { ...prev };
        Object.keys(newReplies).forEach(parentId => {
          newReplies[parentId] = newReplies[parentId].map(reply =>
            reply._id === commentId ? { ...reply, likes: data.likes, dislikes: data.dislikes } : reply
          );
        });
        return newReplies;
      });
    } catch (error) {
      console.error('Error liking comment:', error);
    }
  };

  const handleDislikeComment = async (commentId) => {
    if (!canUseAuthActions) {
      requireLogin('Login to react to comments.');
      return;
    }
    try {
      const { data } = await api.post(`/comments/${commentId}/dislike`);

      setComments(prev => prev.map(comment =>
        comment._id === commentId ? { ...comment, likes: data.likes, dislikes: data.dislikes } : comment
      ));

      setReplies(prev => {
        const newReplies = { ...prev };
        Object.keys(newReplies).forEach(parentId => {
          newReplies[parentId] = newReplies[parentId].map(reply =>
            reply._id === commentId ? { ...reply, likes: data.likes, dislikes: data.dislikes } : reply
          );
        });
        return newReplies;
      });
    } catch (error) {
      console.error('Error disliking comment:', error);
    }
  };

  const handleHeartComment = async (commentId) => {
    if (!user || !blog || user._id !== blog.author._id) return;

    try {
      const { data } = await api.post(`/comments/${commentId}/heart`);
      setComments(prev => prev.map(comment =>
        comment._id === commentId ? { ...comment, isHearted: data.isHearted } : comment
      ));
      setReplies(prev => {
        const newReplies = { ...prev };
        Object.keys(newReplies).forEach(parentId => {
          newReplies[parentId] = newReplies[parentId].map(reply =>
            reply._id === commentId ? { ...reply, isHearted: data.isHearted } : reply
          );
        });
        return newReplies;
      });
    } catch (error) {
      console.error('Error hearting comment:', error);
    }
  };

  const handlePinComment = async (commentId) => {
    if (!user || !blog || user._id !== blog.author._id) return;

    try {
      const { data } = await api.post(`/comments/${commentId}/pin`);
      setComments(prev => prev.map(comment =>
        comment._id === commentId ? { ...comment, isPinned: data.isPinned } : comment
      ));
      fetchComments();
    } catch (error) {
      console.error('Error pinning comment:', error);
    }
  };

  const handleDeleteComment = async (commentId) => {
    setDeletingComment(commentId);
    try {
      await api.delete(`/comments/${commentId}`);

      setComments(prev => prev.filter(c => c._id !== commentId));
      setReplies(prev => removeCommentFromReplyMap(prev, commentId));
      window.dispatchEvent(new CustomEvent('newComment'));
    } catch (error) {
      console.error('Error deleting comment:', error);
    } finally {
      setDeletingComment(null);
    }
  };

  const handleEditComment = (commentId, currentText) => {
    setEditingComment(commentId);
    setEditText(currentText);
  };

  const handleSaveEdit = async (commentId) => {
    try {
      const { data } = await api.put(`/comments/${commentId}`, { content: editText });
      setComments(prev => prev.map(comment =>
        comment._id === commentId ? { ...comment, content: data.comment.content } : comment
      ));
      setReplies(prev => {
        const newReplies = { ...prev };
        Object.keys(newReplies).forEach(parentId => {
          newReplies[parentId] = newReplies[parentId].map(reply =>
            reply._id === commentId ? { ...reply, content: data.comment.content } : reply
          );
        });
        return newReplies;
      });
      setEditingComment(null);
      setEditText('');
    } catch (error) {
      console.error('Error editing comment:', error);
    }
  };

  const performDelete = async ({ sensitiveActionToken, twoFactorToken } = {}) => {
    await api.delete(`/blogs/${contentId}`, {
      headers: buildSensitiveActionHeaders({ sensitiveActionToken, twoFactorToken }),
      data: {
        ...(sensitiveActionToken ? { sensitiveActionToken } : {}),
        ...(twoFactorToken ? { twoFactorToken } : {}),
      },
    });
    navigate('/home');
  };

  const handleDelete = async () => {
    if (!['admin', 'coAdmin'].includes(user?.role)) {
      setShowDeleteModal(false);
      setSensitiveAuthPrompt(true);
      return;
    }

    setDeleting(true);
    try {
      await performDelete();
    } catch (error) {
      const requirement = getTwoFactorRequirement(error);
      if (requirement) {
        setTwoFactorPrompt({
          ...requirement,
          onVerified: performDelete,
        });
        return;
      }
      console.error('Error deleting blog:', error);
      alert('Failed to delete blog');
    } finally {
      setDeleting(false);
      setShowDeleteModal(false);
    }
  };

  const handleTwoFactorVerified = async (token) => {
    const prompt = twoFactorPrompt;
    setTwoFactorPrompt(null);
    if (!prompt?.onVerified) return;
    setDeleting(true);
    try {
      await prompt.onVerified(token);
    } catch (error) {
      console.error('Error deleting blog:', error);
      alert(error.response?.data?.message || 'Failed to delete blog');
    } finally {
      setDeleting(false);
    }
  };

  const handleSensitiveAuthVerified = async (result) => {
    setSensitiveAuthPrompt(false);
    const sensitiveActionToken = result.sensitiveActionToken;
    if (result.requiresTwoFactor) {
      setTwoFactorPrompt({
        action: result.action || 'delete_blog',
        actionLabel: result.actionLabel || 'delete this blog',
        twoFactor: result.twoFactor,
        onVerified: async (twoFactorToken) => performDelete({ sensitiveActionToken, twoFactorToken }),
      });
      return;
    }

    setDeleting(true);
    try {
      await performDelete({ sensitiveActionToken });
    } catch (error) {
      console.error('Error deleting blog:', error);
      alert(error.response?.data?.message || 'Failed to delete blog');
    } finally {
      setDeleting(false);
    }
  };

  const handleDeleteForgotPassword = () => {
    setSensitiveAuthPrompt(false);
    navigate('/profile?forgotPassword=1');
  };

  const handleShare = () => {
    setShowShareModal(true);
  };

  const handleSaveBlog = () => {
    if (!contentId) return;
    if (!canUseAuthActions) {
      requireLogin('Login to save this blog.');
      return;
    }
    const savedUserKey = getSavedUserKey(user);
    const nextSaved = !savedBlog;
    setSavedBlog(nextSaved);
    if (nextSaved) {
      setSaveBurstKey((current) => current + 1);
      saveSavedContentMeta({
        type: 'blog',
        userKey: savedUserKey,
        id: contentId,
        title: blog?.title || 'Saved blog',
        image: blog?.coverImage || blog?.image || blog?.featuredImage || blog?.thumbnail || '',
        subtitle: blog?.author?.username || blog?.author?.fullName || '',
        path: `/blog/${blog?.slug || contentId}`,
      });
      toast.success('Blog saved to your reading list.');
    } else {
      removeSavedContentMeta({ type: 'blog', userKey: savedUserKey, id: contentId });
      toast.success('Blog removed from saved items.');
    }
  };

  const shareUrl = window.location.href;
  const shareTitle = blog?.title || 'Check out this blog';

  const shareOptions = [
    {
      name: 'Facebook',
      icon: <Globe size={16} strokeWidth={1.85} aria-hidden="true" />,
      color: 'bg-blue-600 hover:bg-blue-700',
      action: () => window.open(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl)}`, '_blank', 'noopener,noreferrer')
    },
    {
      name: 'Twitter',
      icon: <AtSign size={16} strokeWidth={1.85} aria-hidden="true" />,
      color: 'bg-black hover:bg-gray-800',
      action: () => window.open(`https://twitter.com/intent/tweet?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(shareTitle)}`, '_blank', 'noopener,noreferrer')
    },
    {
      name: 'LinkedIn',
      icon: <Briefcase size={16} strokeWidth={1.85} aria-hidden="true" />,
      color: 'bg-blue-700 hover:bg-blue-800',
      action: () => window.open(`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(shareUrl)}`, '_blank', 'noopener,noreferrer')
    },
    {
      name: 'WhatsApp',
      icon: <MessageCircle size={16} strokeWidth={1.85} aria-hidden="true" />,
      color: 'bg-green-500 hover:bg-green-600',
      action: () => window.open(`https://wa.me/?text=${encodeURIComponent(shareTitle + ' ' + shareUrl)}`, '_blank', 'noopener,noreferrer')
    },
    {
      name: 'Email',
      icon: <Mail size={16} strokeWidth={1.85} aria-hidden="true" />,
      color: 'bg-gray-600 hover:bg-gray-700',
      action: () => window.location.href = `mailto:?subject=${encodeURIComponent(shareTitle)}&body=${encodeURIComponent(shareUrl)}`
    },
    {
      name: 'Copy Link',
      icon: <Link2 size={16} strokeWidth={1.85} aria-hidden="true" />,
      color: 'bg-gray-800 hover:bg-gray-900',
      action: () => {
        navigator.clipboard.writeText(shareUrl).then(() => {
          toast.success('Link copied to clipboard!');
          setShowShareModal(false);
        });
      }
    }
  ];

  const handleRepost = () => {
    if (!canUseAuthActions) {
      requireLogin('Login to repost this blog.');
      return;
    }
    navigate('/create', {
      state: {
        repostContent: blog.content,
        repostTitle: blog.title,
        repostTags: blog.tags?.join(', '),
        repostMetaDescription: blog.metaDescription,
        repostCategory: blog.category,
        repostCoverImage: blog.coverImage
      }
    });
  };

  const handleFollow = async () => {
    if (!canUseAuthActions) {
      requireLogin('Login to follow this author.');
      return;
    }
    if (!blog?.author?._id || blog.author._id === user._id || isFollowing) return;

    setFollowLoading(true);
    try {
      const { data } = await api.post(`/social/follow-only/${blog.author._id}`);
      const nextFollowing = Boolean(data.following);
      setIsFollowing(nextFollowing);
      setBlog((current) => {
        if (!current?.author) return current;
        const currentFollowerCount = Number(
          current.author.followerCount ?? current.author.followersCount ?? 0
        );
        const apiFollowerCount = Number(data.followerCount);
        const nextFollowerCount = Number.isFinite(apiFollowerCount)
          ? apiFollowerCount
          : currentFollowerCount + (nextFollowing ? 1 : 0);
        return {
          ...current,
          author: {
            ...current.author,
            isFollowing: nextFollowing,
            followerCount: nextFollowerCount,
            followersCount: nextFollowerCount,
          },
        };
      });
      toast.success(data.alreadyFollowing ? 'Already following author.' : 'Following author.');
    } catch (error) {
      console.error('Error following user:', error);
      toast.error('Failed to follow author.');
    } finally {
      setFollowLoading(false);
    }
  };

  const scrollToComments = () => {
    if (!canUseAuthActions) {
      requireLogin('Login to comment on this blog.');
      return;
    }
    const commentsSection = commentsRef.current || document.getElementById('comments-section');
    if (commentsSection) {
      const reader = readerScrollRef.current;
      if (reader) {
        const readerTop = reader.getBoundingClientRect().top;
        const targetTop = commentsSection.getBoundingClientRect().top;
        reader.scrollTo({
          top: reader.scrollTop + targetTop - readerTop - 24,
          behavior: 'smooth',
        });
        return;
      }
      commentsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  useEffect(() => {
    const handleContentAction = (event) => {
      const action = event.detail?.action;
      if (action === 'like') handleLike();
      if (action === 'comment') scrollToComments();
      if (action === 'save') handleSaveBlog();
      if (action === 'share') handleShare();
      if (action === 'repost') handleRepost();
    };

    window.addEventListener('lekhon:content-action', handleContentAction);
    return () => window.removeEventListener('lekhon:content-action', handleContentAction);
  }, [handleLike, handleSaveBlog, handleRepost, handleShare, scrollToComments]);

  const sortedComments = useMemo(() => {
    const sorted = [...comments].sort((a, b) => {
      if (a.isPinned && !b.isPinned) return -1;
      if (!a.isPinned && b.isPinned) return 1;

      if (sortBy === 'newest') {
        return new Date(b.createdAt) - new Date(a.createdAt);
      } else {
        const aEngagement = (a.likes?.length || 0) + (a.replyCount || 0);
        const bEngagement = (b.likes?.length || 0) + (b.replyCount || 0);
        return bEngagement - aEngagement;
      }
    });
    return sorted;
  }, [comments, sortBy]);

  const blogImages = useMemo(() => normalizeBlogImages(blog), [blog]);
  const blogGalleryMedia = useMemo(() => normalizeBlogGalleryMedia(blog), [blog]);
  const blogProductTags = useMemo(() => normalizeBlogProductTags(blog), [blog]);
  const visibleComments = showAllComments ? sortedComments : sortedComments.slice(0, 1);
  const hiddenCommentCount = Math.max(sortedComments.length - visibleComments.length, 0);
  const bottomRelatedContent = relatedContent.slice(0, 12);
  const getMobileCardVariant = (item, index, section) => {
    const sectionOffset = hashString(`${mobileCardSeed}:${section}`) % 3;
    return (index + sectionOffset) % 3 === 0 ? 'split' : 'editorial';
  };

  useEffect(() => {
    if (activeGalleryIndex >= blogGalleryMedia.length) {
      setActiveGalleryIndex(0);
    }
  }, [activeGalleryIndex, blogGalleryMedia.length]);

  const canonicalPath = typeof window !== 'undefined' ? window.location.pathname : `/blog/${id}`;
  const seoTitle = blog?.title || (loading ? 'Loading Blog' : 'Blog Not Found');
  const seoDescription = blog?.metaDescription || '';
  const seoContent = blog?.content || '';
  const seoImage = blogImages[0] || '/image/lekhon_url.png';
  const seoNoIndex = !loading && !blog;

  if (loading) {
    return (
      <>
        <SEOHead
          title={seoTitle}
          description={seoDescription}
          content={seoContent}
          canonicalUrl={canonicalPath}
          image={seoImage}
          type="article"
        />
        <div className="sd-theme lekhon-blog-detail-workspace blog-detail-shell blog-detail-loading-shell">
          <LivingDotfield isDark={isDark} />
          <div className="reading-progress blog-detail-reading-progress blog-detail-skeleton-progress" />
          <div style={{ position: 'relative', zIndex: 1, height: '100%' }}>
            <BlogDetailSkeleton />
          </div>
        </div>
      </>
    );
  }

  if (!blog) {
    return (
      <>
        <SEOHead
          title={seoTitle}
          description={seoDescription}
          content={seoContent}
          canonicalUrl={canonicalPath}
          image={seoImage}
          type="article"
          noIndex={seoNoIndex}
        />
        <div className="sd-theme lekhon-blog-detail-workspace blog-detail-shell flex items-center justify-center px-4">
          <LivingDotfield isDark={isDark} />
          <div className="sd-home-modal-card text-center relative z-10" style={{ maxWidth: '28rem' }}>
            <img
              src="/image/failed_to_load.png"
              alt="Blog Not Found"
              className="w-48 h-48 mx-auto mb-4 object-contain"
            />
            <h1 className="sd-display text-2xl font-bold mb-2 m-0" style={{ color: 'var(--sd-text-primary)' }}>
              {t('Blog Not Found')}
            </h1>
            <p className="text-sm mb-6 m-0" style={{ color: 'var(--sd-text-secondary)' }}>
              {t('The blog you are looking for does not exist or has been removed.')}
            </p>
            <button
              type="button"
              onClick={() => navigate('/home')}
              className="sd-home-btn-primary"
            >
              {t('Go to Home')}
            </button>
          </div>
        </div>
      </>
    );
  }

  const author = blog.author || {};
  const authorName = author.username || t('Unknown Author');
  const authorRole = author.title || author.profession || author.roleLabel || t('Writer & Researcher');
  const authorFollowerCount = Number(
    author.followerCount ?? author.followersCount ?? author.followers?.length ?? 0
  );
  const authorPostCount = Number(
    author.articleCount ?? author.articlesCount ?? author.blogCount ?? author.blogsCount ?? author.postsCount ?? 0
  );
  const formattedDate = blog.createdAt
    ? new Date(blog.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
    : '';
  const readingTimeLabel = `${blog.readingTime || 1} ${t('min read')}`;
  const categoryLabel = [blog.category || t('Blog'), blog.subcategory].filter(Boolean).join(' · ');
  const tags = Array.isArray(blog.tags) ? blog.tags : [];
  const canManageBlog = user?._id === author?._id;
  const canFollowAuthor = user && user._id !== author?._id;
  const authorFirstName = getAuthorFirstName(authorName);
  const authorAvatarUrl = getSafeImageUrl(author?.profileImage);
  const authorRelatedContent = authorContent.slice(0, 8);
  const handleOpenDescription = () => {
    setShowMoreMenu(false);
    setShowDescriptionModal(true);
  };
  const openFeedback = mode => {
    setShowMoreMenu(false);
    if (!canUseAuthActions) return requireLogin('Sign in to send feedback or manage recommendations.');
    setFeedbackMode(mode);
  };
  const authorStrip = (
    <section className="blog-detail-author-strip">
      <div className="blog-detail-author-strip-main">
        <button
          type="button"
          onClick={() => {
            if (author?.hasActiveStatus && author?.statuses?.length > 0) {
              if (user) {
                setShowStatusViewer(true);
              } else {
                setShowLoginModal(true);
              }
            }
          }}
          className={`blog-detail-avatar-button ${author?.hasActiveStatus ? 'has-status' : ''}`}
          aria-label={t('Open author status')}
        >
          <Avatar user={author} size="lg" showStatusRing={true} />
        </button>
        <div>
          <Link to={`/user/${author?._id}`} className="blog-detail-author-name">
            {authorName}
            {(author?.isGuest || author?.role === 'guest') ? (
              <UserRound className="blog-detail-guest-icon" size={14} strokeWidth={1.9} aria-label="Guest User" title="Guest User" />
            ) : author?.isVerified && (
              <BadgeCheck className="blog-detail-verified" size={15} strokeWidth={1.9} aria-label="Verified" title="Verified" />
            )}
          </Link>
          <p>{authorRole}</p>
          <span>{authorFollowerCount} {t('followers')} <i /> {authorPostCount} {t('articles')}</span>
        </div>
      </div>
      {canFollowAuthor && (
        <button
          type="button"
          onClick={handleFollow}
          disabled={followLoading || isFollowing}
          className={`blog-detail-follow-button ${isFollowing ? 'is-following' : ''}`}
        >
          {followLoading ? '...' : isFollowing ? <><UserCheck size={14} strokeWidth={1.9} aria-hidden="true" /> {t('Following')}</> : <><UserPlus size={14} strokeWidth={1.9} aria-hidden="true" /> {t('Follow')}</>}
        </button>
      )}
    </section>
  );
  const renderAuthorContentSection = (className = '') => {
    if (!authorRelatedContent.length && !authorContentLoading) return null;

    return (
      <section
        className={`article-editorial-side-related article-author-related-section blog-detail-author-related-section ${className}`.trim()}
        aria-label={`More from ${authorName}`}
      >
        <p className="article-editorial-side-related-title">More From {authorFirstName}</p>
        <div className="article-author-content-grid">
          {authorContentLoading && authorRelatedContent.length === 0 ? (
            Array.from({ length: 3 }).map((_, index) => (
              <div className="article-related-card is-compact is-loading" key={`blog-author-loading-${index}`}>
                <span />
                <span />
              </div>
            ))
          ) : (
            authorRelatedContent.map((item, index) => (
              <RelatedContentCard
                key={`${item.contentType}-${item._id || index}`}
                item={item}
                variant="editorial"
                mobileVariant={getMobileCardVariant(item, index, 'blog-author')}
              />
            ))
          )}
        </div>
      </section>
    );
  };

  return (
    <>
      <SEOHead
        title={seoTitle}
        description={seoDescription}
        content={seoContent}
        canonicalUrl={canonicalPath}
        image={seoImage}
        type="article"
      />
      <div className="sd-theme lekhon-blog-detail-workspace blog-detail-shell">
        <LivingDotfield isDark={isDark} />
        {/* Reading Progress Bar */}
        <div className="reading-progress blog-detail-reading-progress"
          style={{ width:`${progress}%` }} />
        <Toaster
          toastOptions={{
            style: {
              background: 'var(--sd-bg-surface)',
              color: 'var(--sd-text-primary)',
              border: '1px solid var(--sd-border-strong)',
              borderRadius: '12px',
              boxShadow: 'none',
              fontFamily: 'var(--sd-font-sans)',
              fontSize: '0.84rem',
            },
          }}
        />
        <ScrollToTop variant="seller" />
        {editLoading && (
          <div className="fixed top-0 left-0 right-0 z-50">
            <BarLoader color={isDark ? '#6b7a3a' : '#c9a227'} width="100%" height={3} />
          </div>
        )}
        <div className="blog-detail-layout">
          <aside className="blog-detail-engagement-rail" aria-label={t('Blog engagement')}>
            <button
              type="button"
              onClick={handleLike}
              className={`blog-detail-rail-action ${liked ? 'is-active' : ''}`}
              aria-label={t('Like this blog')}
            >
              <BurstActionIcon Icon={Heart} size={18} active={liked} burstKey={likeBurstKey} />
              <span>{blog.likeCount || 0}</span>
            </button>
            <button
              type="button"
              onClick={scrollToComments}
              className="blog-detail-rail-action"
              aria-label={t('View comments')}
            >
              <MessageCircle size={18} strokeWidth={1.85} aria-hidden="true" />
              <span>{blog.commentCount || comments.length || 0}</span>
            </button>
            <button
              type="button"
              onClick={handleSaveBlog}
              className={`blog-detail-rail-action ${savedBlog ? 'is-active' : ''}`}
              aria-label={savedBlog ? t('Remove saved blog') : t('Save blog')}
              aria-pressed={savedBlog}
            >
              <BurstActionIcon Icon={Bookmark} size={18} active={savedBlog} burstKey={saveBurstKey} />
              <span>{t('Save')}</span>
            </button>
            {user?._id !== author?._id && (
              <button
                type="button"
                onClick={handleRepost}
                className="blog-detail-rail-action"
                aria-label={t('Repost')}
              >
                <Repeat2 size={18} strokeWidth={1.85} aria-hidden="true" />
                <span>{t('Repost')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleShare}
              className="blog-detail-rail-action"
              aria-label={t('Share')}
            >
              <Share2 size={18} strokeWidth={1.85} aria-hidden="true" />
              <span>{t('Share')}</span>
            </button>
          </aside>

          <main className="blog-detail-reader-panel" ref={readerScrollRef}>
            <article className="blog-detail-reader-card">
              <div className="sd-blog-back-overlay-anchor">
                <button
                  type="button"
                  onClick={() => navigate(-1)}
                  onMouseEnter={() => backChevronRef.current?.startAnimation?.()}
                  onMouseLeave={() => backChevronRef.current?.stopAnimation?.()}
                  aria-label={t('Back to all blogs')}
                  title={t('Back to all blogs')}
                  className="sd-blog-back-overlay-btn"
                >
                  <ChevronLeftIcon ref={backChevronRef} size={20} strokeWidth={2} />
                </button>
              </div>

              <div className="sd-blog-more-menu-wrap" ref={moreMenuRef} key={`more-wrap-${overlayAnimKey}`}>
                <button
                  type="button"
                  onClick={() => setShowMoreMenu((prev) => !prev)}
                  aria-label={t('More blog options')}
                  aria-haspopup="menu"
                  aria-expanded={showMoreMenu}
                  className="sd-blog-more-trigger sd-blog-pop-item"
                >
                  <MoreVertical size={19} strokeWidth={1.9} aria-hidden="true" />
                </button>

                {showMoreMenu && (
                  <div role="menu" aria-label={t('Blog options')} className="sd-blog-more-popover">
                    <button type="button" role="menuitem" onClick={handleOpenDescription} className="sd-dropdown-item">
                      <FileText size={15} strokeWidth={1.85} aria-hidden="true" />
                      <span>{t('Description')}</span>
                    </button>
                    {!canManageBlog && <>
                    <button type="button" role="menuitem" onClick={() => openFeedback('report')} className="sd-dropdown-item">
                      <Flag size={15} strokeWidth={1.85} aria-hidden="true" />
                      <span>{t('Report')}</span>
                    </button>
                    <button type="button" role="menuitem" onClick={() => openFeedback('post')} className="sd-dropdown-item">
                      <EyeOff size={15} strokeWidth={1.85} aria-hidden="true" />
                      <span>{t('Not interested')}</span>
                    </button>
                    <button type="button" role="menuitem" onClick={() => openFeedback('author')} className="sd-dropdown-item">
                      <UserX size={15} strokeWidth={1.85} aria-hidden="true" />
                      <span>{t("Don't recommend this author")}</span>
                    </button>
                    </>}
                    {canUseAuthActions && <button type="button" role="menuitem" onClick={() => openFeedback('manage')} className="sd-dropdown-item">
                      <EyeOff size={15} aria-hidden="true" />{t('Hidden recommendations')}
                    </button>}
                    <button type="button" role="menuitem" onClick={() => openFeedback('feedback')} className="sd-dropdown-item">
                      <MessageSquarePlus size={15} strokeWidth={1.85} aria-hidden="true" />
                      <span>{t('Send feedback')}</span>
                    </button>
                    {canManageBlog && (
                      <>
                        <hr className="my-1 border-[var(--sd-border)]" />
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setShowMoreMenu(false);
                            setEditLoading(true);
                            navigate(`/edit/${contentId}`);
                          }}
                          className="sd-dropdown-item"
                        >
                          <Pencil size={15} strokeWidth={1.85} aria-hidden="true" />
                          <span>{t('Edit')}</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setShowMoreMenu(false);
                            setShowDeleteModal(true);
                          }}
                          className="sd-dropdown-item sd-dropdown-item--danger"
                        >
                          <Trash2 size={15} strokeWidth={1.85} aria-hidden="true" />
                          <span>{t('Delete')}</span>
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>

              <header className="blog-detail-hero">
                <p className="blog-detail-kicker" aria-label={`${t('Blog')} - ${categoryLabel}`}>
                  <BookOpen size={13} strokeWidth={1.9} className="blog-detail-kicker-icon" aria-hidden="true" />
                  <span className="blog-detail-kicker-separator">-</span>
                  <span>{categoryLabel}</span>
                </p>
                <h1 className="blog-detail-title">{blog.title}</h1>
                {(blog.subheading || blog.metaDescription) && (
                  <p className="blog-detail-subtitle">{blog.subheading || blog.metaDescription}</p>
                )}

                <div className="blog-detail-meta-line">
                  <button
                    type="button"
                    onClick={() => {
                      if (author?.hasActiveStatus && author?.statuses?.length > 0) {
                        if (user) {
                          setShowStatusViewer(true);
                        } else {
                          setShowLoginModal(true);
                        }
                      }
                    }}
                    className={`blog-detail-avatar-button ${author?.hasActiveStatus ? 'has-status' : ''}`}
                    aria-label={t('Open author status')}
                  >
                    <Avatar user={author} size="sm" showStatusRing={true} />
                  </button>
                  <Link to={`/user/${author?._id}`} className="blog-detail-author-link">
                    {t('By')} {authorName}
                    {(author?.isGuest || author?.role === 'guest') ? (
                      <UserRound className="blog-detail-guest-icon" size={14} strokeWidth={1.9} aria-label="Guest User" title="Guest User" />
                    ) : author?.isVerified && (
                      <BadgeCheck className="blog-detail-verified" size={15} strokeWidth={1.9} aria-label="Verified" title="Verified" />
                    )}
                  </Link>
                  <span className="blog-detail-meta-dot" />
                  <span>{formattedDate}</span>
                  <span className="blog-detail-meta-dot" />
                  <span className="inline-flex items-center gap-1"><Clock size={13} strokeWidth={1.85} aria-hidden="true" /> {readingTimeLabel}</span>
                </div>

                {tags.length > 0 && (
                  <div className="blog-detail-tags">
                    {tags.map((tag, idx) => (
                      <span key={`${tag}-${idx}`}>{tag}</span>
                    ))}
                  </div>
                )}

                {blogGalleryMedia.length > 0 && (
                  <BlogGalleryDock
                    title={blog.title}
                    category={categoryLabel}
                    mediaItems={blogGalleryMedia}
                    activeIndex={activeGalleryIndex}
                    setActiveIndex={setActiveGalleryIndex}
                    productTags={blogProductTags}
                    placements={blog.productTagPlacements}
                  />
                )}
              <PostVideos urls={blog.videoUrls} title={blog.title} />
              </header>

              <div className={`blog-detail-action-strip${canManageBlog ? '' : ' sd-blog-action-strip--hide-mobile'}`} aria-label={t('Blog actions')}>
                <button type="button" onClick={handleLike} className={`sd-blog-inline-engagement ${liked ? 'is-active' : ''}`}>
                  <Heart size={14} strokeWidth={1.85} fill={liked ? 'currentColor' : 'none'} aria-hidden="true" /> <span>{blog.likeCount || 0}</span>
                </button>
                <button type="button" onClick={scrollToComments} className="sd-blog-inline-engagement">
                  <MessageCircle size={14} strokeWidth={1.85} aria-hidden="true" /> <span>{blog.commentCount || comments.length || 0}</span>
                </button>
                <button
                  type="button"
                  onClick={handleSaveBlog}
                  className={`sd-blog-inline-engagement ${savedBlog ? 'is-active' : ''}`}
                  aria-pressed={savedBlog}
                >
                  <Bookmark size={14} strokeWidth={1.85} fill={savedBlog ? 'currentColor' : 'none'} aria-hidden="true" /> <span>{t('Save')}</span>
                </button>
                <span>
                  <Clock size={13} strokeWidth={1.85} aria-hidden="true" /> <span>{readingTimeLabel}</span>
                </span>
                {user?._id !== author?._id && (
                  <button type="button" onClick={handleRepost} className="sd-blog-inline-engagement">
                    <Repeat2 size={14} strokeWidth={1.85} aria-hidden="true" /> <span>{t('Repost')}</span>
                  </button>
                )}
                <button type="button" onClick={handleShare} className="sd-blog-inline-engagement" aria-label={t('Share')}>
                  <Share2 size={14} strokeWidth={1.85} aria-hidden="true" /> <span>{t('Share')}</span>
                </button>
                {canManageBlog && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setEditLoading(true);
                        navigate(`/edit/${contentId}`);
                      }}
                    >
                      <Pencil size={13} strokeWidth={1.85} aria-hidden="true" /> <span>{t('Edit')}</span>
                    </button>
                    <button type="button" onClick={() => setShowDeleteModal(true)} className="is-danger">
                      <Trash2 size={13} strokeWidth={1.85} aria-hidden="true" /> <span>{t('Delete')}</span>
                    </button>
                  </>
                )}
              </div>

              <section className="blog-detail-body-frame">
                <AudioControls variant="seller" text={blog.content} content={blog.content} blogId={blog._id} />
                <div className="blog-content blog-detail-markdown">
                  <SafeMarkdown>{blog.content}</SafeMarkdown>
                </div>
              </section>

              {authorStrip}
              {renderAuthorContentSection('blog-detail-inline-author-related')}

              <section id="comments-section" ref={commentsRef} className="blog-detail-comments-panel">
                <div className="blog-detail-comments-header">
                  <div className="blog-detail-comments-title">
                    <span>{t('Comments')}</span>
                    <strong>{comments.length}</strong>
                  </div>
                  <div className="blog-detail-sort">
                    <button
                      type="button"
                      onClick={() => setShowSortMenu(!showSortMenu)}
                      className="blog-detail-sort-button"
                    >
                      <ListFilter size={14} strokeWidth={1.9} aria-hidden="true" />
                      {sortBy === 'newest' ? t('Newest First') : t('Most Engaging')}
                    </button>
                    {showSortMenu && (
                      <div className="blog-detail-sort-menu">
                        <button
                          type="button"
                          onClick={() => { setSortBy('top'); setShowSortMenu(false); }}
                          className={sortBy === 'top' ? 'is-active' : ''}
                        >
                          {t('Most Engaging')}
                        </button>
                        <button
                          type="button"
                          onClick={() => { setSortBy('newest'); setShowSortMenu(false); }}
                          className={sortBy === 'newest' ? 'is-active' : ''}
                        >
                          {t('Newest First')}
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {user && (
                  <form onSubmit={handleComment} className="blog-detail-comment-form">
                    <Avatar user={user} size="sm" />
                    <div className="blog-detail-comment-editor">
                      <textarea
                        value={newComment}
                        onChange={(e) => setNewComment(e.target.value)}
                        rows="1"
                        placeholder={t('Write a comment...')}
                        required
                      />
                      {newComment.trim() && (
                        <div className="blog-detail-comment-actions">
                          <button type="button" onClick={() => setNewComment('')}>
                            {t('Cancel')}
                          </button>
                          <button type="submit">
                            {t('Add Comment')}
                          </button>
                        </div>
                      )}
                    </div>
                  </form>
                )}

                <div className="blog-detail-comment-list">
                  {sortedComments.length === 0 ? (
                    <div className="blog-detail-comments-empty">
                      <MessageCircle size={22} strokeWidth={1.7} aria-hidden="true" />
                      <p>{t('No comments yet. Be the first to comment!')}</p>
                    </div>
                  ) : (
                    <>
                      {visibleComments.map((comment) => (
                        <EnhancedComment
                          key={comment._id}
                          comment={comment}
                          isOwner={user?._id === blog?.author._id}
                          onReply={handleReply}
                          onLike={handleLikeComment}
                          onDislike={handleDislikeComment}
                          onHeart={handleHeartComment}
                          onPin={handlePinComment}
                          onDelete={handleDeleteComment}
                          onEdit={handleEditComment}
                          onSaveEdit={handleSaveEdit}
                          editingComment={editingComment}
                          editText={editText}
                          setEditText={setEditText}
                          onLoadReplies={fetchReplies}
                          replies={replies[comment._id] || []}
                          replyMap={replies}
                          showReplies={showReplies[comment._id]}
                          showRepliesMap={showReplies}
                          loadingReplies={loadingReplies[comment._id]}
                          loadingRepliesMap={loadingReplies}
                          deletingComment={deletingComment}
                          postOwner={blog?.author}
                          showAuthorBadge={true}
                          variant="seller"
                        />
                      ))}
                      {sortedComments.length > 1 && (
                        <button
                          type="button"
                          className="blog-detail-comments-toggle"
                          onClick={() => setShowAllComments((current) => !current)}
                        >
                          <ListFilter size={14} strokeWidth={1.9} aria-hidden="true" />
                          {showAllComments
                            ? t('Show latest comment')
                            : `${t('View all comments')} (${hiddenCommentCount})`}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </section>

              {(bottomRelatedContent.length > 0 || relatedLoading) && (
                <section className="article-related-section blog-detail-related-section" aria-label={t('More like this content')}>
                  <div className="article-related-heading">
                    <span />
                    <div>
                      <p>{t('More Like This')}</p>
                      <small>{t('Popular reads from this category and nearby interests.')}</small>
                    </div>
                  </div>
                  <div className="article-related-grid article-related-limited-grid">
                    {relatedLoading && bottomRelatedContent.length === 0 ? (
                      Array.from({ length: 4 }).map((_, index) => (
                        <div className="article-related-card is-loading" key={`blog-related-loading-${index}`}>
                          <span />
                          <span />
                        </div>
                      ))
                    ) : (
                      bottomRelatedContent.map((item, index) => (
                        <RelatedContentCard
                          key={`${item.contentType}-${item._id || index}`}
                          item={item}
                          variant="split"
                          mobileVariant={getMobileCardVariant(item, index, 'blog-related')}
                        />
                      ))
                    )}
                  </div>
                </section>
              )}
            </article>
          </main>

          <aside className="blog-detail-side-panel" aria-label={t('Author and blog details')}>
            <section className="blog-detail-side-card blog-detail-side-author">
              <p className="blog-detail-side-label">{t('About the author')}</p>
              <div className="blog-detail-side-author-head">
                <Avatar user={author} size="lg" showStatusRing={true} />
                <div>
                  <Link to={`/user/${author?._id}`} className="blog-detail-author-name">
                    {authorName}
                    {(author?.isGuest || author?.role === 'guest') ? (
                      <UserRound className="blog-detail-guest-icon" size={14} strokeWidth={1.9} aria-label="Guest User" title="Guest User" />
                    ) : author?.isVerified && (
                      <BadgeCheck className="blog-detail-verified" size={15} strokeWidth={1.9} aria-label="Verified" title="Verified" />
                    )}
                  </Link>
                  <p>{authorRole}</p>
                </div>
              </div>
              <div className="blog-detail-author-stats">
                <span>{authorFollowerCount} {t('followers')}</span>
                <i />
                <span>{authorPostCount} {t('articles')}</span>
              </div>
              {canFollowAuthor && (
                <button
                  type="button"
                  onClick={handleFollow}
                  disabled={followLoading || isFollowing}
                  className={`blog-detail-follow-button ${isFollowing ? 'is-following' : ''}`}
                >
                  {followLoading ? '...' : isFollowing ? <><UserCheck size={14} strokeWidth={1.9} aria-hidden="true" /> {t('Following')}</> : <><UserPlus size={14} strokeWidth={1.9} aria-hidden="true" /> {t('Follow')}</>}
                </button>
              )}
              {author.bio && <p className="blog-detail-author-bio">{author.bio}</p>}
              <Link to={`/user/${author?._id}`} className="blog-detail-profile-link inline-flex items-center gap-1">
                {t('View full profile')} <ArrowRight size={14} strokeWidth={1.9} aria-hidden="true" />
              </Link>
              {canManageBlog && (
                <div className="blog-detail-owner-actions">
                  <button
                    type="button"
                    onClick={() => {
                      setEditLoading(true);
                      navigate(`/edit/${contentId}`);
                    }}
                  >
                    <Pencil size={13} strokeWidth={1.9} aria-hidden="true" /> {t('Edit')}
                  </button>
                  <button type="button" onClick={() => setShowDeleteModal(true)}>
                    <Trash2 size={13} strokeWidth={1.9} aria-hidden="true" /> {t('Delete')}
                  </button>
                </div>
              )}
              {renderAuthorContentSection('blog-detail-side-author-related')}
            </section>

            <section className="blog-detail-side-card">
              <p className="blog-detail-side-label">{t('On this post')}</p>
              <div className="blog-detail-side-row">
                <span>{t('Published')}</span>
                <strong>{formattedDate}</strong>
              </div>
              <div className="blog-detail-side-row">
                <span>{t('Read time')}</span>
                <strong>{readingTimeLabel}</strong>
              </div>
              <div className="blog-detail-side-row">
                <span>{t('Category')}</span>
                <strong>{categoryLabel}</strong>
              </div>
              {tags.length > 0 && (
                <div className="blog-detail-side-tags">
                  {tags.slice(0, 5).map((tag, idx) => (
                    <span key={`${tag}-side-${idx}`}>{tag}</span>
                  ))}
                </div>
              )}
            </section>
          </aside>
        </div>

        {/* Small-screen vertical semi-transparent overlay rail (Like · Comments · Save · Share · Repost · Author) */}
        <aside className="sd-blog-mobile-overlay-rail" aria-label={t('Quick blog actions')} key={`overlay-rail-${overlayAnimKey}`}>
          <button
            type="button"
            onClick={handleLike}
            className={`sd-blog-overlay-btn sd-blog-pop-item${liked ? ' is-active' : ''}`}
            aria-label={t('Like this blog')}
            aria-pressed={liked}
          >
            <span className="sd-blog-overlay-btn__circle">
              <BurstActionIcon Icon={Heart} size={19} active={liked} burstKey={likeBurstKey} />
            </span>
            <span className="sd-blog-overlay-btn__label">{compactCount(blog.likeCount || 0)}</span>
          </button>

          <button
            type="button"
            onClick={scrollToComments}
            className="sd-blog-overlay-btn sd-blog-pop-item"
            aria-label={t('View comments')}
          >
            <span className="sd-blog-overlay-btn__circle">
              <MessageCircle size={19} strokeWidth={1.85} aria-hidden="true" />
            </span>
            <span className="sd-blog-overlay-btn__label">{compactCount(blog.commentCount || comments.length || 0)}</span>
          </button>

          <button
            type="button"
            onClick={handleSaveBlog}
            className={`sd-blog-overlay-btn sd-blog-pop-item${savedBlog ? ' is-active' : ''}`}
            aria-label={savedBlog ? t('Remove saved blog') : t('Save blog')}
            aria-pressed={savedBlog}
          >
            <span className="sd-blog-overlay-btn__circle">
              <BurstActionIcon Icon={Bookmark} size={19} active={savedBlog} burstKey={saveBurstKey} />
            </span>
            <span className="sd-blog-overlay-btn__label">{savedBlog ? t('Saved') : t('Save')}</span>
          </button>

          <button
            type="button"
            onClick={handleShare}
            className="sd-blog-overlay-btn sd-blog-pop-item"
            aria-label={t('Share')}
          >
            <span className="sd-blog-overlay-btn__circle">
              <Share2 size={19} strokeWidth={1.85} aria-hidden="true" />
            </span>
            <span className="sd-blog-overlay-btn__label">{t('Share')}</span>
          </button>

          {user?._id !== author?._id && (
            <button
              type="button"
              onClick={handleRepost}
              className="sd-blog-overlay-btn sd-blog-pop-item"
              aria-label={t('Repost')}
            >
              <span className="sd-blog-overlay-btn__circle">
                <Repeat2 size={19} strokeWidth={1.85} aria-hidden="true" />
              </span>
              <span className="sd-blog-overlay-btn__label">{t('Repost')}</span>
            </button>
          )}

          <Link
            to={`/user/${author?._id || ''}`}
            className="sd-blog-overlay-avatar-link sd-blog-pop-item"
            aria-label={`View ${authorName}'s profile`}
            title={authorName}
          >
            {authorAvatarUrl && !authorAvatarError ? (
              <img
                src={authorAvatarUrl}
                alt={authorName}
                referrerPolicy="no-referrer"
                onError={() => setAuthorAvatarError(true)}
                className="sd-blog-overlay-avatar-img"
              />
            ) : (
              <span className="sd-blog-overlay-avatar-fallback" aria-hidden="true">
                {String(authorName || 'A').charAt(0).toUpperCase()}
              </span>
            )}
          </Link>
        </aside>

        {/* Description Modal (dot-free Seller Console card) */}
        {showDescriptionModal && (
          <div
            className="sd-theme sd-home-modal-backdrop"
            style={{ zIndex: 60 }}
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowDescriptionModal(false);
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={t('Description')}
              className="sd-home-modal-card"
              style={{ maxWidth: '28rem' }}
            >
              <div className="flex items-start justify-between gap-3 mb-3">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="sd-home-modal-icon-badge" style={{ width: 36, height: 36 }}>
                    <FileText size={16} strokeWidth={1.85} aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-wider m-0" style={{ color: 'var(--sd-text-muted)' }}>
                      {t('Description')}
                    </p>
                    <h3 className="sd-display text-base font-bold leading-snug m-0" style={{ color: 'var(--sd-text-primary)' }}>
                      {blog.title}
                    </h3>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowDescriptionModal(false)}
                  aria-label={t('Close')}
                  className="sd-icon-btn"
                  style={{ width: 32, height: 32, borderRadius: '999px' }}
                >
                  <X size={16} strokeWidth={1.9} aria-hidden="true" />
                </button>
              </div>

              {blog.metaDescription ? (
                <p className="text-[13px] leading-relaxed m-0 mb-4" style={{ color: 'var(--sd-text-secondary)' }}>
                  {blog.metaDescription}
                </p>
              ) : (
                <p className="text-[13px] leading-relaxed m-0 mb-4" style={{ color: 'var(--sd-text-muted)' }}>
                  {t('No summary description added for this post.')}
                </p>
              )}

              <div className="sd-blog-desc-stats">
                <div className="sd-blog-desc-stat">
                  <span>{t('Author')}</span>
                  <Link
                    to={`/user/${author?._id || ''}`}
                    onClick={() => setShowDescriptionModal(false)}
                    className="font-semibold"
                    style={{ color: 'var(--sd-brand-primary)' }}
                  >
                    {authorName}
                  </Link>
                </div>
                <div className="sd-blog-desc-stat">
                  <span>{t('Category')}</span>
                  <strong>{categoryLabel}</strong>
                </div>
                <div className="sd-blog-desc-stat">
                  <span>{t('Published')}</span>
                  <strong>{formattedDate}</strong>
                </div>
                <div className="sd-blog-desc-stat">
                  <span>{t('Read time')}</span>
                  <strong>{readingTimeLabel}</strong>
                </div>
                <div className="sd-blog-desc-stat">
                  <span>{t('Views')}</span>
                  <strong>{compactCount(blog.views || 0)}</strong>
                </div>
                <div className="sd-blog-desc-stat">
                  <span>{t('Engagement')}</span>
                  <strong>{compactCount(blog.likeCount || 0)} {t('likes')} · {compactCount(blog.commentCount || comments.length || 0)} {t('comments')}</strong>
                </div>
              </div>

              {tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mt-4">
                  {tags.map((tag, idx) => (
                    <span
                      key={`desc-tag-${idx}`}
                      className="text-[11px] font-medium px-2.5 py-0.5 rounded-full"
                      style={{
                        border: '1px solid var(--sd-border)',
                        background: 'var(--sd-bg-page)',
                        color: 'var(--sd-text-secondary)',
                      }}
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              )}

              <div className="mt-5 flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowDescriptionModal(false)}
                  className="sd-home-btn-secondary"
                >
                  {t('Close')}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Share Modal (dot-free Seller Console card) */}
        {showShareModal && (
          <div
            className="sd-theme sd-home-modal-backdrop"
            style={{ zIndex: 60 }}
            onClick={() => setShowShareModal(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={t('Share this post')}
              className="sd-home-modal-card"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3 mb-4">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="sd-home-modal-icon-badge" style={{ width: 36, height: 36 }}>
                    <Share2 size={16} strokeWidth={1.85} aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-wider m-0" style={{ color: 'var(--sd-text-muted)' }}>
                      {t('Share')}
                    </p>
                    <h3 className="sd-display text-base font-bold leading-snug m-0" style={{ color: 'var(--sd-text-primary)' }}>
                      {t('Share this post')}
                    </h3>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowShareModal(false)}
                  aria-label={t('Close')}
                  className="sd-icon-btn"
                  style={{ width: 32, height: 32, borderRadius: '999px' }}
                >
                  <X size={16} strokeWidth={1.9} aria-hidden="true" />
                </button>
              </div>
              <div className="sd-blog-share-grid">
                {shareOptions.map((option) => (
                  <button
                    key={option.name}
                    type="button"
                    onClick={option.action}
                    className="sd-blog-share-option"
                    data-platform={option.name.toLowerCase().replace(/\s+/g, '-')}
                  >
                    {option.icon}
                    <span>{option.name}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Status Viewer */}
        {showStatusViewer && blog.author?.statuses?.length > 0 && (
          <StatusViewer
            variant="seller"
            statuses={blog.author.statuses}
            onClose={() => setShowStatusViewer(false)}
            userName={blog.author.username}
          />
        )}

        {/* Login Modal (dot-free Seller Console card) */}
        {showLoginModal && (
          <div
            className="sd-theme sd-home-modal-backdrop"
            style={{ zIndex: 60 }}
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowLoginModal(false);
            }}
          >
            <div role="dialog" aria-modal="true" aria-label={t('Login Required')} className="sd-home-modal-card">
              <div className="flex items-start gap-3">
                <div className="sd-home-modal-icon-badge" style={{ width: 36, height: 36 }}>
                  <Lock size={16} strokeWidth={1.85} aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2 className="sd-display text-base font-bold leading-snug m-0" style={{ color: 'var(--sd-text-primary)' }}>
                    {t('Login Required')}
                  </h2>
                  <p className="mt-1 text-[13px] leading-snug m-0" style={{ color: 'var(--sd-text-secondary)' }}>
                    {t('Please login to view status posts.')}
                  </p>
                </div>
              </div>
              <div className="mt-5 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowLoginModal(false)}
                  className="sd-home-btn-secondary"
                >
                  {t('Cancel')}
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/login', { state: { from: `/blog/${id}` } })}
                  className="sd-home-btn-primary"
                >
                  {t('Login')}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Delete Confirmation Modal (dot-free Seller Console card) */}
        {showDeleteModal && (
          <div
            className="sd-theme sd-home-modal-backdrop"
            style={{ zIndex: 60 }}
            onClick={(e) => {
              if (e.target === e.currentTarget && !deleting) setShowDeleteModal(false);
            }}
          >
            <div role="dialog" aria-modal="true" aria-label={t('Delete Blog')} className="sd-home-modal-card">
              <div className="flex items-start gap-3">
                <div className="sd-home-modal-icon-badge sd-home-modal-icon-badge--danger" style={{ width: 36, height: 36 }}>
                  <Trash2 size={16} strokeWidth={1.85} aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h3 className="sd-display text-base font-bold leading-snug m-0" style={{ color: 'var(--sd-text-primary)' }}>
                    {t('Delete Blog')}
                  </h3>
                  <p className="mt-1 text-[13px] leading-snug m-0" style={{ color: 'var(--sd-text-secondary)' }}>
                    {t('Are you sure you want to delete this blog? This action cannot be undone.')}
                  </p>
                </div>
              </div>
              <div className="mt-5 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowDeleteModal(false)}
                  disabled={deleting}
                  className="sd-home-btn-secondary"
                >
                  {t('Cancel')}
                </button>
                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={deleting}
                  className="sd-home-btn-danger"
                >
                  {deleting ? <ScaleLoader color="currentColor" height={13} width={2} /> : <Trash2 size={13} strokeWidth={2} aria-hidden="true" />}
                  <span>{deleting ? t('Deleting...') : t('Yes, Delete')}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {feedbackMode && <BlogFeedback key={contentId} mode={feedbackMode} blog={blog}
          onClose={() => setFeedbackMode(null)}
          onChanged={() => { setRelatedContent([]); setAuthorContent([]); setPreferenceRevision(value => value + 1); }} />}
        <TwoFactorVerificationModal
          open={Boolean(twoFactorPrompt)}
          action={twoFactorPrompt?.action}
          actionLabel={twoFactorPrompt?.actionLabel}
          twoFactor={twoFactorPrompt?.twoFactor}
          requestChallenge={requestAuthenticatedTwoFactorChallenge}
          verifyChallenge={verifyAuthenticatedTwoFactorChallenge}
          onVerified={handleTwoFactorVerified}
          onClose={() => setTwoFactorPrompt(null)}
        />

        <SensitiveActionAuthModal
          open={sensitiveAuthPrompt}
          action="delete_blog"
          actionLabel="delete this blog"
          title={t('Verify before deleting')}
          description={t('Confirm your password before this blog is permanently deleted.')}
          onVerified={handleSensitiveAuthVerified}
          onForgotPassword={handleDeleteForgotPassword}
          onClose={() => setSensitiveAuthPrompt(false)}
        />
      </div>
    </>
  );
};

export default BlogDetail;


