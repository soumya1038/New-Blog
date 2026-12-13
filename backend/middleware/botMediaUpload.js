const fs = require('fs');
const multer = require('multer');
const path = require('path');
const { isChatPhase2FeatureEnabled } = require('../utils/chatFeatureFlags');

const maximumMb = Math.max(
  1,
  Math.min(200, Number(process.env.CHAT_FILE_UPLOAD_MAX_MB) || 50)
);
const tempDirectory = path.resolve(
  process.env.CHAT_FILE_UPLOAD_TEMP_DIR
  || path.join(__dirname, '..', 'tmp', 'chat-files')
);
fs.mkdirSync(tempDirectory, { recursive: true });

const allowed = new Map([
  ['.jpeg', ['image/jpeg']],
  ['.jpg', ['image/jpeg']],
  ['.png', ['image/png']],
  ['.gif', ['image/gif']],
  ['.webp', ['image/webp']],
  ['.pdf', ['application/pdf']],
  ['.doc', ['application/msword']],
  ['.docx', ['application/vnd.openxmlformats-officedocument.wordprocessingml.document']],
  ['.txt', ['text/plain']],
  ['.xls', ['application/vnd.ms-excel']],
  ['.xlsx', ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']],
  ['.ppt', ['application/vnd.ms-powerpoint']],
  ['.pptx', ['application/vnd.openxmlformats-officedocument.presentationml.presentation']],
  ['.zip', ['application/zip', 'application/x-zip-compressed']],
  ['.rar', ['application/vnd.rar', 'application/x-rar-compressed']],
  ['.mp4', ['video/mp4']],
  ['.webm', ['video/webm']],
  ['.mp3', ['audio/mpeg']],
  ['.m4a', ['audio/mp4']],
  ['.ogg', ['audio/ogg']],
  ['.wav', ['audio/wav', 'audio/x-wav']],
]);
const storage = multer.diskStorage({
  destination: (req, file, callback) => callback(null, tempDirectory),
  filename: (req, file, callback) => {
    const extension = path.extname(file.originalname || '').toLowerCase();
    callback(null, `${Date.now()}-${cryptoRandomName()}${extension}`);
  },
});
const cryptoRandomName = () => require('crypto')
  .randomBytes(12)
  .toString('hex');
const upload = multer({
  storage,
  limits: { fileSize: maximumMb * 1024 * 1024 },
  fileFilter: (req, file, callback) => {
    if (
      !isChatPhase2FeatureEnabled('richMessages')
      || !isChatPhase2FeatureEnabled('mediaPipeline')
    ) {
      return callback(new Error('Bot media pipeline is unavailable'));
    }
    const extension = path.extname(file.originalname || '').toLowerCase();
    const mimeType = String(file.mimetype || '').toLowerCase();
    if (allowed.get(extension)?.includes(mimeType)) {
      return callback(null, true);
    }
    return callback(new Error('Unsupported bot media file'));
  },
});
const handleBotMediaUpload = (req, res, next) => {
  upload.single('file')(req, res, error => {
    if (!error) return next();
    const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    return res.status(status).json({
      ok: false,
      error: {
        code: error.code === 'LIMIT_FILE_SIZE'
          ? 'BOT_MEDIA_FILE_TOO_LARGE'
          : 'BOT_MEDIA_FILE_INVALID',
        message: error.code === 'LIMIT_FILE_SIZE'
          ? `File must be ${maximumMb}MB or smaller`
          : error.message,
      },
    });
  });
};

module.exports = {
  handleBotMediaUpload,
  maximumMb,
};
