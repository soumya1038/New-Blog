const mongoose = require('mongoose');
const Preferences = require('../models/ReadingPreferences');
const Blog = require('../models/Blog');
const { isBlockedBetweenUsers } = require('../utils/userVisibility');

const reasons = ['Not relevant', 'Too repetitive', 'Low quality', 'Misleading', 'Uncomfortable', 'Other'];
const activeAt = now => ({ $filter: { input: { $ifNull: ['$hidden', []] }, as: 'item',
  cond: { $or: [{ $eq: ['$$item.expiresAt', null] }, { $gt: ['$$item.expiresAt', now] }] } } });
const publicItems = items => items.map(({ _id, scope, label, expiresAt }) => ({ _id, scope, label, expiresAt }));

async function loadHidden(userId) {
  if (!userId) return [];
  const doc = await Preferences.findById(userId).select('-hidden.detail -hidden.reason').maxTimeMS(3000).lean();
  const now = Date.now();
  return (doc?.hidden || []).filter(item => !item.expiresAt || item.expiresAt.getTime() > now);
}

function filterRecommendations(hidden, kind, filter = {}) {
  const targets = scope => hidden.filter(entry => entry.scope === scope).map(entry => entry.target);
  const authors = targets('author');
  const posts = targets('post');
  const topics = targets('topic');
  const exclude = {};
  if (authors.length) exclude.author = { $nin: authors };
  if (kind === 'blog' && posts.length) exclude._id = { $nin: posts };
  if (topics.length) exclude.category = { $nin: topics };
  return Object.keys(exclude).length ? { $and: [filter, exclude] } : filter;
}

async function publicBlog(id, user) {
  if (!mongoose.isObjectIdOrHexString(id)) return null;
  const blog = await Blog.findOne({ _id: id, isDraft: false, isScheduled: false })
    .select('author title category').populate('author', 'username blockedUsers').maxTimeMS(3000).lean();
  return blog?.author && !isBlockedBetweenUsers(user, blog.author) ? blog : null;
}

async function read(req, res) {
  res.set('Cache-Control', 'private, no-store');
  return res.json({ hidden: publicItems(await loadHidden(req.user._id)), reasons });
}

async function hide(req, res) {
  res.set('Cache-Control', 'private, no-store');
  const { scope, duration, reason, detail = '' } = req.body || {};
  if (!['post', 'author', 'topic'].includes(scope) || !['12h', '24h', 'always'].includes(duration) ||
      !reasons.includes(reason) || typeof detail !== 'string' || detail.length > 500 || detail.includes('\0')) {
    return res.status(400).json({ message: 'Check the scope, duration and reason.' });
  }
  const blog = await publicBlog(req.params.id, req.user);
  if (!blog) return res.status(404).json({ message: 'Post unavailable.' });
  if (String(blog.author._id) === String(req.user._id)) return res.status(403).json({ message: 'Choose another author’s post.' });
  const [target, label] = scope === 'post' ? [String(blog._id), blog.title]
    : scope === 'author' ? [String(blog.author._id), blog.author.username] : [blog.category, blog.category];
  if (!target) return res.status(400).json({ message: 'This choice is unavailable.' });
  const now = new Date();
  const expiresAt = duration === 'always' ? null : new Date(now.getTime() + parseInt(duration, 10) * 3600000);
  const item = { _id: new mongoose.Types.ObjectId(), scope, target, label: label.slice(0, 140), reason,
    detail: detail.trim(), expiresAt };
  // One atomic document per reader. A retry cannot extend a hide, or turn it into a permanent one.
  const pipeline = [
    { $set: { hidden: activeAt(now) } },
    { $set: { hidden: { $cond: [
      { $or: [
        { $gte: [{ $size: '$hidden' }, 200] },
        { $anyElementTrue: [{ $map: { input: '$hidden', as: 'h', in: { $and: [
          { $eq: ['$$h.scope', scope] }, { $eq: ['$$h.target', { $literal: target }] }
        ] } } }] }
      ] }, '$hidden', { $concatArrays: ['$hidden', { $literal: [item] }] }
    ] } } }
  ];
  const query = { _id: new mongoose.Types.ObjectId(String(req.user._id)) };
  const result = await Preferences.collection.findOneAndUpdate(query, pipeline,
    { upsert: true, returnDocument: 'after', includeResultMetadata: false, maxTimeMS: 3000 });
  const saved = result.hidden.find(h => h.scope === scope && h.target === target);
  if (!saved) return res.status(409).json({ message: 'Remove an existing preference to add another.' });
  return res.json({ hidden: publicItems(result.hidden), saved: publicItems([saved])[0] });
}

async function undo(req, res) {
  if (!mongoose.isObjectIdOrHexString(req.params.entry)) return res.sendStatus(400);
  await Preferences.updateOne({ _id: req.user._id }, { $pull: { hidden: { _id: req.params.entry } } }).maxTimeMS(3000);
  return res.sendStatus(204);
}

module.exports = { loadHidden, filterRecommendations, publicBlog, read, hide, undo };
