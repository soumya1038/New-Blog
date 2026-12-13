const mongoose = require('mongoose');

const messageSchema = new mongoose.Schema({
  sender: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    required: function() {
      return this.senderType !== 'bot';
    }
  },
  senderType: {
    type: String,
    enum: ['user', 'bot'],
    default: 'user'
  },
  botSender: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'BotAccount',
    default: null,
    required: function() {
      return this.senderType === 'bot';
    }
  },
  botAuthor: {
    botId: {
      type: String,
      default: null,
      maxlength: 36
    },
    username: {
      type: String,
      default: null,
      maxlength: 32
    },
    displayName: {
      type: String,
      default: null,
      maxlength: 64
    },
    verificationStatus: {
      type: String,
      enum: ['unverified', 'pending', 'verified', 'rejected'],
      default: null
    },
    automated: {
      type: Boolean,
      default: false
    }
  },
  receiver: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  group: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Group'
  },
  botReplyMarkupEncrypted: {
    type: String,
    default: null,
    select: false
  },
  botReplyMarkupVersion: {
    type: Number,
    min: 1,
    default: null
  },
  viaBot: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'BotAccount',
    default: null
  },
  viaBotAuthor: {
    botId: {
      type: String,
      default: null,
      maxlength: 36
    },
    username: {
      type: String,
      default: null,
      maxlength: 32
    },
    displayName: {
      type: String,
      default: null,
      maxlength: 64
    },
    verificationStatus: {
      type: String,
      enum: ['unverified', 'pending', 'verified', 'rejected'],
      default: null
    },
    automated: {
      type: Boolean,
      default: false
    }
  },
  inlineResultId: {
    type: String,
    trim: true,
    maxlength: 64,
    default: null
  },
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    default: null
  },
  sequence: {
    type: Number,
    min: 1,
    default: null
  },
  topic: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ConversationTopic',
    default: null
  },
  topicKey: {
    type: String,
    trim: true,
    lowercase: true,
    maxlength: 64,
    default: '',
    validate: {
      validator(value) {
        const hasTopic = Boolean(this.topic);
        const hasKey = typeof value === 'string' && value.length > 0;
        const hasSequence = Number.isSafeInteger(this.topicSequence)
          && this.topicSequence > 0;
        return hasTopic === hasKey && hasKey === hasSequence;
      },
      message: 'Topic, topic key, and topic sequence must be supplied together'
    }
  },
  topicSequence: {
    type: Number,
    min: 1,
    default: null
  },
  channel: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Channel',
    default: null
  },
  channelPostNumber: {
    type: Number,
    min: 1,
    default: null
  },
  channelIdentityMode: {
    type: String,
    enum: ['channel', 'administrator'],
    default: null,
    validate: {
      validator(value) {
        const hasChannel = Boolean(this.channel);
        const hasPostNumber = Number.isSafeInteger(this.channelPostNumber)
          && this.channelPostNumber > 0;
        const hasIdentity = value === 'channel' || value === 'administrator';
        return hasChannel === hasPostNumber && hasPostNumber === hasIdentity;
      },
      message: 'Channel, post number, and posting identity must be supplied together'
    }
  },
  channelAuthorDisplay: {
    type: String,
    default: null,
    select: false
  },
  channelAuthorProfileVisible: {
    type: Boolean,
    default: false
  },
  clientMessageId: {
    type: String,
    trim: true,
    maxlength: 160,
    default: null
  },
  senderDeviceId: {
    type: String,
    trim: true,
    maxlength: 160,
    default: null,
    select: false
  },
  version: {
    type: Number,
    min: 0,
    default: 0
  },
  editedAt: {
    type: Date,
    default: null
  },
  content: {
    type: String,
    required: function() {
      return this.type === 'text';
    }
  },
  type: {
    type: String,
    enum: ['text', 'voice', 'file', 'image', 'document', 'video', 'audio', 'video_note', 'gif', 'sticker', 'groupcall', 'contact', 'location', 'poll'],
    default: 'text'
  },
  richPayload: {
    type: String,
    default: null
  },
  richPayloadVersion: {
    type: Number,
    min: 1,
    default: null
  },
  pollClosedAt: {
    type: Date,
    default: null
  },
  linkPreview: {
    type: String,
    default: null
  },
  silent: {
    type: Boolean,
    default: false
  },
  spoiler: {
    type: Boolean,
    default: false
  },
  viewOnce: {
    type: Boolean,
    default: false
  },
  allowDownload: {
    type: Boolean,
    default: true
  },
  liveLocationExpiresAt: {
    type: Date,
    default: null
  },
  liveLocationStoppedAt: {
    type: Date,
    default: null
  },
  voiceUrl: {
    type: String
  },
  voiceDuration: {
    type: Number
  },
  fileUrl: {
    type: String
  },
  fileName: {
    type: String
  },
  fileSize: {
    type: Number
  },
  mimeType: {
    type: String
  },
  caption: {
    type: String
  },
  mediaAsset: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ChatMediaAsset',
    default: null
  },
  mediaGroupId: {
    type: String,
    trim: true,
    maxlength: 160,
    default: null
  },
  callData: {
    type: mongoose.Schema.Types.Mixed
  },
  cloudinaryPublicId: {
    type: String,
    select: false,
  },
  cloudinaryResourceType: {
    type: String,
    enum: ['image', 'video', 'raw'],
    default: null,
    select: false,
  },
  cloudinaryDeliveryType: {
    type: String,
    enum: ['upload', 'private', 'authenticated'],
    default: 'upload',
    select: false,
  },
  cloudinaryFormat: {
    type: String,
    default: '',
    select: false,
  },
  cleanupStartedAt: {
    type: Date,
    default: null,
    select: false,
  },
  expiresAt: {
    type: Date,
    default: null,
  },
  encrypted: {
    type: Boolean,
    default: true
  },
  delivered: {
    type: Boolean,
    default: false
  },
  read: {
    type: Boolean,
    default: false
  },
  readAt: {
    type: Date
  },
  reactions: [{
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    emoji: {
      type: String,
      required: true
    },
    createdAt: {
      type: Date,
      default: Date.now
    }
  }],
  replyTo: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message',
    default: null
  },
  mentionedUsers: {
    type: [{
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    }],
    default: [],
    validate: {
      validator: values => (
        Array.isArray(values)
        && values.length <= 50
        && new Set(values.map(String)).size === values.length
      ),
      message: 'Mentioned users must contain at most 50 unique accounts'
    }
  },
  quotedSelection: {
    text: { type: String, default: null },
    encrypted: { type: Boolean, default: true },
    start: { type: Number, min: 0, default: null },
    end: { type: Number, min: 1, default: null }
  },
  forwardedFrom: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message',
    default: null
  },
  forwardedFromSender: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  forwardedAt: {
    type: Date,
    default: null
  },
  forwardChainDepth: {
    type: Number,
    min: 0,
    max: 100,
    default: 0
  },
  deletedBy: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }],
  deletedForEveryone: {
    type: Boolean,
    default: false
  },
  pinnedBy: {
    type: [{
      user: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User'
      },
      expiresAt: {
        type: Date
      }
    }],
    default: []
  }
}, {
  timestamps: true
});

