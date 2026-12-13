const mongoose = require('mongoose');

const forwardCopySchema = new mongoose.Schema({
  key: { type: String, required: true },
  sourceMessage: { type: mongoose.Schema.Types.ObjectId, required: true },
  sourceAsset: { type: mongoose.Schema.Types.ObjectId, required: true },
  destination: { type: mongoose.Schema.Types.ObjectId },
  destinationTopic: { type: mongoose.Schema.Types.ObjectId },
  slot: { type: Number, required: true, min: 0, max: 9 },
  count: { type: Number, required: true, min: 1, max: 10 },
  claimUntil: { type: Date, default: null },
}, { _id: false });

const chatMediaAssetSchema = new mongoose.Schema({
  owner: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    required: function() {
      return !this.botOwner;
    },
    index: true,
  },
  botOwner: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'BotAccount',
    default: null,
    required: function() {
      return !this.owner;
    },
  },
  conversation: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', required: true, index: true },
  ownerOnly: { type: Boolean, default: false },
  forwardCopy: { type: forwardCopySchema, select: false },
  kind: { type: String, enum: ['image', 'video', 'audio', 'voice', 'video_note', 'document', 'gif', 'sticker'], required: true },
  status: { type: String, enum: ['pending_upload', 'processing', 'ready', 'quarantined', 'failed', 'deleting', 'deleted'], default: 'pending_upload', required: true },
  storageProvider: { type: String, enum: ['cloudinary', 'object_storage'], required: true },
  storageKey: { type: String, required: true, trim: true, maxlength: 1024, select: false },
  providerMetadata: {
    resourceType: { type: String, maxlength: 40, select: false },
    deliveryType: { type: String, maxlength: 40, select: false },
    format: { type: String, maxlength: 40, select: false },
  },
  mimeType: { type: String, required: true, trim: true, maxlength: 255 },
  originalName: { type: String, trim: true, maxlength: 512 },
  byteSize: { type: Number, required: true, min: 1 },
  width: { type: Number, min: 1, default: null },
  height: { type: Number, min: 1, default: null },
  durationMs: { type: Number, min: 0, default: null },
  derivatives: {
    status: { type: String, enum: ['not_required', 'pending', 'ready', 'failed'], default: 'pending' },
    previewFormat: { type: String, maxlength: 20, default: '', select: false },
    previewTransformation: { type: mongoose.Schema.Types.Mixed, default: null, select: false },
    playbackFormat: { type: String, maxlength: 20, default: '', select: false },
    playbackTransformation: { type: mongoose.Schema.Types.Mixed, default: null, select: false },
    generatedAt: { type: Date, default: null },
  },
  checksumSha256: { type: String, trim: true, match: /^[a-f0-9]{64}$/i, select: false },
  scan: {
    verdict: { type: String, enum: ['pending', 'clean', 'malicious', 'error'], default: 'pending' },
    scannedAt: { type: Date, default: null },
    engine: { type: String, maxlength: 120, select: false },
    claimedAt: { type: Date, default: null, select: false },
    attempts: { type: Number, min: 0, default: 0, select: false },
  },
  failureCode: { type: String, maxlength: 120, default: null, select: false },
  readyAt: { type: Date, default: null },
  deletedAt: { type: Date, default: null },
  preservationHoldUntil: { type: Date, default: null, select: false },
  cleanup: {
    claimedAt: { type: Date, default: null, select: false },
    attempts: { type: Number, min: 0, default: 0, select: false },
    lastErrorCode: { type: String, maxlength: 120, default: '', select: false },
  },
  message: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message',
    default: undefined,
  },
  linkedAt: { type: Date, default: null },
}, { timestamps: true });

chatMediaAssetSchema.pre('validate', function(next) {
  if (Boolean(this.owner) === Boolean(this.botOwner)) {
    this.invalidate(
      'owner',
      'Media assets require exactly one human or bot owner'
    );
  }
  next();
});

chatMediaAssetSchema.index({ conversation: 1, createdAt: -1, _id: -1 }, { name: 'chat_media_conversation_timeline' });
chatMediaAssetSchema.index({ status: 1, updatedAt: 1, _id: 1 }, { name: 'chat_media_processing_queue' });
chatMediaAssetSchema.index({ owner: 1, status: 1, createdAt: -1 }, { name: 'chat_media_owner_status' });
chatMediaAssetSchema.index(
  { botOwner: 1, status: 1, createdAt: -1, _id: -1 },
  {
    name: 'chat_media_bot_owner_status',
    partialFilterExpression: { botOwner: { $type: 'objectId' } },
  }
);
chatMediaAssetSchema.index(
  { message: 1 },
  {
    unique: true,
    name: 'chat_media_message_unique',
    partialFilterExpression: { message: { $type: 'objectId' } },
  }
);
chatMediaAssetSchema.index({ status: 1, deletedAt: 1, updatedAt: 1, _id: 1 }, { name: 'chat_media_cleanup_queue' });

module.exports = mongoose.model('ChatMediaAsset', chatMediaAssetSchema);
