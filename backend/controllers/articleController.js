const { loadHidden, filterRecommendations } = require('../services/readingPreferences');
const { getEditorFields } = require('../utils/editorFields');
const Article = require('../models/Article');
const Blog = require('../models/Blog');
const Short = require('../models/Short');
const Comment = require('../models/Comment');
const Notification = require('../models/Notification');
const User = require('../models/User');
const mongoose = require('mongoose');
const { generateUniqueSlug, applySlugWithHistory, resolveDocumentByIdOrSlug } = require('../utils/slugUtils');
const { parseLimit, shouldUseCursorPagination, decodeCursor, buildDescendingCursorFilter, extractNextCursor } = require('../utils/cursorPagination');
const { parsePositiveInt, createQueryCacheKey, getCache, setCache, invalidateCacheByPrefixes } = require('../utils/cacheStore');
const { enqueueSearchIndexRefresh, enqueueEmailJob } = require('../jobs/queueService');
const { isEmailNotificationEnabled } = require('../utils/emailPreferences');
const { cleanupOldDraftBatch } = require('../utils/draftCleanup');
const {
  normalizeAllowedPublicId,
  normalizeAllowedPublicIds
} = require('../utils/cloudinaryPublicIds');
const { deleteCloudinaryPublicIds } = require('../utils/cloudinaryCleanup');
const { normalizeHttpUrl } = require('../utils/safeUrls');
const { logError, logWarn, sendSafeServerError } = require('../utils/safeErrorLog');
const { trackPublishedContentView } = require('../utils/contentViewTracking');
const {
  getFollowerCount,
  resolveContentAuthorRelationships,
} = require('../utils/contentAuthorRelationships');
const {
  canViewerSeeStatus,
  filterVisibleStatusesForViewer,
  getViewerRelationshipToTarget,
  hasUserId,
  sanitizeStatusesForViewer,
} = require('../utils/userVisibility');

const sendArticleServerError = (res, error) =>
  sendSafeServerError(res, '[articleController] request failed:', error, 'Unable to process article request');

const ARTICLE_LIST_CACHE_TTL_SECONDS = parsePositiveInt(
  process.env.CACHE_TTL_ARTICLE_LIST_SECONDS,
  parsePositiveInt(process.env.CACHE_TTL_LIST_SECONDS, 180)
);

const ARTICLE_DETAIL_CACHE_TTL_SECONDS = parsePositiveInt(
  process.env.CACHE_TTL_ARTICLE_DETAIL_SECONDS,
  parsePositiveInt(process.env.CACHE_TTL_DETAIL_SECONDS, 300)
);
const ARTICLE_QUERY_MAX_TIME_MS = Math.max(
  100,
  Number(process.env.ARTICLE_QUERY_MAX_TIME_MS) || 5000
);

const invalidateArticleReadCache = async () => {
  await invalidateCacheByPrefixes(['articles:list:', 'article:detail:']);
};

const invalidateArticlePublishCache = async () => {
  await invalidateCacheByPrefixes(['articles:list:', 'article:detail:', 'seo:sitemap', 'seo:feed']);
};

const getCommentCountMap = async (field, docs = []) => {
  const ids = docs.map((doc) => doc?._id).filter(Boolean);
  if (!ids.length) return new Map();

  const counts = await Comment.aggregate([
    { $match: { [field]: { $in: ids } } },
    { $group: { _id: `$${field}`, count: { $sum: 1 } } },
  ]).option({ maxTimeMS: ARTICLE_QUERY_MAX_TIME_MS });

  return new Map(counts.map((entry) => [String(entry._id), entry.count]));
};

const serializeMixedRelatedItems = async ({
  articles = [],
  blogs = [],
  shorts = [],
  currentCategory,
  relatedCategories,
  currentTags,
}) => {
  const [articleCounts, blogCounts, shortCounts] = await Promise.all([
    getCommentCountMap('article', articles),
    getCommentCountMap('blog', blogs),
    getCommentCountMap('short', shorts),
  ]);

  return [
    ...articles.map((item) => serializeRelatedItem({
      item,
      type: 'article',
      commentCount: articleCounts.get(String(item._id)) || 0,
      currentCategory,
      relatedCategories,
      currentTags,
    })),
    ...blogs.map((item) => serializeRelatedItem({
      item,
      type: 'blog',
      commentCount: blogCounts.get(String(item._id)) || 0,
      currentCategory,
      relatedCategories,
      currentTags,
    })),
    ...shorts.map((item) => serializeRelatedItem({
      item,
      type: 'short',
      commentCount: shortCounts.get(String(item._id)) || 0,
      currentCategory,
      relatedCategories,
      currentTags,
    })),
  ];
};

const triggerSearchIndexRefresh = (reason) => {
  enqueueSearchIndexRefresh(reason).catch((error) => {
    logWarn('[search] Failed to enqueue search index refresh:', error);
  });
};

const MAX_TEMPLATE_PAYLOAD_BYTES = 450000;

const RELATED_CATEGORY_MAP = {
  lifestyle: ['health', 'food', 'travel', 'culture', 'education', 'technology', 'finance'],
  technology: ['education', 'business', 'finance', 'science', 'lifestyle'],
  food: ['lifestyle', 'health', 'travel', 'culture'],
  health: ['lifestyle', 'food', 'fitness', 'education'],
  education: ['technology', 'science', 'career', 'finance', 'lifestyle'],
  finance: ['business', 'technology', 'education', 'lifestyle'],
  travel: ['lifestyle', 'food', 'culture', 'photography'],
  culture: ['lifestyle', 'travel', 'food', 'education'],
  science: ['technology', 'education', 'health'],
  business: ['finance', 'technology', 'education'],
};

