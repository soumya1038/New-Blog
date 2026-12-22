const mongoose = require('mongoose');
const ChatConversationPreference = require('../models/ChatConversationPreference');
const ChatFolder = require('../models/ChatFolder');
const ConversationMember = require('../models/ConversationMember');
const { isChatPhase2FeatureEnabled } = require('../utils/chatFeatureFlags');
const { logError } = require('../utils/safeErrorLog');

const queryMaxMs = Math.max(100, Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000);
const unavailable = res => res.status(404).json({ message: 'Chat organization is unavailable' });
const fail = (res, error) => { logError('[chat-organization] Request failed:', error); return res.status(500).json({ message: 'Server error' }); };
const normalizeFolderKey = value => String(value || '').trim().toLowerCase();

exports.listOrganization = async (req, res) => {
  try {
    if (!isChatPhase2FeatureEnabled('chatOrganization')) return unavailable(res);
    const memberships = await ConversationMember.find({ user: req.user._id, status: 'active' }).select('conversation').lean().maxTimeMS(queryMaxMs);
    const allowed = memberships.map(item => item.conversation);
    const [preferences, folders] = await Promise.all([
      ChatConversationPreference.find({ user: req.user._id, conversation: { $in: allowed } }).sort({ pinnedAt: -1, updatedAt: -1 }).lean().maxTimeMS(queryMaxMs),
      ChatFolder.find({ owner: req.user._id }).sort({ position: 1, _id: 1 }).lean().maxTimeMS(queryMaxMs),
    ]);
    return res.json({ preferences, folders });
  } catch (error) { return fail(res, error); }
};

exports.putConversationPreference = async (req, res) => {
  try {
    if (!isChatPhase2FeatureEnabled('chatOrganization')) return unavailable(res);
    if (!mongoose.isValidObjectId(req.params.conversationId)) return res.status(400).json({ message: 'Invalid conversation' });
    const membership = await ConversationMember.exists({ conversation: req.params.conversationId, user: req.user._id, status: 'active' }).maxTimeMS(queryMaxMs);
    if (!membership) return res.status(403).json({ message: 'Not an active conversation member' });
    const folderKeys = Array.isArray(req.body.folderKeys) ? [...new Set(req.body.folderKeys.map(normalizeFolderKey).filter(Boolean))] : null;
    if (folderKeys && folderKeys.length > 10) return res.status(400).json({ message: 'A conversation can belong to at most 10 folders' });
    if (folderKeys) {
      const ownedCount = await ChatFolder.countDocuments({ owner: req.user._id, key: { $in: folderKeys } }).maxTimeMS(queryMaxMs);
      if (ownedCount !== folderKeys.length) return res.status(400).json({ message: 'One or more chat folders are invalid' });
    }
    const expectedVersion = req.body.expectedVersion == null ? null : Number(req.body.expectedVersion);
    const existing = await ChatConversationPreference.findOne({ user: req.user._id, conversation: req.params.conversationId }).select('version').lean().maxTimeMS(queryMaxMs);
    if (existing && expectedVersion !== existing.version) return res.status(409).json({ message: 'Conversation organization changed on another device', currentVersion: existing.version });
    if (!existing && expectedVersion !== null) return res.status(409).json({ message: 'Conversation organization changed on another device' });
    const set = {};
    if (typeof req.body.archived === 'boolean') set.archived = req.body.archived;
    if (typeof req.body.pinned === 'boolean') set.pinnedAt = req.body.pinned ? new Date() : null;
    if (folderKeys) set.folderKeys = folderKeys;
    if (!Object.keys(set).length) return res.status(400).json({ message: 'No organization change supplied' });
    let preference;
    if (existing) preference = await ChatConversationPreference.findOneAndUpdate({ user: req.user._id, conversation: req.params.conversationId, version: existing.version }, { $set: set, $inc: { version: 1 } }, { returnDocument: 'after' }).lean().maxTimeMS(queryMaxMs);
    else {
      try { preference = (await ChatConversationPreference.create({ user: req.user._id, conversation: req.params.conversationId, ...set })).toObject(); }
      catch (error) { if (error.code === 11000) return res.status(409).json({ message: 'Conversation organization changed on another device' }); throw error; }
    }
    if (!preference) return res.status(409).json({ message: 'Conversation organization changed on another device' });
    return res.json({ preference });
  } catch (error) { return fail(res, error); }
};

exports.createFolder = async (req, res) => {
  try {
    if (!isChatPhase2FeatureEnabled('chatOrganization')) return unavailable(res);
    const key = normalizeFolderKey(req.body.key);
    const title = String(req.body.title || '').trim();
    if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(key) || !title || title.length > 40) return res.status(400).json({ message: 'Folder key or title is invalid' });
    const existingFolders = await ChatFolder.find({ owner: req.user._id }).select('position').lean().maxTimeMS(queryMaxMs);
    if (existingFolders.length >= 10) return res.status(409).json({ message: 'At most 10 chat folders are supported' });
    const usedPositions = new Set(existingFolders.map(folder => folder.position));
    const position = Array.from({ length: 10 }, (_, index) => index).find(index => !usedPositions.has(index));
    try {
      const folder = await ChatFolder.create({ owner: req.user._id, key, title, position });
      return res.status(201).json({ folder });
    } catch (error) { if (error.code === 11000) return res.status(409).json({ message: 'Folder key or position already exists' }); throw error; }
  } catch (error) { return fail(res, error); }
};

exports.updateFolder = async (req, res) => {
  try {
    if (!isChatPhase2FeatureEnabled('chatOrganization')) return unavailable(res);
    const key = normalizeFolderKey(req.params.key);
    const title = String(req.body.title || '').trim();
    const expectedVersion = Number(req.body.expectedVersion);
    if (!title || title.length > 40 || !Number.isInteger(expectedVersion) || expectedVersion < 1) return res.status(400).json({ message: 'Folder title or version is invalid' });
    const folder = await ChatFolder.findOneAndUpdate({ owner: req.user._id, key, version: expectedVersion }, { $set: { title }, $inc: { version: 1 } }, { returnDocument: 'after' }).lean().maxTimeMS(queryMaxMs);
    if (!folder) return res.status(409).json({ message: 'Folder changed on another device' });
    return res.json({ folder });
  } catch (error) { return fail(res, error); }
};

exports.deleteFolder = async (req, res) => {
  const session = await mongoose.startSession();
  try {
    if (!isChatPhase2FeatureEnabled('chatOrganization')) return unavailable(res);
    const key = normalizeFolderKey(req.params.key);
    let removed = false;
    await session.withTransaction(async () => {
      const folder = await ChatFolder.findOneAndDelete({ owner: req.user._id, key }, { session });
      if (!folder) return;
      removed = true;
      await ChatConversationPreference.updateMany({ user: req.user._id, folderKeys: key }, { $pull: { folderKeys: key }, $inc: { version: 1 } }, { session });
    });
    if (!removed) return res.status(404).json({ message: 'Folder not found' });
    return res.json({ deleted: true, key });
  } catch (error) { return fail(res, error); }
  finally { await session.endSession(); }
};
