const express = require('express');
const router = express.Router();
const multer = require('multer');
const mongoose = require('mongoose');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { Readable } = require('stream');
const cloudinary = require('../utils/cloudinary');
const { protect } = require('../middleware/auth');
const {
  chatFileUploadLimiter,
  messageMediaAccessLimiter,
} = require('../middleware/uploadLimiters');
const Message = require('../models/Message');
const ChatMediaAsset = require('../models/ChatMediaAsset');
const ChatMediaViewReceipt = require('../models/ChatMediaViewReceipt');
const User = require('../models/User');
const Group = require('../models/Group');
const { getDocumentFileSignatureValidationError } = require('../utils/documentSignatures');
const { getImageFileSignatureValidationError } = require('../utils/imageSignatures');
const { getAudioVideoSignatureError } = require('../utils/chatMediaSignatures');
const { logError } = require('../utils/safeErrorLog');
const { decrypt, encrypt } = require('../utils/encryption');
const {
  normalizeFileName,
  normalizeOptionalFileCaption,
} = require('../utils/messageValidation');
const { sanitizeMessageMediaForDelivery } = require('../utils/messageMediaAccess');
const {
  isChatPhase2FeatureEnabled,
  isChatPhase4FeatureEnabled,
  isSavedMediaEnabled,
  isMediaForwardTargetEnabled,
  isOrderedChatEnabled,
} = require('../utils/chatFeatureFlags');
const { ensureDirectConversation, ensureSavedConversation, requireActiveConversationMember } = require('../services/conversationFoundationService');
const { claimMediaDeletion, deleteClaimedMedia } = require('../services/chatMediaLifecycleService');
const { getMediaGrant, readVisibleMediaLink, unexpiredMedia } = require('../services/chatMediaReadService');
const { prepareMediaCopies } = require('../services/savedMediaCopyService');
const { readMediaForwardTarget } = require('../services/chatForwardSourceService');
const {
  assertChannelPermission,
  getChannelContext,
} = require('../services/channelFoundationService');

const chatFileMaxMb = Math.max(1, Number(process.env.CHAT_FILE_UPLOAD_MAX_MB) || 50);
const chatFileTempDir = path.resolve(
  process.env.CHAT_FILE_UPLOAD_TEMP_DIR || path.join(__dirname, '..', 'tmp', 'chat-files')
);
fs.mkdirSync(chatFileTempDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, chatFileTempDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    cb(null, `${unique}${ext}`);
  }
});
const allowedFileExtensions = new Set([
  '.jpeg', '.jpg', '.png', '.gif', '.webp',
  '.pdf', '.doc', '.docx', '.txt', '.xls', '.xlsx', '.ppt', '.pptx', '.zip', '.rar'
]);
const richMediaExtensions = new Set(['.mp4', '.webm', '.mp3', '.m4a', '.ogg', '.wav']);
const richMediaMimeTypes = new Set(['video/mp4', 'video/webm', 'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/wav', 'audio/x-wav']);
const allowedFileMimeTypes = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/zip',
  'application/x-zip-compressed',
  'application/vnd.rar',
  'application/x-rar-compressed'
]);
const chatImageMimeTypes = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);
const chatDocumentMimeTypes = new Set(
  [...allowedFileMimeTypes].filter((mime) => !chatImageMimeTypes.has(mime))
);
const upload = multer({
  storage,
  limits: { fileSize: chatFileMaxMb * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = String(file.mimetype || '').toLowerCase();
    
    const legacyAllowed = allowedFileExtensions.has(ext) && allowedFileMimeTypes.has(mime);
    const secureRichAllowed = isChatPhase2FeatureEnabled('richMessages') && isChatPhase2FeatureEnabled('mediaPipeline') && richMediaExtensions.has(ext) && richMediaMimeTypes.has(mime);
    if (legacyAllowed || secureRichAllowed) {
      return cb(null, true);
    }
    cb(new Error('Only images and documents are allowed'));
  }
});

