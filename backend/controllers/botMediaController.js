const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const cloudinary = require('../utils/cloudinary');
const {
  getAudioVideoSignatureError,
} = require('../utils/chatMediaSignatures');
const {
  getDocumentFileSignatureValidationError,
} = require('../utils/documentSignatures');
const {
  getImageFileSignatureValidationError,
} = require('../utils/imageSignatures');
const { logError } = require('../utils/safeErrorLog');
const {
  authorizeBotMediaTarget,
  getBotMediaAsset,
  registerBotMediaAsset,
} = require('../services/botMediaService');

const imageMimeTypes = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
]);
const documentMimeTypes = new Set([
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
  'application/x-rar-compressed',
]);
const cleanupTemp = async filePath => {
  if (!filePath) return;
  try {
    await fs.promises.unlink(filePath);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      logError('[bot-media] temp cleanup failed:', error);
    }
  }
};
const checksumFile = filePath => new Promise((resolve, reject) => {
  const digest = crypto.createHash('sha256');
  const stream = fs.createReadStream(filePath);
  stream.on('error', reject);
  stream.on('data', chunk => digest.update(chunk));
  stream.on('end', () => resolve(digest.digest('hex')));
});
const determineKind = (file, requestedValue) => {
  const mimeType = String(file.mimetype || '').toLowerCase();
  const requested = String(requestedValue || '').trim().toLowerCase();
  if (requested === 'gif') {
    if (mimeType !== 'image/gif') throw Object.assign(
      new Error('GIF messages require a GIF image'),
      { statusCode: 400, code: 'BOT_MEDIA_KIND_INVALID' }
    );
    return 'gif';
  }
  if (requested === 'sticker') {
    if (
      !['image/png', 'image/webp'].includes(mimeType)
      || file.size > 512 * 1024
    ) {
      throw Object.assign(
        new Error('Stickers must be PNG or WebP and 512KB or smaller'),
        { statusCode: 400, code: 'BOT_MEDIA_KIND_INVALID' }
      );
    }
    return 'sticker';
  }
  if (requested === 'video_note') {
    if (!['video/webm', 'video/mp4'].includes(mimeType)) {
      throw Object.assign(
        new Error('Video notes require a WebM or MP4 recording'),
        { statusCode: 400, code: 'BOT_MEDIA_KIND_INVALID' }
      );
    }
    return 'video_note';
  }
  if (requested === 'voice') {
    if (!mimeType.startsWith('audio/')) {
      throw Object.assign(
        new Error('Voice messages require an audio file'),
        { statusCode: 400, code: 'BOT_MEDIA_KIND_INVALID' }
      );
    }
    return 'voice';
  }
  if (requested && !['image', 'video', 'audio', 'document'].includes(requested)) {
    throw Object.assign(
      new Error('Unsupported bot media kind'),
      { statusCode: 400, code: 'BOT_MEDIA_KIND_INVALID' }
    );
  }
  if (imageMimeTypes.has(mimeType)) return 'image';
  if (mimeType.startsWith('video/')) return 'video';
  if (mimeType.startsWith('audio/')) return 'audio';
  return 'document';
};
const validateSignature = async file => {
  const mimeType = String(file.mimetype || '').toLowerCase();
  if (imageMimeTypes.has(mimeType)) {
    return getImageFileSignatureValidationError(file, imageMimeTypes);
  }
  if (mimeType.startsWith('video/') || mimeType.startsWith('audio/')) {
    return getAudioVideoSignatureError(file);
  }
  return getDocumentFileSignatureValidationError(file, documentMimeTypes);
};
const errorResponse = (res, error) => {
  const status = Number(error.statusCode || 500);
  return res.status(status).json({
    ok: false,
    error: {
      code: error.code || 'BOT_MEDIA_REQUEST_FAILED',
      message: status >= 500 ? 'Bot media request failed' : error.message,
    },
  });
};

exports.uploadAsset = async (req, res) => {
  let uploaded = null;
  try {
    if (!req.file) {
      throw Object.assign(new Error('No file uploaded'), {
        statusCode: 400,
        code: 'BOT_MEDIA_FILE_REQUIRED',
      });
    }
    await authorizeBotMediaTarget({
      bot: req.bot,
      credential: req.botCredential,
      conversationId: req.body?.conversation_id,
      topicId: req.body?.topic_id,
    });
    const kind = determineKind(req.file, req.body?.media_kind);
    const signatureError = await validateSignature(req.file);
    if (signatureError) {
      throw Object.assign(new Error(signatureError), {
        statusCode: 400,
        code: 'BOT_MEDIA_SIGNATURE_INVALID',
      });
    }
    uploaded = await cloudinary.uploader.upload(req.file.path, {
      resource_type: 'auto',
      type: 'authenticated',
      folder: `chat-files/bots/${req.bot.botId}/${kind}`,
      public_id: `${Date.now()}-${crypto.randomBytes(16).toString('hex')}`,
    });
    if (
      kind === 'sticker'
      && (
        !uploaded.width
        || !uploaded.height
        || uploaded.width > 512
        || uploaded.height > 512
      )
    ) {
      throw Object.assign(
        new Error('Stickers must be no larger than 512 by 512 pixels'),
        { statusCode: 400, code: 'BOT_MEDIA_DIMENSIONS_INVALID' }
      );
    }
    if (
      kind === 'video_note'
      && (
        !Number.isFinite(Number(uploaded.duration))
        || Number(uploaded.duration) <= 0
        || Number(uploaded.duration) > 60.5
      )
    ) {
      throw Object.assign(
        new Error('Video notes must be 60 seconds or shorter'),
        { statusCode: 400, code: 'BOT_MEDIA_DURATION_INVALID' }
      );
    }
    const asset = await registerBotMediaAsset({
      bot: req.bot,
      credential: req.botCredential,
      conversationId: req.body?.conversation_id,
      topicId: req.body?.topic_id,
      kind,
      storageProvider: 'cloudinary',
      storageKey: uploaded.public_id,
      resourceType: uploaded.resource_type,
      deliveryType: 'authenticated',
      format: uploaded.format || path
        .extname(req.file.originalname || '')
        .replace(/^\./, ''),
      mimeType: req.file.mimetype,
      originalName: req.file.originalname,
      byteSize: req.file.size,
      width: uploaded.width || null,
      height: uploaded.height || null,
      durationMs: Number.isFinite(Number(uploaded.duration))
        ? Math.round(Number(uploaded.duration) * 1000)
        : null,
      checksumSha256: await checksumFile(req.file.path),
    });
    uploaded = null;
    return res.status(202).set('Cache-Control', 'no-store').json({
      ok: true,
      result: asset,
      processing: true,
    });
  } catch (error) {
    if (uploaded?.public_id) {
      await cloudinary.uploader.destroy(uploaded.public_id, {
        resource_type: uploaded.resource_type || 'raw',
        type: 'authenticated',
        invalidate: true,
      }).catch(cleanupError => {
        logError('[bot-media] provider rollback failed:', cleanupError);
      });
    }
    logError('[bot-media] upload failed:', error);
    return errorResponse(res, error);
  } finally {
    await cleanupTemp(req.file?.path);
  }
};

exports.getAsset = async (req, res) => {
  try {
    const asset = await getBotMediaAsset({
      bot: req.bot,
      credential: req.botCredential,
      assetId: req.params.assetId,
    });
    return res.set('Cache-Control', 'no-store').json({
      ok: true,
      result: asset,
    });
  } catch (error) {
    logError('[bot-media] status failed:', error);
    return errorResponse(res, error);
  }
};