const normalizeCategoryName = (value = '') => String(value || '').trim().toLowerCase();

const escapeRegex = (value = '') => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const buildRelatedCategories = (category = '') => {
  const normalized = normalizeCategoryName(category);
  const related = RELATED_CATEGORY_MAP[normalized] || [];
  return [normalized, ...related].filter(Boolean);
};

const createCategoryRegexes = (categories = []) =>
  categories.map((category) => new RegExp(`^${escapeRegex(category)}$`, 'i'));

const getLikeCount = (item) => (Array.isArray(item.likes) ? item.likes.length : Number(item.likeCount || 0));

const scoreRelatedContent = ({ item, commentCount, categoryPriority, tagOverlap }) =>
  (Number(item.views || 0) * 1.2)
  + (getLikeCount(item) * 4)
  + (Number(commentCount || 0) * 5)
  + (categoryPriority * 120)
  + (tagOverlap * 18);

const serializeRelatedItem = ({ item, type, commentCount, currentCategory, relatedCategories, currentTags }) => {
  const normalizedCategory = normalizeCategoryName(item.category);
  const categoryPriority = normalizedCategory === currentCategory ? 2 : relatedCategories.includes(normalizedCategory) ? 1 : 0;
  const tags = Array.isArray(item.tags) ? item.tags : [];
  const tagOverlap = tags.filter((tag) => currentTags.has(String(tag || '').trim().toLowerCase())).length;
  const itemObj = item.toObject ? item.toObject() : item;

  return {
    ...itemObj,
    contentType: type,
    likeCount: getLikeCount(itemObj),
    commentCount,
    popularityScore: scoreRelatedContent({ item: itemObj, commentCount, categoryPriority, tagOverlap }),
  };
};

const getRelatedItemKey = (item) => `${item.contentType}:${item._id}`;

const compareRelatedContent = (a, b) => {
  if (b.popularityScore !== a.popularityScore) return b.popularityScore - a.popularityScore;
  return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
};

const selectWithRequiredContentType = (items, limit, requiredType = 'article') => {
  const selected = items.slice(0, limit);
  if (selected.some((item) => item.contentType === requiredType)) return selected;

  const requiredCandidate = items.find((item) => item.contentType === requiredType);
  if (!requiredCandidate) return selected;

  const requiredKey = getRelatedItemKey(requiredCandidate);
  const next = selected.filter((item) => getRelatedItemKey(item) !== requiredKey);
  if (next.length >= limit) next.pop();
  next.push(requiredCandidate);
  return next.sort(compareRelatedContent);
};

const parseJsonArrayField = (value) => {
  if (Array.isArray(value)) return value;
  if (value === undefined || value === null) return [];

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed;
      return [parsed];
    } catch (error) {
      if (trimmed.includes(',')) {
        return trimmed.split(',').map((item) => item.trim());
      }
      return [trimmed];
    }
  }

  return [];
};

const normalizeStringArray = (value) =>
  parseJsonArrayField(value)
    .map((item) => String(item || '').trim())
    .filter(Boolean);

const clampPercent = (value, fallback = 50) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(0, Math.min(100, parsed));
};

const normalizeProductTagPlacements = (value) => {
  const seen = new Set();
  return parseJsonArrayField(value)
    .filter(placement => placement && typeof placement === 'object')
    .map((placement) => {
      const productKey = String(placement.productKey || '').trim().slice(0, 180);
      const source = placement.source === 'external' ? 'external' : 'marketplace';
      const imageIndex = Math.max(0, Math.min(12, Math.floor(Number(placement.imageIndex) || 0)));
      const key = `${productKey}:${source}:${imageIndex}`;
      if (!productKey || seen.has(key)) return null;
      seen.add(key);
      return {
        productKey,
        source,
        imageIndex,
        x: clampPercent(placement.x),
        y: clampPercent(placement.y),
      };
    })
    .filter(Boolean)
    .slice(0, 40);
};

const normalizeProductLinks = (body) => {
  const ids = [];
  const addId = (value) => {
    const id = typeof value === 'object' && value !== null ? (value._id || value.id) : value;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return;
    const normalized = id.toString();
    if (!ids.includes(normalized)) ids.push(normalized);
  };

  addId(body.linkedProduct);
  parseJsonArrayField(body.linkedProducts).forEach(addId);

  const externalProductLinks = parseJsonArrayField(body.externalProductLinks)
    .filter(link => link && typeof link === 'object')
    .map(link => {
      const url = normalizeHttpUrl(link.url);
      const thumbnail = normalizeHttpUrl(link.thumbnail, { maxLength: 1000 });
      const originalThumbnail = normalizeHttpUrl(link.originalThumbnail, { maxLength: 1000 });
      return {
        title: String(link.title || '').trim(),
        url,
        platform: String(link.platform || 'External').trim() || 'External',
        thumbnail,
        thumbnailPublicId: String(link.thumbnailPublicId || '').trim(),
        originalThumbnail,
        originalThumbnailPublicId: String(link.originalThumbnailPublicId || '').trim(),
        backgroundRemovalStatus: String(link.backgroundRemovalStatus || '').trim(),
        priceLabel: String(link.priceLabel || '').trim(),
      };
    })
    .filter(link => link.title && link.url);

  return {
    linkedProduct: ids[0] || null,
    linkedProducts: ids,
    externalProductLinks,
    isPromoPost: ids.length > 0 || externalProductLinks.length > 0,
  };
};