const getFileUploadErrorMessage = (error) => {
  if (error.code === 'LIMIT_FILE_SIZE') {
    return `File must be ${chatFileMaxMb}MB or smaller`;
  }
  if (error.message === 'Only images and documents are allowed') {
    return error.message;
  }
  return 'Invalid file upload';
};

const cleanupTempFile = async (filePath) => {
  if (!filePath) return;
  try {
    await fs.promises.unlink(filePath);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      logError('Chat file temp cleanup error:', error);
    }
  }
};

const messageMediaUrlTtlSeconds = Math.max(
  60,
  Math.min(60 * 60, Number(process.env.MESSAGE_MEDIA_URL_TTL_SECONDS) || 300)
);
const messageQueryMaxTimeMs = Math.max(
  100,
  Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000
);

const inferCloudinaryFormat = (message) => {
  const storedFormat = String(message?.cloudinaryFormat || '').trim().toLowerCase();
  if (/^[a-z0-9]+$/.test(storedFormat)) return storedFormat;

  const extension = path.extname(message?.fileName || '').replace(/^\./, '').toLowerCase();
  if (/^[a-z0-9]+$/.test(extension)) return extension;

  const mimeSubtype = String(message?.mimeType || '').split('/')[1]?.split(/[;+]/)[0]?.toLowerCase();
  if (mimeSubtype === 'jpeg') return 'jpg';
  return /^[a-z0-9]+$/.test(mimeSubtype || '') ? mimeSubtype : 'bin';
};

const canAccessMessageMedia = async (message, userId) => {
  const normalizedUserId = String(userId || '');
  if (!message || !normalizedUserId || message.deletedForEveryone) return false;
  if (
    String(message.sender || '') === normalizedUserId ||
    String(message.receiver || '') === normalizedUserId
  ) {
    return true;
  }
  if (!message.group) return false;
  return Boolean(await Group.exists({ _id: message.group, members: userId })
    .maxTimeMS(messageQueryMaxTimeMs));
};

router.get('/messages/:messageId/access', protect, messageMediaAccessLimiter, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.messageId)) {
      return res.status(400).json({ success: false, message: 'Invalid media request' });
    }

    const message = await Message.findOne({
      _id: req.params.messageId, deletedBy: { $ne: req.user._id }, ...unexpiredMedia(),
    })
      .select('+cloudinaryPublicId +cloudinaryResourceType +cloudinaryDeliveryType +cloudinaryFormat')
      .maxTimeMS(messageQueryMaxTimeMs);
    if (!message || message.viewOnce || !(await canAccessMessageMedia(message, req.user._id))) {
      return res.status(404).json({ success: false, message: 'Media not found' });
    }
    if (!['voice', 'image', 'document'].includes(message.type)) {
      return res.status(404).json({ success: false, message: 'Media not found' });
    }
    const grant = getMediaGrant({ expiresAt: message.expiresAt, maxSeconds: messageMediaUrlTtlSeconds });
    if (!grant) return res.status(404).json({ success: false, message: 'Media not found' });

    let url = '';
    if (message.cloudinaryPublicId) {
      url = cloudinary.utils.private_download_url(
        message.cloudinaryPublicId,
        inferCloudinaryFormat(message),
        {
          expires_at: grant.expiresAt,
          resource_type: message.cloudinaryResourceType || (message.type === 'voice' ? 'video' : 'raw'),
          type: message.cloudinaryDeliveryType || 'upload',
          attachment: message.type === 'document',
        }
      );
    } else if (!message.expiresAt) {
      url = String(message.voiceUrl || message.fileUrl || '').trim();
    }

    if (!/^https:\/\//i.test(url) || url.length > 8192) {
      return res.status(404).json({ success: false, message: 'Media not found' });
    }

    res.set('Cache-Control', 'private, no-store');
    return res.json({ success: true, url, expiresIn: grant.expiresIn });
  } catch (error) {
    logError('Message media access error:', error);
    return res.status(500).json({ success: false, message: 'Unable to access media' });
  }
});

