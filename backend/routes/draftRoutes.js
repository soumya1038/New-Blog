const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const Blog = require('../models/Blog');
const Short = require('../models/Short');
const Article = require('../models/Article');
const { cleanupOldDraftBatch } = require('../utils/draftCleanup');
const { sendSafeServerError } = require('../utils/safeErrorLog');

const DRAFT_TTL_MS = 42 * 60 * 60 * 1000;
const DRAFT_LIST_DEFAULT_LIMIT = Math.max(1, Number(process.env.DRAFT_LIST_DEFAULT_LIMIT) || 50);
const DRAFT_LIST_MAX_LIMIT = Math.max(1, Number(process.env.DRAFT_LIST_MAX_LIMIT) || 100);
const DRAFT_CLEANUP_BATCH_LIMIT = Math.max(1, Number(process.env.DRAFT_CLEANUP_BATCH_LIMIT) || 25);
const DRAFT_QUERY_MAX_TIME_MS = Math.max(100, Number(process.env.DRAFT_QUERY_MAX_TIME_MS) || 5000);

const sendDraftServerError = (res, error) =>
  sendSafeServerError(res, '[draftRoutes] request failed:', error, 'Unable to process drafts request');

const parseBoundedInt = (value, fallback, max) => {
  const parsed = Number.parseInt(value, 10);
  const safeValue = Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  return Math.min(safeValue, max);
};

const getDraftFilter = (req) => {
  const isAdmin = req.user.role === 'admin';
  return isAdmin ? { isDraft: true } : { author: req.user._id, isDraft: true };
};

const getFreshDraftFilter = (filter) => ({
  ...filter,
  $or: [
    { isScheduled: true },
    { updatedAt: { $gte: new Date(Date.now() - DRAFT_TTL_MS) } },
  ],
});

// Get draft counts without mutating draft data.
router.get('/summary', protect, async (req, res) => {
  try {
    const filter = getFreshDraftFilter(getDraftFilter(req));
    const [blogs, shorts, articles] = await Promise.all([
      Blog.countDocuments(filter).maxTimeMS(DRAFT_QUERY_MAX_TIME_MS),
      Short.countDocuments(filter).maxTimeMS(DRAFT_QUERY_MAX_TIME_MS),
      Article.countDocuments(filter).maxTimeMS(DRAFT_QUERY_MAX_TIME_MS),
    ]);

    res.json({
      success: true,
      counts: { blogs, shorts, articles },
      total: blogs + shorts + articles,
    });
  } catch (error) {
    return sendDraftServerError(res, error);
  }
});

// Bounded editor pages. Keep private content scoped to the writer, including for admins.
const { encodeCursor, decodeCursor, buildDescendingCursorFilter } = require('../utils/cursorPagination');
router.get('/editor', protect, async (req, res) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const limit = parseBoundedInt(req.query.limit, DRAFT_LIST_DEFAULT_LIMIT, DRAFT_LIST_MAX_LIMIT);
    const cursor = req.query.cursor && decodeCursor(req.query.cursor);
    const { q = '', filter = 'all' } = req.query;
    if ((req.query.cursor && !cursor) || typeof q !== 'string' || q.length > 160 ||
        !['all', 'drafts', 'scheduled', 'blogs', 'shorts', 'articles'].includes(filter)) {
      return res.status(400).json({ message: 'Invalid draft filters.' });
    }
    const base = getFreshDraftFilter({ author: req.user._id, isDraft: true });
    const search = q.trim() && new RegExp(q.trim().replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'), 'i');
    const results = await Promise.all([Blog, Short, Article].map(async Model => {
      const kind = Model.modelName.toLowerCase() + 's';
      const where = [{ ...base }];
      if (cursor) where.push(buildDescendingCursorFilter(cursor, 'updatedAt'));
      if (filter === 'scheduled' || filter === 'drafts') where.push({ isScheduled: filter === 'scheduled' });
      if (search) where.push({ $or: ['title','content','tags','subheading','subcategory'].map(key => ({ [key]: search })) });
      const include = ['all','scheduled','drafts',kind].includes(filter);
      const [rows, summary] = await Promise.all([
        include ? Model.find({ $and: where }).select('title content tags updatedAt wordCount isScheduled scheduledPublishDate subheading subcategory')
          .sort({ updatedAt: -1, _id: -1 }).limit(limit + 1).maxTimeMS(DRAFT_QUERY_MAX_TIME_MS).lean() : [],
        cursor ? [] : Model.aggregate([
          { $match: base },
          { $group: { _id: null, count: { $sum: 1 }, words: { $sum: '$wordCount' },
            scheduled: { $sum: { $cond: ['$isScheduled', 1, 0] } } } }
        ]).option({ maxTimeMS: DRAFT_QUERY_MAX_TIME_MS })
      ]);
      return { kind, summary: summary[0], rows: rows.map(row => ({ ...row,
        content: (row.content || '').slice(0, 300), isArticle: Model === Article, isShortBlog: Model === Short })) };
    }));
    const items = results.flatMap(result => result.rows).sort((a,b) =>
      b.updatedAt - a.updatedAt || String(b._id).localeCompare(String(a._id)));
    const drafts = items.slice(0,limit);
    const tail = drafts.at(-1);
    const nextCursor = items.length > limit ? encodeCursor({ createdAt: tail.updatedAt, id: tail._id }) : null;
    const stats = { all: 0, scheduled: 0, totalWords: 0 };
    for (const { kind, summary } of results) {
      stats[kind] = summary?.count || 0;
      stats.all += stats[kind];
      stats.scheduled += summary?.scheduled || 0;
      stats.totalWords += summary?.words || 0;
    }
    stats.drafts = stats.all - stats.scheduled;
    res.json({ success: true, drafts, nextCursor, ...(cursor ? {} : { stats }) });
  } catch (error) {
    return sendDraftServerError(res, error);
  }
});