const normalizeTemplateThemeMode = (value, fallback = 'auto') =>
  ['auto', 'light', 'dark'].includes(String(value || '').trim()) ? String(value).trim() : fallback;

const normalizeTemplatePayload = (rawTemplate) => {
  if (rawTemplate === undefined || rawTemplate === null || rawTemplate === '') {
    return { value: null };
  }

  let parsed = rawTemplate;
  if (typeof rawTemplate === 'string') {
    try {
      parsed = JSON.parse(rawTemplate);
    } catch (error) {
      return { error: 'Invalid custom template payload' };
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { error: 'Custom template payload must be an object' };
  }

  try {
    const asJson = JSON.stringify(parsed);
    if (!asJson || Buffer.byteLength(asJson, 'utf8') > MAX_TEMPLATE_PAYLOAD_BYTES) {
      return { error: 'Custom template payload is too large' };
    }
    return { value: JSON.parse(asJson) };
  } catch (error) {
    return { error: 'Invalid custom template payload' };
  }
};

exports.createArticle = async (req, res) => {
  try {
    const {
      title,
      content,
      tags,
      isDraft,
      category,
      coverImage,
      cloudinaryPublicId,
      galleryImages,
      galleryImagePublicIds,
      productTagPlacements,
      metaDescription,
      slug,
      isScheduled,
      scheduledPublishDate,
      templateId,
      customTemplate,
      templateThemeMode
    } = req.body;
    const productLinks = normalizeProductLinks(req.body);

    if (!title || !content) {
      return res.status(400).json({ success: false, message: 'Title and content required' });
    }

    if (isScheduled) {
      const scheduleDate = new Date(scheduledPublishDate);
      if (!Number.isFinite(scheduleDate.getTime()) || scheduleDate <= new Date()) {
        return res.status(400).json({ success: false, message: 'Scheduled date must be in the future' });
      }
    }

    const tagArray = normalizeStringArray(tags);
    const editorFields = getEditorFields(req.body);
    if (editorFields.error) return res.status(400).json({ success: false, message: editorFields.error });
    const galleryImagesArray = normalizeStringArray(galleryImages);
    const galleryImagePublicIdsArray = normalizeStringArray(galleryImagePublicIds);
    const coverPublicIdResult = normalizeAllowedPublicId(cloudinaryPublicId, req.user._id);
    const galleryPublicIdsResult = normalizeAllowedPublicIds(galleryImagePublicIdsArray, req.user._id);
    const productTagPlacementsArray = normalizeProductTagPlacements(productTagPlacements);
    const templateIdValue = String(templateId || 'city-gazette').trim().slice(0, 64) || 'city-gazette';
    const customTemplateResult = normalizeTemplatePayload(customTemplate);
    if (customTemplateResult.error) {
      return res.status(400).json({ success: false, message: customTemplateResult.error });
    }
    if (coverPublicIdResult.error || galleryPublicIdsResult.error) {
      return res.status(400).json({ success: false, message: 'Invalid image ownership' });
    }
    const templateThemeModeValue = normalizeTemplateThemeMode(templateThemeMode, 'auto');

    const generatedSlug = await generateUniqueSlug({
      Model: Article,
      title,
      preferredSlug: slug
    });

    const article = await Article.create({
      title,
      content,
      author: req.user._id,
      tags: tagArray,
      category: category || 'General',
      coverImage: coverImage || null,
      cloudinaryPublicId: coverPublicIdResult.publicId || null,
      galleryImages: galleryImagesArray,
      galleryImagePublicIds: galleryPublicIdsResult.publicIds,
      productTagPlacements: productTagPlacementsArray,
      ...editorFields,
      templateId: templateIdValue,
      customTemplate: customTemplateResult.value,
      templateThemeMode: templateThemeModeValue,
      metaDescription: metaDescription || null,
      slug: generatedSlug,
      slugHistory: [],
      linkedProduct: productLinks.linkedProduct,
      linkedProducts: productLinks.linkedProducts,
      externalProductLinks: productLinks.externalProductLinks,
      isPromoPost: productLinks.isPromoPost,
      isDraft: isScheduled ? true : (isDraft || false),
      isScheduled: isScheduled || false,
      scheduledPublishDate: isScheduled ? scheduledPublishDate : null
    });

    const populatedArticle = await Article.findById(article._id)
      .populate('author', 'username profileImage isGuest role isVerified')
      .populate('linkedProduct', 'title slug thumbnail transparentThumbnail backgroundRemovalStatus price compareAtPrice type isFree averageRating reviewCount')
      .populate('linkedProducts', 'title slug thumbnail transparentThumbnail backgroundRemovalStatus price compareAtPrice type isFree averageRating reviewCount');
    await invalidateArticlePublishCache();
    triggerSearchIndexRefresh('article:create');

    const isPublishedNow = !article.isDraft && !article.isScheduled;
    if (isPublishedNow && req.user?.email) {
      enqueueEmailJob(
        'content-published',
        {
          email: req.user.email,
          username: req.user.username,
          contentType: 'article',
          postTitle: article.title,
          postUrl: `/article/${article.slug || article._id}`
        },
        { jobId: `content-published:article:${article._id}` }
      ).catch((error) => {
        logError('Failed to queue article published email:', error);
      });
    }

    res.status(201).json({ success: true, article: populatedArticle });
  } catch (error) {
    return sendArticleServerError(res, error);
  }
};

exports.getArticles = async (req, res) => {
  try {
    const { author, tag, draft, cursor } = req.query;
    const useCursor = shouldUseCursorPagination(req.query);
    const limit = parseLimit(req.query.limit);
    const personalized = Boolean(req.user?._id && !author && draft === undefined);
    const filter = {};
    const canUseListCache = draft !== 'true' && !personalized;
    if (personalized) {
      res.set('Cache-Control', 'private, no-store');
      const hidden = await loadHidden(req.user._id);
      if (hidden.length) Object.assign(filter, filterRecommendations(hidden, 'article'));
    }
    const viewerId = String(req.user?._id || 'anon');
    if (author && !mongoose.Types.ObjectId.isValid(author)) {
      return res.status(400).json({ success: false, message: 'Invalid author id' });
    }

    const listCacheKey = `articles:list:${createQueryCacheKey({
      author,
      tag,
      draft,
      cursor,
      limit,
      viewer: viewerId,
      visibility: 'block-aware-v1',
      published: 'scheduled-aware-v1',
      mode: useCursor ? 'cursor' : 'limit'
    })}`;

    if (canUseListCache) {
      const cachedPayload = await getCache(listCacheKey);
      if (cachedPayload) {
        return res.json(cachedPayload);
      }
    }

    if (author) filter.author = author;
    if (tag) filter.tags = tag;
    if (draft !== undefined) {
      filter.isDraft = draft === 'true';
      if (draft !== 'true') filter.isScheduled = false;
      if (req.user) {
        filter.author = req.user._id;
        
        const fortyTwoHoursAgo = new Date(Date.now() - 42 * 60 * 60 * 1000);
        await cleanupOldDraftBatch({
          Model: Article,
          commentField: 'article',
          filter: {
            author: req.user._id,
            isDraft: true,
            isScheduled: false,
            updatedAt: { $lt: fortyTwoHoursAgo }
          }
        });
      } else {
        return res.status(401).json({ success: false, message: 'Authentication required for drafts' });
      }
    } else {
      filter.isDraft = false;
      filter.isScheduled = false;
    }

    if (useCursor) {
      if (cursor) {
        const decodedCursor = decodeCursor(cursor);
        if (!decodedCursor) {
          return res.status(400).json({ success: false, message: 'Invalid cursor token' });
        }
        const cursorFilter = buildDescendingCursorFilter(decodedCursor);
        if (cursorFilter) {
          filter.$or = cursorFilter.$or;
        }
      }
    }

    const query = Article.find(filter)
      .populate({
        path: 'author',
        select: 'username profileImage isGuest role isVerified statuses.audience statuses.expiresAt',
        options: { maxTimeMS: ARTICLE_QUERY_MAX_TIME_MS },
      })
      .populate({
        path: 'linkedProduct',
        select: 'title slug thumbnail transparentThumbnail backgroundRemovalStatus price compareAtPrice type isFree averageRating reviewCount',
        options: { maxTimeMS: ARTICLE_QUERY_MAX_TIME_MS },
      })
      .populate({
        path: 'linkedProducts',
        select: 'title slug thumbnail transparentThumbnail backgroundRemovalStatus price compareAtPrice type isFree averageRating reviewCount',
        options: { maxTimeMS: ARTICLE_QUERY_MAX_TIME_MS },
      })
      .sort({ createdAt: -1, _id: -1 });

    query.limit(useCursor ? limit + 1 : limit).maxTimeMS(ARTICLE_QUERY_MAX_TIME_MS);

    const articles = await query;
    const { pageItems: pagedArticles, hasMore, nextCursor } = useCursor
      ? extractNextCursor(articles, limit)
      : { pageItems: articles, hasMore: false, nextCursor: null };

    // Resolve only relationship edges relevant to this viewer, never whole social arrays.
    const authorIds = [...new Set(
      pagedArticles.map((article) => String(article.author?._id || '')).filter(Boolean)
    )];
    const authorRelationships = await resolveContentAuthorRelationships({
      viewer: req.user,
      authorIds,
      maxTimeMS: ARTICLE_QUERY_MAX_TIME_MS,
    });

    // Add commentCount and audience-aware hasActiveStatus to each article.
    const commentCountMap = await getCommentCountMap('article', pagedArticles);
    const articlesWithStatus = pagedArticles.map((article) => {
      const articleObj = article.toObject();
      articleObj.commentCount = commentCountMap.get(String(article._id)) || 0;
      if (articleObj.author && articleObj.author.statuses) {
        const targetId = String(articleObj.author._id || '');
        const relationship = authorRelationships.get(targetId) || {};
        articleObj.author.hasActiveStatus = articleObj.author.statuses.some((status) =>
          canViewerSeeStatus(status, relationship)
        );
        delete articleObj.author.statuses;
      }
      return articleObj;
    });

    const payload = {
      success: true,
      articles: articlesWithStatus,
      ...(useCursor
        ? {
            pagination: {
              mode: 'cursor',
              limit,
              hasMore,
              nextCursor
            }
          }
        : {})
    };

    if (canUseListCache) {
      await setCache(listCacheKey, payload, ARTICLE_LIST_CACHE_TTL_SECONDS);
    }

    res.json(payload);
  } catch (error) {
    return sendArticleServerError(res, error);
  }
};

exports.getArticle = async (req, res) => {
  try {
    const viewerId = String(req.user?._id || 'anon');
    const detailCacheKey = `article:detail:v5:${req.params.id}:viewer:${viewerId}`;
    const canUseDetailCache = viewerId === 'anon';

    const resolved = await resolveDocumentByIdOrSlug(Article, req.params.id, {
      maxTimeMS: ARTICLE_QUERY_MAX_TIME_MS,
      populate: [
        { path: 'author', select: 'username profileImage fullName bio isGuest role isVerified statuses', options: { maxTimeMS: ARTICLE_QUERY_MAX_TIME_MS } },
        { path: 'likes', select: 'username profileImage', options: { maxTimeMS: ARTICLE_QUERY_MAX_TIME_MS } },
        { path: 'linkedProduct', select: 'title slug thumbnail transparentThumbnail backgroundRemovalStatus price compareAtPrice type isFree averageRating reviewCount', options: { maxTimeMS: ARTICLE_QUERY_MAX_TIME_MS } },
        { path: 'linkedProducts', select: 'title slug thumbnail transparentThumbnail backgroundRemovalStatus price compareAtPrice type isFree averageRating reviewCount', options: { maxTimeMS: ARTICLE_QUERY_MAX_TIME_MS } }
      ]
    });

    const article = resolved.doc;

    if (!article) {
      return res.status(404).json({ success: false, message: 'Article not found' });
    }

    const authorIdForStats = article.author?._id || article.author;
    const isPublished = !article.isDraft && !article.isScheduled;
    const isOwner = req.user && String(authorIdForStats) === String(req.user._id);
    if (!isPublished && !isOwner) {
      return res.status(404).json({ success: false, message: 'Article not found' });
    }

    const cachedPayload = canUseDetailCache && isPublished ? await getCache(detailCacheKey) : null;
    if (cachedPayload) {
      return res.json(cachedPayload);
    }

    const [commentCount, authorArticleCount, authorFollowerCount, authorRelationships] = await Promise.all([
      Comment.countDocuments({ article: article._id }).maxTimeMS(ARTICLE_QUERY_MAX_TIME_MS),
      authorIdForStats
        ? Article.countDocuments({ author: authorIdForStats, isDraft: false, isScheduled: false })
          .maxTimeMS(ARTICLE_QUERY_MAX_TIME_MS)
        : Promise.resolve(0),
      getFollowerCount(authorIdForStats, ARTICLE_QUERY_MAX_TIME_MS),
      resolveContentAuthorRelationships({
        viewer: req.user,
        authorIds: authorIdForStats ? [authorIdForStats] : [],
        maxTimeMS: ARTICLE_QUERY_MAX_TIME_MS,
      }),
    ]);

    const articleObj = article.toObject();
    const authorRelationship = articleObj.author
      ? authorRelationships.get(String(articleObj.author._id || '')) || {}
      : {};
    let authorIsFollowing = Boolean(authorRelationship.isFollower);
    if (articleObj.author && articleObj.author.statuses) {
      const visibleStatuses = filterVisibleStatusesForViewer(articleObj.author.statuses, authorRelationship);
      articleObj.author.hasActiveStatus = visibleStatuses.length > 0;
      articleObj.author.statuses = sanitizeStatusesForViewer(visibleStatuses, authorRelationship);
    }
    if (articleObj.author) {
      articleObj.author.followerCount = authorFollowerCount;
      articleObj.author.articleCount = authorArticleCount;
      articleObj.author.articlesCount = authorArticleCount;
      articleObj.author.isFollowing = viewerId !== 'anon' && authorIsFollowing;
    }

    const payload = {
      success: true,
      article: {
        ...articleObj,
        likeCount: article.likes.length,
        commentCount
      },
      redirect: {
        shouldRedirect: resolved.resolution === 'legacy_slug',
        to: `/article/${article.slug || article._id}`
      }
    };

    if (canUseDetailCache && isPublished) {
      await setCache(detailCacheKey, payload, ARTICLE_DETAIL_CACHE_TTL_SECONDS);
    }

    res.json(payload);
  } catch (error) {
    return sendArticleServerError(res, error);
  }
};

exports.getRelatedArticleContent = async (req, res) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const hidden = await loadHidden(req.user?._id);
    const limit = Math.max(4, Math.min(Number(req.query.limit) || 10, 16));
    const resolved = await resolveDocumentByIdOrSlug(Article, req.params.id);
    const article = resolved.doc;

    if (!article || article.isDraft || article.isScheduled) {
      return res.status(404).json({ success: false, message: 'Article not found' });
    }

    const currentCategory = normalizeCategoryName(article.category || 'General');
    const relatedCategories = buildRelatedCategories(article.category || 'General');
    const categoryRegexes = createCategoryRegexes(relatedCategories);
    const currentTags = new Set((Array.isArray(article.tags) ? article.tags : [])
      .map((tag) => String(tag || '').trim().toLowerCase())
      .filter(Boolean));
    const currentAuthorId = article.author?._id || article.author;
    const seen = new Set([`article:${article._id}`]);
    const categoryFilter = categoryRegexes.length ? { category: { $in: categoryRegexes } } : {};
    const differentAuthorFilter = currentAuthorId ? { author: { $ne: currentAuthorId } } : {};

    const [articles, blogs, shorts] = await Promise.all([
      Article.find(filterRecommendations(hidden, 'article', { _id: { $ne: article._id }, isDraft: false, isScheduled: false, ...differentAuthorFilter, ...categoryFilter }))
        .populate('author', 'fullName username profileImage isGuest role isVerified')
        .sort({ views: -1, createdAt: -1 })
        .limit(limit * 2),
      Blog.find(filterRecommendations(hidden, 'blog', { isDraft: false, isScheduled: false, ...differentAuthorFilter, ...categoryFilter }))
        .populate('author', 'fullName username profileImage isGuest role isVerified')
        .sort({ views: -1, createdAt: -1 })
        .limit(limit * 2),
      Short.find(filterRecommendations(hidden, 'short', { isDraft: false, isScheduled: false, ...differentAuthorFilter, ...categoryFilter }))
        .populate('author', 'fullName username profileImage isGuest role isVerified')
        .sort({ views: -1, createdAt: -1 })
        .limit(limit * 2),
    ]);

    const relatedWithScores = await serializeMixedRelatedItems({
      articles,
      blogs,
      shorts,
      currentCategory,
      relatedCategories,
      currentTags,
    });

    const ranked = relatedWithScores
      .filter((item) => {
        const key = `${item.contentType}:${item._id}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort(compareRelatedContent);

    if (ranked.length < limit) {
      const fallbackLimit = (limit - ranked.length) * 2;
      const [fallbackArticles, fallbackBlogs, fallbackShorts] = await Promise.all([
        Article.find(filterRecommendations(hidden, 'article', { _id: { $ne: article._id }, isDraft: false, isScheduled: false, ...differentAuthorFilter }))
          .populate('author', 'fullName username profileImage isGuest role isVerified')
          .sort({ views: -1, createdAt: -1 })
          .limit(fallbackLimit),
        Blog.find(filterRecommendations(hidden, 'blog', { isDraft: false, isScheduled: false, ...differentAuthorFilter }))
          .populate('author', 'fullName username profileImage isGuest role isVerified')
          .sort({ views: -1, createdAt: -1 })
          .limit(fallbackLimit),
        Short.find(filterRecommendations(hidden, 'short', { isDraft: false, isScheduled: false, ...differentAuthorFilter }))
          .populate('author', 'fullName username profileImage isGuest role isVerified')
          .sort({ views: -1, createdAt: -1 })
          .limit(fallbackLimit),
      ]);

      const fallbackItems = await serializeMixedRelatedItems({
        articles: fallbackArticles,
        blogs: fallbackBlogs,
        shorts: fallbackShorts,
        currentCategory,
        relatedCategories,
        currentTags,
      });

      fallbackItems
        .sort(compareRelatedContent)
        .forEach((item) => {
          const key = `${item.contentType}:${item._id}`;
          if (!seen.has(key)) {
            seen.add(key);
            ranked.push(item);
          }
        });
    }

    res.json({
      success: true,
      related: selectWithRequiredContentType(ranked, limit, 'article'),
      category: article.category || 'General',
      relatedCategories,
    });
  } catch (error) {
    return sendArticleServerError(res, error);
  }
};

exports.getAuthorArticleContent = async (req, res) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const hidden = await loadHidden(req.user?._id);
    const limit = Math.max(4, Math.min(Number(req.query.limit) || 10, 16));
    const resolved = await resolveDocumentByIdOrSlug(Article, req.params.id);
    const article = resolved.doc;

    if (!article || article.isDraft || article.isScheduled) {
      return res.status(404).json({ success: false, message: 'Article not found' });
    }

    const authorId = article.author?._id || article.author;
    if (!authorId) {
      return res.json({ success: true, authorContent: [] });
    }

    const currentCategory = normalizeCategoryName(article.category || 'General');
    const currentTags = new Set((Array.isArray(article.tags) ? article.tags : [])
      .map((tag) => String(tag || '').trim().toLowerCase())
      .filter(Boolean));

    const [articles, blogs, shorts] = await Promise.all([
      Article.find(filterRecommendations(hidden, 'article', { _id: { $ne: article._id }, author: authorId, isDraft: false, isScheduled: false }))
        .populate('author', 'fullName username profileImage isGuest role isVerified')
        .sort({ views: -1, createdAt: -1 })
        .limit(limit * 2),
      Blog.find(filterRecommendations(hidden, 'blog', { author: authorId, isDraft: false, isScheduled: false }))
        .populate('author', 'fullName username profileImage isGuest role isVerified')
        .sort({ views: -1, createdAt: -1 })
        .limit(limit * 2),
      Short.find(filterRecommendations(hidden, 'short', { author: authorId, isDraft: false, isScheduled: false }))
        .populate('author', 'fullName username profileImage isGuest role isVerified')
        .sort({ views: -1, createdAt: -1 })
        .limit(limit * 2),
    ]);

    const authorItems = await serializeMixedRelatedItems({
      articles,
      blogs,
      shorts,
      currentCategory,
      relatedCategories: [currentCategory],
      currentTags,
    });

    const seen = new Set();
    const ranked = authorItems
      .filter((item) => {
        const key = `${item.contentType}:${item._id}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort(compareRelatedContent);

    res.json({
      success: true,
      authorContent: selectWithRequiredContentType(ranked, limit, 'article'),
      author: authorId,
    });
  } catch (error) {
    return sendArticleServerError(res, error);
  }
};

exports.updateArticle = async (req, res) => {
  try {
    const resolved = await resolveDocumentByIdOrSlug(Article, req.params.id);
    const article = resolved.doc;

    if (!article) {
      return res.status(404).json({ success: false, message: 'Article not found' });
    }

    if (article.author.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    const {
      title,
      content,
      tags,
      isDraft,
      category,
      coverImage,
      cloudinaryPublicId,
      galleryImages,
      galleryImagePublicIds,
      productTagPlacements,
      metaDescription,
      slug,
      isScheduled,
      scheduledPublishDate,
      templateId,
      customTemplate,
      templateThemeMode
    } = req.body;
    const hasProductLinkInput = ['linkedProduct', 'linkedProducts', 'externalProductLinks', 'isPromoPost']
      .some(key => Object.prototype.hasOwnProperty.call(req.body, key));
    const productLinks = hasProductLinkInput ? normalizeProductLinks(req.body) : null;
     
    if (isScheduled) {
      const scheduleDate = new Date(scheduledPublishDate);
      if (!Number.isFinite(scheduleDate.getTime()) || scheduleDate <= new Date()) {
        return res.status(400).json({ success: false, message: 'Scheduled date must be in the future' });
      }
    }
    
    const tagArray = tags !== undefined ? normalizeStringArray(tags) : article.tags;
    const editorFields = getEditorFields(req.body, article);
    if (editorFields.error) return res.status(400).json({ success: false, message: editorFields.error });
    const galleryImagesArray = galleryImages !== undefined ? normalizeStringArray(galleryImages) : article.galleryImages;
    const galleryImagePublicIdsArray =
      galleryImagePublicIds !== undefined
        ? normalizeStringArray(galleryImagePublicIds)
        : article.galleryImagePublicIds;
    const coverPublicIdResult = cloudinaryPublicId !== undefined
      ? normalizeAllowedPublicId(cloudinaryPublicId, req.user._id, [article.cloudinaryPublicId])
      : { publicId: article.cloudinaryPublicId };
    const galleryPublicIdsResult = galleryImagePublicIds !== undefined
      ? normalizeAllowedPublicIds(galleryImagePublicIdsArray, req.user._id, article.galleryImagePublicIds || [])
      : { publicIds: article.galleryImagePublicIds };
    const productTagPlacementsArray =
      productTagPlacements !== undefined
        ? normalizeProductTagPlacements(productTagPlacements)
        : article.productTagPlacements;
    const templateIdValue =
      templateId !== undefined
        ? (String(templateId || '').trim().slice(0, 64) || 'city-gazette')
        : article.templateId;
    const customTemplateResult =
      customTemplate !== undefined
        ? normalizeTemplatePayload(customTemplate)
        : { value: article.customTemplate };
    if (customTemplateResult.error) {
      return res.status(400).json({ success: false, message: customTemplateResult.error });
    }
    if (coverPublicIdResult.error || galleryPublicIdsResult.error) {
      return res.status(400).json({ success: false, message: 'Invalid image ownership' });
    }
    const templateThemeModeValue =
      templateThemeMode !== undefined
        ? normalizeTemplateThemeMode(templateThemeMode, article.templateThemeMode || 'auto')
        : article.templateThemeMode;

    const publishingFromDraft =
      (article.isDraft || article.isScheduled) && isDraft === false && !isScheduled;

    article.title = title || article.title;
    article.content = content || article.content;
    article.tags = tagArray;
    article.category = category || article.category;
    article.coverImage = coverImage !== undefined ? coverImage : article.coverImage;
    article.cloudinaryPublicId = coverPublicIdResult.publicId || null;
    article.galleryImages = galleryImagesArray;
    article.galleryImagePublicIds = galleryPublicIdsResult.publicIds;
    article.productTagPlacements = productTagPlacementsArray;
    Object.assign(article, editorFields);
    article.templateId = templateIdValue;
    article.customTemplate = customTemplateResult.value;
    article.templateThemeMode = templateThemeModeValue;
    article.metaDescription = metaDescription !== undefined ? metaDescription : article.metaDescription;
    if (productLinks) {
      article.linkedProduct = productLinks.linkedProduct;
      article.linkedProducts = productLinks.linkedProducts;
      article.externalProductLinks = productLinks.externalProductLinks;
      article.isPromoPost = productLinks.isPromoPost;
    }

    const shouldRefreshSlug = slug !== undefined || Boolean(title) || !article.slug;
    if (shouldRefreshSlug) {
      const nextSlug = await generateUniqueSlug({
        Model: Article,
        title: article.title,
        preferredSlug: slug !== undefined ? slug : article.title,
        excludeId: article._id
      });
      applySlugWithHistory(article, nextSlug);
    }

    article.isDraft = isScheduled ? true : (isDraft !== undefined ? isDraft : article.isDraft);
    article.isScheduled = isScheduled !== undefined ? isScheduled : article.isScheduled;
    if (isScheduled !== undefined) article.scheduledPublishDate = isScheduled ? scheduledPublishDate : null;
    article.updatedAt = Date.now();

    if (req.body.draftOnly === true) {
      article.$where = { isDraft: true, isScheduled: false };
    }
    try {
      await article.save();
    } catch (error) {
      if (error.name === 'DocumentNotFoundError' || error.name === 'VersionError') {
        return res.status(409).json({ message: 'The post changed. Reload before saving again.' });
      }
      throw error;
    }
    await invalidateArticlePublishCache();
    triggerSearchIndexRefresh('article:update');

    if (publishingFromDraft && req.user?.email) {
      enqueueEmailJob(
        'content-published',
        {
          email: req.user.email,
          username: req.user.username,
          contentType: 'article',
          postTitle: article.title,
          postUrl: `/article/${article.slug || article._id}`
        },
        { jobId: `content-published:article:${article._id}` }
      ).catch((error) => {
        logError('Failed to queue article published email after draft publish:', error);
      });
    }

    const updatedArticle = await Article.findById(article._id)
      .populate('author', 'username profileImage isGuest role isVerified')
      .populate('linkedProduct', 'title slug thumbnail transparentThumbnail backgroundRemovalStatus price compareAtPrice type isFree averageRating reviewCount')
      .populate('linkedProducts', 'title slug thumbnail transparentThumbnail backgroundRemovalStatus price compareAtPrice type isFree averageRating reviewCount');

    res.json({ success: true, article: updatedArticle });
  } catch (error) {
    return sendArticleServerError(res, error);
  }
};

exports.deleteArticle = async (req, res) => {
  try {
    const resolved = await resolveDocumentByIdOrSlug(Article, req.params.id);
    const article = resolved.doc;

    if (!article) {
      return res.status(404).json({ success: false, message: 'Article not found' });
    }

    if (article.author.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    await deleteCloudinaryPublicIds([
      article.cloudinaryPublicId,
      ...(Array.isArray(article.galleryImagePublicIds) ? article.galleryImagePublicIds : [])
    ]);

    await Comment.deleteMany({ article: article._id });
    await Notification.deleteMany({ article: article._id });
    await Article.findByIdAndDelete(article._id);
    await invalidateArticlePublishCache();
    triggerSearchIndexRefresh('article:delete');

    res.json({ success: true, message: 'Article deleted' });
  } catch (error) {
    return sendArticleServerError(res, error);
  }
};

exports.trackView = async (req, res) => {
  try {
    const result = await trackPublishedContentView({
      Model: Article,
      identifier: req.params.id,
      userId: req.user?._id,
      ip: req.ip || req.connection.remoteAddress,
    });

    if (!result.found) {
      return res.status(404).json({ success: false, message: 'Article not found' });
    }

    if (result.counted) {
      await invalidateArticleReadCache();
    }

    res.json({ success: true, views: result.views });
  } catch (error) {
    return sendArticleServerError(res, error);
  }
};

exports.toggleLike = async (req, res) => {
  try {
    const resolved = await resolveDocumentByIdOrSlug(Article, req.params.id);
    const article = resolved.doc;

    if (!article || article.isDraft || article.isScheduled) {
      return res.status(404).json({ success: false, message: 'Article not found' });
    }

    const articleAuthor = await User.findById(article.author).select('blockedUsers email username emailNotifications');
    if (!articleAuthor) {
      return res.status(404).json({ success: false, message: 'Article author not found' });
    }

    const relationship = getViewerRelationshipToTarget(req.user, {
      _id: article.author,
      blockedUsers: articleAuthor.blockedUsers,
    });
    if (!relationship.isOwner && relationship.isBlocked) {
      return res.status(403).json({ success: false, message: 'Cannot react to this content' });
    }

    const wasLiked = hasUserId(article.likes, req.user._id);

    if (wasLiked) {
      await Article.updateOne({ _id: article._id }, { $pull: { likes: req.user._id } });
      const updatedArticle = await Article.findById(article._id).select('likes');
      await invalidateArticleReadCache();
      return res.json({
        success: true,
        liked: false,
        likes: updatedArticle?.likes || [],
        likeCount: updatedArticle?.likes?.length || 0,
      });
    } else {
      const updateResult = await Article.updateOne(
        { _id: article._id, likes: { $ne: req.user._id } },
        { $addToSet: { likes: req.user._id } }
      );
      const updatedArticle = await Article.findById(article._id).select('likes');
      await invalidateArticleReadCache();

      if (updateResult.modifiedCount > 0 && article.author.toString() !== req.user._id.toString()) {
        await Notification.create({
          recipient: article.author,
          sender: req.user._id,
          type: 'like',
          article: article._id,
          message: `${req.user.username} liked your article "${article.title}"`
        });

        if (articleAuthor?.email && isEmailNotificationEnabled(articleAuthor, 'newReaction')) {
          enqueueEmailJob(
            'new-reaction',
            {
              email: articleAuthor.email,
              username: articleAuthor.username,
              reactorName: req.user.username,
              reactionCount: updatedArticle?.likes?.length || 0,
              postTitle: article.title,
              postUrl: `/article/${article.slug || article._id}`
            },
            { jobId: `new-reaction:article:${article._id}:${req.user._id}` }
          ).catch((error) => {
            logError('Failed to queue article reaction email:', error);
          });
        }
        
        const io = req.app.get('io');
        if (io) {
          io.to(`user:${article.author.toString()}`).emit('notification:like', {
            sender: { _id: req.user._id, username: req.user.username, profileImage: req.user.profileImage },
            articleId: article._id,
            articleTitle: article.title
          });
        }
      }

      res.json({
        success: true,
        liked: true,
        likes: updatedArticle?.likes || [],
        likeCount: updatedArticle?.likes?.length || 0,
      });
    }
  } catch (error) {
    return sendArticleServerError(res, error);
  }
};