router.get('/assets/:assetId', protect, messageMediaAccessLimiter, async (req, res) => {
  try {
    if (!isChatPhase2FeatureEnabled('richMessages') || !isChatPhase2FeatureEnabled('mediaPipeline')) {
      return res.status(404).json({ success: false, message: 'Media asset not found' });
    }
    if (!mongoose.isValidObjectId(req.params.assetId)) {
      return res.status(400).json({ success: false, message: 'Invalid media request' });
    }
    const asset = await ChatMediaAsset.findById(req.params.assetId).maxTimeMS(messageQueryMaxTimeMs);
    if (!asset) return res.status(404).json({ success: false, message: 'Media asset not found' });
    await readVisibleMediaLink({ asset, userId: req.user._id });
    res.set('Cache-Control', 'private, no-store');
    return res.json({
      success: true,
      asset: {
        id: asset._id,
        kind: asset.kind,
        status: asset.status,
        mimeType: asset.mimeType,
        originalName: asset.originalName,
        byteSize: asset.byteSize,
        width: asset.width,
        height: asset.height,
        durationMs: asset.durationMs,
        readyAt: asset.readyAt,
      }
    });
  } catch (error) {
    if ([403, 404].includes(error.statusCode)) return res.status(404).json({ success: false, message: 'Media asset not found' });
    logError('Media asset status error:', error);
    return res.status(500).json({ success: false, message: 'Unable to access media asset' });
  }
});

router.get('/assets/:assetId/access', protect, messageMediaAccessLimiter, async (req, res) => {
  try {
    if (!isChatPhase2FeatureEnabled('richMessages') || !isChatPhase2FeatureEnabled('mediaPipeline') || !mongoose.isValidObjectId(req.params.assetId)) return res.status(404).json({ success: false, message: 'Media not found' });
    const asset = await ChatMediaAsset.findOne({ _id: req.params.assetId, status: 'ready', message: { $ne: null } })
      .select('+storageKey +providerMetadata.resourceType +providerMetadata.deliveryType +providerMetadata.format').maxTimeMS(messageQueryMaxTimeMs);
    if (!asset) return res.status(404).json({ success: false, message: 'Media not found' });
    const { message: activeMessage, contentProtectionEnabled } = await readVisibleMediaLink({ asset, userId: req.user._id });
    if (!activeMessage || asset.storageProvider !== 'cloudinary') return res.status(404).json({ success: false, message: 'Media not found' });
    const isSender = String(activeMessage.sender) === String(req.user._id);
    const downloadAllowed = (
      activeMessage.allowDownload !== false
      && !activeMessage.viewOnce
      && !contentProtectionEnabled
    );
    const accessTtl = activeMessage.viewOnce ? Math.min(30, messageMediaUrlTtlSeconds) : messageMediaUrlTtlSeconds;
    const grant = getMediaGrant({ expiresAt: activeMessage.expiresAt, maxSeconds: accessTtl });
    if (!grant) return res.status(404).json({ success: false, message: 'Media not found' });
    const url = cloudinary.utils.private_download_url(asset.storageKey, asset.providerMetadata?.format || 'bin', {
      expires_at: grant.expiresAt,
      resource_type: asset.providerMetadata?.resourceType || 'raw',
      type: asset.providerMetadata?.deliveryType || 'authenticated',
      attachment: asset.kind === 'document' && downloadAllowed,
    });
    if (activeMessage.viewOnce && !isSender) {
      try { await ChatMediaViewReceipt.create({ message: activeMessage._id, viewer: req.user._id, consumedAt: new Date() }); }
      catch (error) { if (error.code === 11000) return res.status(404).json({ success: false, message: 'View-once media is no longer available' }); throw error; }
    }
    res.set('Cache-Control', 'private, no-store');
    return res.json({
      success: true,
      url,
      expiresIn: grant.expiresIn,
      viewOnce: Boolean(activeMessage.viewOnce),
      allowDownload: downloadAllowed,
      contentProtectionEnabled,
    });
  } catch (error) {
    if ([403, 404].includes(error.statusCode)) return res.status(404).json({ success: false, message: 'Media not found' });
    logError('Normalized media access error:', error);
    return res.status(500).json({ success: false, message: 'Unable to access media' });
  }
});