// Get all drafts (blogs + shorts + articles combined)
router.get('/', protect, async (req, res) => {
  try {
    const filter = getDraftFilter(req);
    const limit = parseBoundedInt(req.query.limit, DRAFT_LIST_DEFAULT_LIMIT, DRAFT_LIST_MAX_LIMIT);

    // Auto-delete old drafts (42 hours)
    const fortyTwoHoursAgo = new Date(Date.now() - DRAFT_TTL_MS);
    const oldFilter = { ...filter, isScheduled: false, updatedAt: { $lt: fortyTwoHoursAgo } };

    await Promise.all([
      cleanupOldDraftBatch({
        Model: Blog,
        commentField: 'blog',
        notificationField: 'blog',
        filter: oldFilter,
        limit: DRAFT_CLEANUP_BATCH_LIMIT,
        maxTimeMS: DRAFT_QUERY_MAX_TIME_MS
      }),
      cleanupOldDraftBatch({
        Model: Short,
        commentField: 'short',
        filter: oldFilter,
        limit: DRAFT_CLEANUP_BATCH_LIMIT,
        maxTimeMS: DRAFT_QUERY_MAX_TIME_MS
      }),
      cleanupOldDraftBatch({
        Model: Article,
        commentField: 'article',
        filter: oldFilter,
        limit: DRAFT_CLEANUP_BATCH_LIMIT,
        maxTimeMS: DRAFT_QUERY_MAX_TIME_MS
      })
    ]);

    // Fetch remaining drafts
    const blogDrafts = await Blog.find(filter)
      .populate('author', 'username profileImage')
      .sort({ updatedAt: -1, _id: -1 })
      .limit(limit)
      .maxTimeMS(DRAFT_QUERY_MAX_TIME_MS);

    const shortDrafts = await Short.find(filter)
      .populate('author', 'username profileImage')
      .sort({ updatedAt: -1, _id: -1 })
      .limit(limit)
      .maxTimeMS(DRAFT_QUERY_MAX_TIME_MS);

    const articleDrafts = await Article.find(filter)
      .populate('author', 'username profileImage')
      .sort({ updatedAt: -1, _id: -1 })
      .limit(limit)
      .maxTimeMS(DRAFT_QUERY_MAX_TIME_MS);

    // Mark types
    const markedShorts = shortDrafts.map(short => ({
      ...short.toObject(),
      isShortBlog: true
    }));

    const markedArticles = articleDrafts.map(article => ({
      ...article.toObject(),
      isArticle: true
    }));

    // Combine and sort
    const allDrafts = [...blogDrafts, ...markedShorts, ...markedArticles].sort((a, b) =>
      new Date(b.updatedAt) - new Date(a.updatedAt)
    ).slice(0, limit);

    res.json({
      success: true,
      drafts: allDrafts,
      pagination: {
        mode: 'limit',
        limit
      }
    });
  } catch (error) {
    return sendDraftServerError(res, error);
  }
});

module.exports = router;