messageSchema.pre('validate', function(next) {
  if (this.senderType === 'bot') {
    const validBotAuthor = (
      this.sender === null
      && this.botSender
      && this.botAuthor?.botId
      && this.botAuthor?.username
      && this.botAuthor?.displayName
      && this.botAuthor?.automated === true
    );
    if (!validBotAuthor) {
      this.invalidate(
        'botAuthor',
        'Bot messages require a bot sender and immutable automated author snapshot'
      );
    }
  }
  const hasReplyMarkup = Boolean(this.botReplyMarkupEncrypted);
  const hasReplyMarkupVersion = Number.isSafeInteger(
    this.botReplyMarkupVersion
  );
  if (
    hasReplyMarkup !== hasReplyMarkupVersion
    || (
      hasReplyMarkup
      && this.senderType !== 'bot'
      && !this.viaBot
    )
  ) {
    this.invalidate(
      'botReplyMarkupEncrypted',
      'Bot reply markup requires bot attribution and matching version'
    );
  }
  const hasViaBot = Boolean(this.viaBot);
  const validViaBot = (
    !hasViaBot
    || (
      this.senderType === 'user'
      && this.sender
      && this.viaBotAuthor?.botId
      && this.viaBotAuthor?.username
      && this.viaBotAuthor?.displayName
      && this.viaBotAuthor?.automated === true
      && this.inlineResultId
    )
  );
  if (!validViaBot || Boolean(this.inlineResultId) !== hasViaBot) {
    this.invalidate(
      'viaBot',
      'Inline results require a human sender and immutable via-bot attribution'
    );
  }
  if (this.pollClosedAt && this.type !== 'poll') {
    this.invalidate(
      'pollClosedAt',
      'Only poll messages can carry poll closure state'
    );
  }
  next();
});