router.get('/assets/:assetId/derivatives/:variant', protect, messageMediaAccessLimiter, async (req, res) => {
  try {
    const variant = String(req.params.variant || '');
    if (!['preview', 'playback'].includes(variant) || !isChatPhase2FeatureEnabled('richMessages') || !isChatPhase2FeatureEnabled('mediaPipeline') || !mongoose.isValidObjectId(req.params.assetId)) return res.status(404).end();
    const asset = await ChatMediaAsset.findOne({ _id: req.params.assetId, status: 'ready', message: { $ne: null }, 'derivatives.status': 'ready' })
      .select('+storageKey +providerMetadata.resourceType +providerMetadata.deliveryType +derivatives.previewFormat +derivatives.previewTransformation +derivatives.playbackFormat +derivatives.playbackTransformation').maxTimeMS(messageQueryMaxTimeMs);
    if (!asset || asset.storageProvider !== 'cloudinary') return res.status(404).end();
    const { message: activeMessage } = await readVisibleMediaLink({ asset, userId: req.user._id });
    if (!activeMessage || activeMessage.viewOnce || (activeMessage.expiresAt && activeMessage.expiresAt.getTime() <= Date.now())) return res.status(404).end();
    const format = variant === 'preview' ? asset.derivatives?.previewFormat : asset.derivatives?.playbackFormat;
    const transformation = variant === 'preview' ? asset.derivatives?.previewTransformation : asset.derivatives?.playbackTransformation;
    if (!format || !transformation) return res.status(404).end();
    const providerUrl = cloudinary.url(asset.storageKey, { secure: true, sign_url: true, type: asset.providerMetadata?.deliveryType || 'authenticated', resource_type: asset.providerMetadata?.resourceType || (variant === 'preview' ? 'image' : 'video'), format, transformation });
    const upstream = await fetch(providerUrl, { headers: req.get('range') ? { range: req.get('range') } : {}, signal: AbortSignal.timeout(Math.max(5000, Number(process.env.CHAT_MEDIA_DOWNLOAD_TIMEOUT_MS) || 120000)) });
    if (!upstream.ok && upstream.status !== 206) return res.status(404).end();
    const contentType = String(upstream.headers.get('content-type') || '');
    const allowedType = variant === 'preview' ? contentType.startsWith('image/') : /^(audio|video)\//.test(contentType);
    if (!allowedType || !upstream.body) return res.status(502).end();
    res.status(upstream.status);
    ['content-type', 'content-length', 'content-range', 'accept-ranges'].forEach(header => { const value = upstream.headers.get(header); if (value) res.set(header, value); });
    res.set('Cache-Control', 'private, no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    return Readable.fromWeb(upstream.body).pipe(res);
  } catch (error) {
    if ([403, 404].includes(error.statusCode)) return res.status(404).end();
    logError('Normalized media derivative access error:', error);
    return res.status(500).end();
  }
});

router.delete('/assets/:assetId', protect, chatFileUploadLimiter, async (req, res) => {
  try {
    if (!isChatPhase2FeatureEnabled('richMessages') || !isChatPhase2FeatureEnabled('mediaPipeline') || !mongoose.isValidObjectId(req.params.assetId)) return res.status(404).json({ message: 'Media asset not found' });
    const asset = await claimMediaDeletion(
      { _id: req.params.assetId, owner: req.user._id, $or: [
        { status: 'pending_upload', forwardCopy: { $exists: false } },
        { status: { $in: ['processing', 'ready'] } },
      ] },
      new Date(), { cancelledByOwner: true },
    );
    if (!asset) return res.status(404).json({ message: 'Media asset not found' });
    if (!await deleteClaimedMedia(asset)) return res.status(409).json({ message: 'Media cancellation is still being processed' });
    return res.json({ success: true });
  } catch (error) {
    logError('Media asset cancellation error:', error);
    return res.status(500).json({ message: 'Unable to cancel media asset' });
  }
});

const handleFileUpload = (req, res, next) => {
  upload.single('file')(req, res, (error) => {
    if (!error) return next();
    const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    return res.status(status).json({
      message: getFileUploadErrorMessage(error)
    });
  });
};

const savedUploadGate = (req, res, next) => {
  if (!isSavedMediaEnabled()) return res.status(404).json({ message: 'Saved media uploads are unavailable' });
  if (!isOrderedChatEnabled()) return res.status(503).json({ message: 'Ordered messaging is required for media messages' });
  return next();
};

const uploadChatFile = savedUpload => async (req, res) => {
  try {
    const { receiverId, caption, channelKey } = req.body || {};
    const senderId = req.user._id;
    const channelUpload = Boolean(String(channelKey || '').trim());
    const secureMediaEnabled = savedUpload || (isChatPhase2FeatureEnabled('richMessages') && isChatPhase2FeatureEnabled('mediaPipeline'));
    let channelContext = null;
    let savedConversation = null;
    let sender = null;
    let receiver = null;

    if (!req.file) {
      return res.status(400).json({ message: 'No file uploaded' });
    }
    if (savedUpload) {
      if (receiverId != null || channelKey != null || req.body?.conversationId != null) {
        return res.status(400).json({ message: 'Saved media uploads do not accept a recipient or conversation ID' });
      }
      savedConversation = await ensureSavedConversation({ userId: senderId });
      await requireActiveConversationMember({ conversationId: savedConversation._id, userId: senderId });
    } else if (channelUpload) {
      if (
        !isChatPhase4FeatureEnabled('channelRichPosts')
        || !isChatPhase2FeatureEnabled('richMessages')
        || !isChatPhase2FeatureEnabled('mediaPipeline')
      ) {
        return res.status(404).json({ message: 'Channel media uploads are unavailable' });
      }
      try {
        channelContext = await getChannelContext({
          channelKey,
          userId: senderId,
        });
        assertChannelPermission({
          context: channelContext,
          permission: 'publishPosts',
        });
      } catch (error) {
        const status = Number(error?.statusCode || error?.status);
        return res.status(Number.isInteger(status) ? status : 500).json({
          message: Number.isInteger(status)
            ? error.message
            : 'Unable to authorize channel media upload',
          ...(error?.code ? { code: error.code } : {}),
        });
      }
    } else {
      if (!mongoose.isValidObjectId(receiverId)) {
        return res.status(400).json({ message: 'Valid receiver is required' });
      }
      if (receiverId === senderId.toString()) {
        return res.status(400).json({ message: 'Cannot send files to yourself' });
      }
      [sender, receiver] = await Promise.all([
        User.findById(senderId).select('blockedUsers').maxTimeMS(messageQueryMaxTimeMs),
        User.findById(receiverId).select('blockedUsers').maxTimeMS(messageQueryMaxTimeMs)
      ]);
      if (!receiver) {
        return res.status(404).json({ message: 'Receiver not found' });
      }
      if (receiver.blockedUsers?.some(userId => userId.toString() === senderId.toString())) {
        return res.status(403).json({ message: 'You cannot send files to this user' });
      }
      if (sender?.blockedUsers?.some(userId => userId.toString() === receiverId)) {
        return res.status(403).json({ message: 'You have blocked this user' });
      }
    }

    // Determine message type
    const normalizedMime = String(req.file.mimetype || '').toLowerCase();
    const isImage = chatImageMimeTypes.has(normalizedMime);
    const isVideo = normalizedMime.startsWith('video/');
    const isAudio = normalizedMime.startsWith('audio/');
    const requestedMediaKind = String(req.body.mediaKind || '').toLowerCase();
    if (requestedMediaKind === 'gif' && (!secureMediaEnabled || normalizedMime !== 'image/gif')) return res.status(400).json({ message: 'GIF messages require a GIF image' });
    if (requestedMediaKind === 'sticker' && (!secureMediaEnabled || !['image/png', 'image/webp'].includes(normalizedMime) || req.file.size > 512 * 1024)) return res.status(400).json({ message: 'Stickers must be PNG or WebP and 512KB or smaller' });
    if (requestedMediaKind === 'video_note' && (!secureMediaEnabled || !['video/webm', 'video/mp4'].includes(normalizedMime))) return res.status(400).json({ message: 'Video notes require a WebM or MP4 recording' });
    const messageType = requestedMediaKind === 'gif' ? 'gif' : requestedMediaKind === 'sticker' ? 'sticker' : isImage ? 'image' : isVideo ? (requestedMediaKind === 'video_note' ? 'video_note' : 'video') : isAudio ? 'audio' : 'document';
    const captionValidation = normalizeOptionalFileCaption(caption);
    if (captionValidation.error) {
      return res.status(400).json({ message: captionValidation.error });
    }
    const safeCaption = captionValidation.value;
    const safeFileName = normalizeFileName(req.file.originalname, `chat-${messageType === 'image' ? 'image' : 'file'}`);

    if (isImage) {
      const signatureError = await getImageFileSignatureValidationError(req.file, chatImageMimeTypes);
      if (signatureError) {
        return res.status(400).json({ message: signatureError });
      }
    } else if (isVideo || isAudio) {
      const signatureError = await getAudioVideoSignatureError(req.file);
      if (signatureError) return res.status(400).json({ message: signatureError });
    } else {
      const signatureError = await getDocumentFileSignatureValidationError(req.file, chatDocumentMimeTypes);
      if (signatureError) {
        return res.status(400).json({ message: signatureError });
      }
    }

    let result;
    try {
      result = await cloudinary.uploader.upload(req.file.path, {
        resource_type: 'auto',
        type: 'authenticated',
        folder: `chat-files/${messageType}s`,
        public_id: `${Date.now()}-${crypto.randomBytes(16).toString('hex')}`
      });
    } catch (cloudinaryError) {
      logError('Cloudinary upload error:', cloudinaryError);
      return res.status(500).json({ message: 'Failed to upload file' });
    }

    if (messageType === 'sticker' && (!result.width || !result.height || result.width > 512 || result.height > 512)) {
      await cloudinary.uploader.destroy(result.public_id, { ...(result.resource_type ? { resource_type: result.resource_type } : {}), type: 'authenticated' }).catch(() => {});
      return res.status(400).json({ message: 'Stickers must be no larger than 512 by 512 pixels' });
    }
    if (messageType === 'video_note' && (!Number.isFinite(Number(result.duration)) || Number(result.duration) <= 0 || Number(result.duration) > 60.5)) {
      await cloudinary.uploader.destroy(result.public_id, { ...(result.resource_type ? { resource_type: result.resource_type } : {}), type: 'authenticated' }).catch(() => {});
      return res.status(400).json({ message: 'Video notes must be 60 seconds or shorter' });
    }

    if (secureMediaEnabled) {
      try {
        const conversation = savedConversation || channelContext?.conversation
          || await ensureDirectConversation({ leftUserId: senderId, rightUserId: receiverId });
        const checksumSha256 = await new Promise((resolve, reject) => {
          const digest = crypto.createHash('sha256');
          const stream = fs.createReadStream(req.file.path);
          stream.on('error', reject);
          stream.on('data', chunk => digest.update(chunk));
          stream.on('end', () => resolve(digest.digest('hex')));
        });
        const asset = await ChatMediaAsset.create({
          owner: senderId,
          ...(savedUpload ? { ownerOnly: true } : {}),
          conversation: conversation._id,
          kind: messageType,
          status: 'processing',
          storageProvider: 'cloudinary',
          storageKey: result.public_id,
          providerMetadata: { resourceType: result.resource_type, deliveryType: 'authenticated', format: result.format || path.extname(req.file.originalname || '').replace(/^\./, '') },
          mimeType: req.file.mimetype,
          originalName: safeFileName,
          byteSize: req.file.size,
          width: result.width || null,
          height: result.height || null,
          checksumSha256,
        });
        res.set('Cache-Control', 'private, no-store');
        return res.status(202).json({
          processing: true,
          asset: { id: asset._id, kind: asset.kind, status: asset.status, mimeType: asset.mimeType, originalName: asset.originalName, byteSize: asset.byteSize }
        });
      } catch (assetError) {
        await cloudinary.uploader.destroy(result.public_id, { ...(result.resource_type ? { resource_type: result.resource_type } : {}), type: 'authenticated' }).catch(() => {});
        logError('Media asset creation error:', assetError);
        return res.status(500).json({ message: 'Failed to prepare secure media' });
      }
    }

    try {
      const message = await Message.create({
        sender: senderId,
        receiver: receiverId,
        type: messageType,
        content: encrypt(safeCaption || `[${messageType === 'image' ? 'Image' : 'File'}]`),
        caption: safeCaption ? encrypt(safeCaption) : null,
        fileUrl: '',
        fileName: safeFileName,
        fileSize: req.file.size,
        mimeType: req.file.mimetype,
        cloudinaryPublicId: result.public_id,
        cloudinaryResourceType: result.resource_type,
        cloudinaryDeliveryType: 'authenticated',
        cloudinaryFormat: result.format || path.extname(req.file.originalname || '').replace(/^\./, ''),
        encrypted: true,
        delivered: true
      });

      await message.populate('sender', 'username name profileImage');

      const safeMessage = sanitizeMessageMediaForDelivery(message);
      safeMessage.content = decrypt(safeMessage.content);
      safeMessage.caption = safeMessage.caption ? decrypt(safeMessage.caption) : null;
      const io = req.app.get('io');
      if (io) io.to(`user:${receiverId}`).emit('message:receive', safeMessage);

      res.status(201).json({ message: safeMessage });
    } catch (dbError) {
      await cloudinary.uploader.destroy(
        result.public_id,
        {
          ...(result.resource_type ? { resource_type: result.resource_type } : {}),
          type: 'authenticated',
        }
      ).catch(() => {});
      logError('Database error:', dbError);
      res.status(500).json({ message: 'Failed to save message' });
    }
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ message: error.message });
    logError('File upload error:', error);
    res.status(500).json({ message: 'Failed to upload file' });
  } finally {
    await cleanupTempFile(req.file?.path);
  }
};

router.post('/', protect, chatFileUploadLimiter, handleFileUpload, uploadChatFile(false));
router.post('/saved', protect, chatFileUploadLimiter, savedUploadGate, handleFileUpload, uploadChatFile(true));
const prepareForwardedMedia = type => async (req, res) => {
  if (!isMediaForwardTargetEnabled(type)) return res.status(404).json({ message: 'Attachment forwarding is unavailable' });
  if (!isOrderedChatEnabled()) return res.status(503).json({ message: 'Ordered messaging is required for attachment forwarding' });
  try {
    const { messageIds, clientMessageId } = req.body || {};
    const target = readMediaForwardTarget(req.body, type);
    const assets = await prepareMediaCopies({ userId: req.user._id, ...target, messageIds, clientMessageId: clientMessageId || req.get('Idempotency-Key') });
    res.set('Cache-Control', 'private, no-store');
    return res.status(202).json({ assets });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ message: error.message, code: error.code });
    logError('Attachment copy preparation failed:', error);
    return res.status(500).json({ message: 'Unable to prepare attachment copies' });
  }
};
router.post('/saved/forward', protect, chatFileUploadLimiter, prepareForwardedMedia('saved'));
router.post('/forward', protect, chatFileUploadLimiter, prepareForwardedMedia('direct'));
router.post('/group/forward', protect, chatFileUploadLimiter, prepareForwardedMedia('group'));
router.post('/topic/forward', protect, chatFileUploadLimiter, prepareForwardedMedia('topic'));

module.exports = router;