// Pre-delete hook to cleanup Cloudinary files
messageSchema.pre('deleteOne', { document: true, query: false }, async function() {
  if (this.cloudinaryPublicId) {
    try {
      const { deleteCloudinaryPublicIdAcrossResourceTypes } = require('../utils/cloudinaryCleanup');
      await deleteCloudinaryPublicIdAcrossResourceTypes(this.cloudinaryPublicId);
      console.log('[message] Deleted Cloudinary file for removed message.');
    } catch (error) {
      console.error('[message] Failed to delete Cloudinary file:', error?.message || error);
    }
  }
});

// Retention indexes are provisioned by the explicit index setup.

messageSchema.index({ sender: 1, receiver: 1, createdAt: -1, _id: -1 });
messageSchema.index({ receiver: 1, read: 1 });
messageSchema.index({ sender: 1, createdAt: -1 });
messageSchema.index(
  { botSender: 1, createdAt: -1, _id: -1 },
  {
    name: 'message_bot_sender_timeline_idx',
    partialFilterExpression: {
      botSender: { $type: 'objectId' },
      senderType: 'bot'
    }
  }
);
messageSchema.index(
  { viaBot: 1, createdAt: -1, _id: -1 },
  {
    name: 'message_via_bot_timeline_idx',
    partialFilterExpression: {
      viaBot: { $type: 'objectId' },
      inlineResultId: { $type: 'string' }
    }
  }
);
messageSchema.index({ group: 1, createdAt: -1, _id: -1 });
messageSchema.index({ receiver: 1, delivered: 1, createdAt: -1 });
messageSchema.index(
  { conversation: 1, sequence: 1 },
  {
    unique: true,
    name: 'message_conversation_sequence_unique',
    partialFilterExpression: {
      conversation: { $type: 'objectId' },
      sequence: { $type: 'number' }
    }
  }
);
messageSchema.index(
  { conversation: 1, sender: 1, clientMessageId: 1 },
  {
    unique: true,
    name: 'message_client_idempotency_unique',
    partialFilterExpression: {
      conversation: { $type: 'objectId' },
      clientMessageId: { $type: 'string' }
    }
  }
);
messageSchema.index({ conversation: 1, createdAt: -1, _id: -1 });
messageSchema.index(
  { conversation: 1, type: 1, sequence: -1, _id: -1 },
  { name: 'message_group_shared_media_idx' }
);
messageSchema.index(
  { conversation: 1, topic: 1, topicSequence: 1 },
  {
    unique: true,
    name: 'message_topic_sequence_unique',
    partialFilterExpression: {
      topic: { $type: 'objectId' },
      topicSequence: { $type: 'number' }
    }
  }
);
messageSchema.index(
  { channel: 1, channelPostNumber: 1 },
  {
    unique: true,
    name: 'message_channel_post_number_unique',
    partialFilterExpression: {
      channel: { $type: 'objectId' },
      channelPostNumber: { $type: 'number' }
    }
  }
);

module.exports = mongoose.model('Message', messageSchema);
